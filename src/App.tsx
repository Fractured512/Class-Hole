import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  Download,
  History,
  MoreHorizontal,
  Plus,
  MonitorDown,
  Printer,
  RotateCcw,
  Upload,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import "./styles/base.css";
import "./styles/grid.css";
import { CourseEditor } from "./components/CourseEditor";
import { EnrollmentSummary } from "./components/EnrollmentSummary";
import { CoursePicker, MasterGrid } from "./components/MasterGrid";
import { TeacherEditor } from "./components/TeacherEditor";
import { CourseTag, Drawer, Modal, Toast, initials, toneClass } from "./components/ui";
import {
  auditFor,
  courseIndex,
  groupIssues,
  periodLabel,
  scheduleMetrics,
  structuralIssues,
  prepAdvice,
  prepRows,
  teacherIndex,
  type Issue,
} from "./lib/rules";
import { generateSchedule, type SolveResult } from "./lib/solver";
import type { Course, Placement, PlannerData, Settings as PlannerSettings, Teacher } from "./lib/types";

import { courseEstimateTotal } from "./lib/enrollment";
import { WINDOWS_DOWNLOAD_IS_HOSTED, WINDOWS_DOWNLOAD_URL } from "./lib/download";
import { activePeriods, ALL_GRADES } from "./lib/types";
import { isPlannerData, normalizePlannerData } from "./lib/storage";
import { normalizeTime, periodOrderWarning, periodTimeProblems } from "./lib/time";
import { usePlanner } from "./state/usePlanner";

const runningInDesktop = /Electron/i.test(typeof navigator === "undefined" ? "" : navigator.userAgent);

type Tab = "grid" | "catalog" | "staff" | "versions";
type ToastState = { message: string; tone: "success" | "error" | "info" };

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function App() {
  const planner = usePlanner();
  const { data, issues } = planner;
  const [tab, setTab] = useState<Tab>("grid");
  const [picker, setPicker] = useState<{ periodId: string; teacherId: string } | null>(null);
  const [formError, setFormError] = useState<{ title: string; issues: Issue[] } | null>(null);
  const [issueSheet, setIssueSheet] = useState(false);
  const [editor, setEditor] = useState<{ course: Course | null } | null>(null);
  const [solve, setSolve] = useState<SolveResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [selectedPlacement, setSelectedPlacement] = useState<Placement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [windowsHelp, setWindowsHelp] = useState(false);
  /** null = still checking; false = the .exe is not bundled with the published site. */
  const [exeAvailable, setExeAvailable] = useState<boolean | null>(null);
  const [saveName, setSaveName] = useState("");
  const [draft, setDraft] = useState<PlannerSettings | null>(null);
  const [teacherEditor, setTeacherEditor] = useState<{ teacher: Teacher | null } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [saveOpen, setSaveOpen] = useState(false);

  const courses = useMemo(() => courseIndex(data), [data]);
  const teachers = useMemo(() => teacherIndex(data), [data]);
  const metrics = useMemo(() => scheduleMetrics(data, data.placements), [data]);
  const structural = useMemo(() => structuralIssues(data), [data]);
  const prep = useMemo(() => prepRows(data), [data]);
  const prepNotes = useMemo(
    () => (data.settings.prepHardColumnCheck ? [] : prepAdvice(data)),
    [data],
  );
  const totalIssues = issues.length + structural.length;
  const prepOk = prep.filter((row) => row.preps >= data.settings.minPrepPerTeacher).length;

  const notify = (message: string, tone: ToastState["tone"] = "info") => setToast({ message, tone });

  // A save from before the school catalog stays untouched, but the user is told
  // once how to pull the 82 courses in.
  useEffect(() => {
    if (!planner.catalogNotice) return;
    setToast({ message: planner.catalogNotice, tone: "info" });
    planner.clearCatalogNotice();
  }, [planner, planner.catalogNotice]);

  const placeCourse = (course: Course) => {
    if (!picker) return;
    const result = planner.place({
      courseId: course.id,
      teacherId: picker.teacherId,
      periodId: picker.periodId,
      section: 1,
    });
    const teacherName = teachers.get(picker.teacherId)?.name ?? "this teacher";
    const period = periodLabel(data, picker.periodId);
    if (result.ok) {
      setPicker(null);
      notify(`Placed ${course.name} with ${teacherName} in ${period}.`, "success");
      return;
    }
    setPicker(null);
    setFormError({
      title: `${course.name} cannot go in ${period} with ${teacherName}`,
      issues: result.issues,
    });
  };

  const handleDrop = (placementId: string, teacherId: string, periodId: string) => {
    const placement = data.placements.find((item) => item.id === placementId);
    const course = placement ? courses.get(placement.courseId) : undefined;
    if (placement && placement.teacherId === teacherId && placement.periodId === periodId) return;
    const result = planner.move(placementId, teacherId, periodId);
    if (result.ok) {
      notify(
        `Moved ${course?.name ?? "class"} to ${teachers.get(teacherId)?.name ?? "teacher"} · ${periodLabel(data, periodId)}.`,
        "success",
      );
      return;
    }
    setFormError({
      title: `${course?.name ?? "That class"} cannot move to ${periodLabel(data, periodId)} with ${teachers.get(teacherId)?.name ?? "that teacher"}`,
      issues: result.issues,
    });
  };

  const runGenerate = () => {
    if (data.courses.length === 0) {
      notify("Add at least one course before building a schedule.", "error");
      return;
    }
    setBusy(true);
    window.setTimeout(() => {
      const result = generateSchedule(data, data.meta.nextRun);
      setBusy(false);
      if (result.complete && result.structural.length === 0 && result.prepRuleMet) {
        const snapshot = planner.applyGenerated(result);
        notify(
          `Conflict-free schedule built: ${result.placements.length} classes across ${activePeriods(data).length} periods. Saved as ${snapshot.name}.`,
          "success",
        );
        setTab("grid");
        return;
      }
      setSolve(result);
    }, 40);
  };

  const applyPartial = () => {
    if (!solve) return;
    const snapshot = planner.applyGenerated(solve);
    setSolve(null);
    notify(`Best available schedule applied and saved as ${snapshot.name}.`, "info");
  };

  useEffect(() => {
    if (runningInDesktop) return;
    // A hosted release cannot be probed from here; link straight to it.
    if (WINDOWS_DOWNLOAD_IS_HOSTED) {
      setExeAvailable(true);
      return;
    }
    let alive = true;
    // The published host answers unknown paths with index.html and a 200, so the
    // content-type is the only reliable signal that the exe is really there.
    fetch(WINDOWS_DOWNLOAD_URL, { method: "HEAD", cache: "no-store" })
      .then((response) => {
        const type = response.headers.get("content-type") ?? "";
        const size = Number(response.headers.get("content-length") ?? 0);
        // A real portable build is tens of megabytes. The workspace copy is a
        // short note after storage cleanup, so size keeps testers from
        // downloading a text file that says the exe was removed.
        if (alive) setExeAvailable(response.ok && !type.includes("text/html") && size > 5_000_000);
      })
      .catch(() => {
        if (alive) setExeAvailable(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  /**
   * The portable exe is ~76 MB, so it is not bundled into the published site.
   * When it is missing, explain how to get it instead of failing a download.
   */
  const getWindowsApp = () => {
    if (exeAvailable === true) {
      window.open(WINDOWS_DOWNLOAD_URL, "_blank", "noopener,noreferrer");
      return;
    }
    setWindowsHelp(true);
  };

  const download = (name: string, body: string, type: string) => {
    const blob = new Blob([body], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    // Electron and some browsers cancel a download if the blob URL dies too early.
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  };

  const exportCsv = () => {
    if (data.placements.length === 0) {
      notify("The grid is empty, so there is nothing to export.", "error");
      return;
    }
    const lines = [["Period", "Start", "End", "Teacher", "Code", "Course", "Meeting", "Grades"].join(",")];
    for (const period of activePeriods(data)) {
      const here = data.placements
        .filter((placement) => placement.periodId === period.id)
        .sort((a, b) => (teachers.get(a.teacherId)?.name ?? "").localeCompare(teachers.get(b.teacherId)?.name ?? ""));
      for (const placement of here) {
        const course = courses.get(placement.courseId);
        lines.push(
          [
            period.label,
            period.start,
            period.end,
            teachers.get(placement.teacherId)?.name ?? "",
            course?.code ?? "",
            course?.name ?? "",
            String(placement.section),
            (course?.grades ?? []).join(" "),
          ]
            .map((value) => `"${value.replace(/"/g, '""')}"`)
            .join(","),
        );
      }
    }
    download(`master-schedule-${data.settings.schoolYear.replace(/[^\w]+/g, "-") || "export"}.csv`, lines.join("\n"), "text/csv");
    notify("CSV exported.", "success");
  };

  const importJson = async (file: File) => {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isPlannerData(parsed)) {
        notify("That file is not a Class Hole planner export.", "error");
        return;
      }
      planner.importData(normalizePlannerData(parsed));
      notify(`Imported ${parsed.courses.length} courses and ${parsed.placements.length} placed classes.`, "success");
      setTab("grid");
    } catch {
      notify("That file could not be read as JSON.", "error");
    }
  };

  const exportJson = () => {
    download("classhole-planner.json", JSON.stringify(data, null, 2), "application/json");
    notify("Full planner exported as JSON.", "success");
  };

  const savedAtLabel = planner.lastSavedAt
    ? planner.lastSavedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : "locally";

  const saveNowManually = async () => {
    try {
      await planner.saveNow();
      const time = new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      notify(`Saved to this device at ${time}.`, "success");
    } catch {
      notify(
        "This window cannot store data, so changes will be lost when it closes. Open Class Hole in a normal browser window instead of a private or embedded one.",
        "error",
      );
    }
  };

  // Ctrl+S / Cmd+S writes immediately instead of waiting for the autosave delay.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveNowManually();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const selectedCourse = selectedPlacement ? courses.get(selectedPlacement.courseId) : undefined;

  return (
    <div className="app">
      <header className="masthead">
        <div className="wrap masthead-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span>
              <span className="brand-name">Class Hole</span>
              <span className="brand-sub">Master schedule planner</span>
            </span>
          </div>
          <div className="school-block">
            <button
              type="button"
              className="school-name"
              onClick={() => {
                setDraft(structuredClone(data.settings));
                setSettingsOpen(true);
              }}
            >
              {data.settings.schoolName} <Settings size={12} />
            </button>
            <p className="school-meta">
              {data.settings.schoolYear} · {activePeriods(data).length} periods · {data.teachers.length} staff ·{" "}
              {data.courses.length} courses
            </p>
          </div>
          <div className="mast-actions">
            {runningInDesktop ? null : (
              <button type="button" className="btn btn-sm mast-download" onClick={getWindowsApp}>
                <MonitorDown size={13} /> Windows app
              </button>
            )}
            <button
              type="button"
              className={`save-state save-button${planner.saveStatus === "error" ? " is-error" : ""}`}
              onClick={saveNowManually}
              title={
                planner.saveStatus === "error"
                  ? "This browser is refusing to store data. Click to retry."
                  : "Save now (Ctrl+S). Changes also save automatically."
              }
            >
              <span
                className={`status-dot${planner.saveStatus === "saving" ? " saving" : ""}${planner.saveStatus === "error" ? " error" : ""}`}
              />
              {planner.saveStatus === "loading"
                ? "Loading"
                : planner.saveStatus === "saving"
                  ? "Saving…"
                  : planner.saveStatus === "error"
                    ? "Not saved — click to retry"
                    : `Saved ${savedAtLabel}`}
              {planner.saveStatus === "saved" ? <Save size={11} /> : null}
            </button>
          </div>
        </div>
        <div className="wrap">
          <nav className="tabs" role="tablist" aria-label="Planner sections">
            {(
              [
                ["grid", "Schedule grid", CalendarDays, data.placements.length],
                ["catalog", "Course catalog", BookOpen, data.courses.length],
                ["staff", "Staff", Users, data.teachers.length],
                ["versions", "Saved versions", History, data.snapshots.length],
              ] as const
            ).map(([key, label, Icon, count]) => (
              <button
                key={key}
                role="tab"
                type="button"
                className="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
              >
                <Icon size={14} /> {label} <span className="tab-count">{count}</span>
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="wrap page">
        {tab === "grid" ? (
          <>
            <div className="page-head">
              <div>
                <h1>Periods across. Teachers down.</h1>
                <p>
                  Click any cell to assign a course, or drag a class to another cell. Every placement is checked against
                  the catalog: allowed periods, eligible staff, column conflicts, and teacher load.
                </p>
              </div>
            </div>

            <div className="statusbar">
              <div className="stat">
                <span className="stat-num">
                  {metrics.placed}
                  <small>/{metrics.total}</small>
                </span>
                <span className="stat-lab">classes placed</span>
              </div>
              <div className={`stat${metrics.coverage < metrics.coverageTotal ? " is-warn" : " is-good"}`}>
                <span className="stat-num">
                  {metrics.coverage}
                  <small>/{metrics.coverageTotal}</small>
                </span>
                <span className="stat-lab">grade-periods covered</span>
              </div>
              <div className="stat">
                <span className="stat-num">
                  {metrics.loadLow}–{metrics.loadHigh}
                </span>
                <span className="stat-lab">teacher load range</span>
              </div>
              <div className={`stat${prepOk < prep.length ? " is-warn" : " is-good"}`}>
                <span className="stat-num">
                  {prepOk}<small>/{prep.length}</small>
                </span>
                <span className="stat-lab">teachers with PREP</span>
              </div>
              <div className="stat-action">
                <button
                  type="button"
                  className={`rule-pill${totalIssues ? " has-issues" : ""}`}
                  onClick={() => setIssueSheet(true)}
                >
                  <span className="status-dot" />
                  {totalIssues === 0
                    ? "All rules passing"
                    : `${totalIssues} conflict${totalIssues === 1 ? "" : "s"} to review`}
                </button>
              </div>
            </div>

            <div className="toolbar">
              <div className="toolbar-group">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={runGenerate}
                  disabled={busy || data.courses.length === 0}
                >
                  <Sparkles size={15} className={busy ? "spin" : ""} />
                  {busy ? "Building schedule…" : "Build conflict-free schedule"}
                </button>
                <span className="gen-note">Obeys every course rule. Nothing is applied unless the run passes.</span>
              </div>
              <div className="toolbar-sep" />
              <div className="toolbar-group">
                <button type="button" className="btn btn-sm" onClick={planner.undo} disabled={!planner.canUndo}>
                  <Undo2 size={13} /> Undo
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setSaveOpen(true)}>
                  <Save size={13} /> Save version
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={planner.clearGrid}
                  disabled={data.placements.length === 0}
                >
                  Clear grid
                </button>
              </div>
              <div className="toolbar-end">
                <div className="toolbar-group">
                  <button type="button" className="btn btn-sm" onClick={() => window.print()}>
                    <Printer size={13} /> Print
                  </button>
                  <Menu
                    items={[
                      { label: "Export CSV", icon: <Download size={14} />, onClick: exportCsv },
                      { label: "Export JSON (full planner)", icon: <Download size={14} />, onClick: exportJson },
                      {
                        label: "Import JSON (restore planner)",
                        icon: <Upload size={14} />,
                        onClick: () => importRef.current?.click(),
                      },
                      ...(runningInDesktop
                        ? []
                        : [
                            {
                              label: "Download Windows app (.exe)",
                              icon: <MonitorDown size={14} />,
                              onClick: getWindowsApp,
                            },
                          ]),
                      {
                        label: "Restore demo school",
                        icon: <RotateCcw size={14} />,
                        onClick: () => {
                          // The shipped catalog is the school's real list now, so this
                          // would replace real work with the 36-course example.
                          if (
                            window.confirm(
                              "Replace this planner with the demo school (36 example courses and 9 teachers)? Your current catalog and schedule will be replaced.",
                            )
                          ) {
                            planner.resetDemo();
                          }
                        },
                      },
                      {
                        label: "Add the school's course catalog",
                        icon: <Plus size={14} />,
                        onClick: () => {
                          const added = planner.loadCatalog();
                          notify(
                            added > 0
                              ? `Added ${added} courses from the school catalog.`
                              : "Every catalog course is already in this planner.",
                          );
                        },
                      },
                      {
                        label: "Apply the school's exclusions",
                        icon: <ShieldCheck size={14} />,
                        onClick: () => {
                          const added = planner.applyShippedExclusions();
                          notify(
                            added > 0
                              ? `Added ${added} exclusions from the school list.`
                              : "Every shipped exclusion is already in place.",
                          );
                        },
                      },
                      {
                        label: "Start fresh (keep the course catalog)",
                        icon: <Trash2 size={14} />,
                        onClick: () => {
                          if (
                            window.confirm(
                              "Clear staff, classes, and saved versions? The course catalog stays so you can rebuild from a blank grid.",
                            )
                          ) {
                            planner.clearAll();
                            setTab("staff");
                          }
                        },
                      },
                    ]}
                  />
                </div>
              </div>
            </div>

            {data.teachers.length === 0 ? (
              <div className="empty">
                <div className="empty-rule" />
                <h3>No staff yet</h3>
                <div className="empty-copy">
                  Add teachers, then lay out periods and courses. The grid needs at least one teacher row.
                </div>
                <button type="button" className="btn" onClick={planner.resetDemo}>
                  Load the demo school
                </button>
              </div>
            ) : (
              <MasterGrid
                data={data}
                issues={issues}
                highlightCourseId={null}
                onCellClick={(periodId, teacherId) => setPicker({ periodId, teacherId })}
                onPlacementClick={(placement) => setSelectedPlacement(placement)}
                onDragPlacement={handleDrop}
                onTeacherClick={(teacher) => {
                  const taught = data.courses.filter((course) => course.staff.includes(teacher.id));
                  notify(
                    taught.length
                      ? `${teacher.name} teaches ${taught.map((course) => course.code).join(", ")}.`
                      : `${teacher.name} has no courses in the catalog yet.`,
                  );
                }}
                onOpenIssues={() => setIssueSheet(true)}
              />
            )}

            {data.settings.showEnrollmentTotals && data.teachers.length > 0 ? (
              <EnrollmentSummary data={data} />
            ) : null}
          </>
        ) : null}

        {tab === "catalog" ? (
          <CatalogView
            data={data}
            onEdit={(course) => setEditor({ course })}
            onNew={() => setEditor({ course: null })}
            onExport={exportJson}
          />
        ) : null}

        {tab === "staff" ? (
          <StaffView
            data={data}
            onEdit={(teacher) => setTeacherEditor({ teacher })}
            onNew={() => setTeacherEditor({ teacher: null })}
          />
        ) : null}

        {tab === "versions" ? (
          <VersionsView
            data={data}
            onSave={() => setSaveOpen(true)}
            onRestore={planner.restoreSnapshot}
            onDelete={planner.deleteSnapshot}
            onRename={planner.renameSnapshot}
            onToast={notify}
          />
        ) : null}
      </main>

      {picker ? (
        <Modal
          open
          onClose={() => setPicker(null)}
          eyebrow="Assign a course"
          title={`${teachers.get(picker.teacherId)?.name ?? "Teacher"} · ${periodLabel(data, picker.periodId)}`}
        >
          <CoursePicker
            data={data}
            periodId={picker.periodId}
            teacherId={picker.teacherId}
            onPick={placeCourse}
            onClose={() => setPicker(null)}
          />
        </Modal>
      ) : null}

      <Modal
        open={Boolean(formError)}
        onClose={() => setFormError(null)}
        eyebrow="Placement blocked"
        title={formError?.title ?? ""}
        accent="danger"
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn btn-sm" onClick={() => setFormError(null)}>
              Choose another cell
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setFormError(null);
                setIssueSheet(true);
              }}
            >
              Review all conflicts
            </button>
          </>
        }
      >
        <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
          Nothing was placed. The rule engine found{" "}
          {formError?.issues.length === 1 ? "one reason" : `${formError?.issues.length ?? 0} reasons`}:
        </p>
        <IssueList issues={formError?.issues ?? []} data={data} />
      </Modal>

      <Modal
        open={Boolean(solve)}
        onClose={() => setSolve(null)}
        eyebrow="Run report"
        title={solve?.unplaced.length ? "No conflict-free schedule fits these rules" : "Schedule built"}
        accent={solve?.unplaced.length ? "danger" : "default"}
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn btn-sm" onClick={() => setSolve(null)}>
              Close
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSolve(null);
                setTab("catalog");
              }}
            >
              Edit course rules
            </button>
            {solve && solve.placements.length > 0 ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={applyPartial}>
                Apply best attempt
              </button>
            ) : null}
          </>
        }
      >
        {solve ? <RunReport result={solve} data={data} /> : null}
      </Modal>

      <Drawer open={issueSheet} onClose={() => setIssueSheet(false)} title="Conflict review" eyebrow="Rule engine">
        <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
          {totalIssues === 0
            ? "Every placement clears the catalog rules."
            : "Each item names the course causing the break and the class it clashes with."}
        </p>
        <IssueList issues={[...structural, ...issues]} data={data} showAll />
        {prepNotes.length > 0 ? (
          <>
            <p className="eyebrow" style={{ marginTop: 4 }}>
              PREP balance · advisory
            </p>
            <IssueList issues={prepNotes} data={data} showAll />
          </>
        ) : null}
        {totalIssues === 0 ? (
          <div className="notice">
            <Check size={15} /> No column conflicts, staff mismatches, period breaks, or load overruns.
          </div>
        ) : null}
      </Drawer>

      <Modal
        open={Boolean(selectedPlacement) && Boolean(selectedCourse)}
        onClose={() => setSelectedPlacement(null)}
        eyebrow="Placed class"
        title={selectedCourse?.name ?? ""}
        footer={
          <>
            <button
              type="button"
              className="btn btn-danger btn-sm spacer"
              onClick={() => {
                if (selectedPlacement) planner.remove(selectedPlacement.id);
                setSelectedPlacement(null);
                notify("Class removed from the grid.");
              }}
            >
              <Trash2 size={13} /> Remove
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                if (selectedCourse) setEditor({ course: selectedCourse });
                setSelectedPlacement(null);
              }}
            >
              Edit course rules
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setSelectedPlacement(null)}>
              Done
            </button>
          </>
        }
      >
        {selectedCourse && selectedPlacement ? (
          <div className="kv">
            <dt>Code</dt>
            <dd>{selectedCourse.code}</dd>
            <dt>Department</dt>
            <dd>{selectedCourse.department}</dd>
            <dt>Teacher</dt>
            <dd>{teachers.get(selectedPlacement.teacherId)?.name}</dd>
            <dt>Period</dt>
            <dd>{periodLabel(data, selectedPlacement.periodId)}</dd>
            <dt>Meeting</dt>
            <dd>
              {selectedPlacement.section} of {selectedCourse.sections}
            </dd>
            <dt>Grades</dt>
            <dd>{selectedCourse.grades.join(", ")}</dd>
            <dt>Fixed period</dt>
            <dd>{selectedCourse.pinnedPeriod ? periodLabel(data, selectedCourse.pinnedPeriod) : "not fixed"}</dd>
            <dt>Conflicts with</dt>
            <dd>{selectedCourse.conflicts.map((id) => courses.get(id)?.code ?? id).join(", ") || "none"}</dd>
          </div>
        ) : null}

        {selectedCourse ? (
          <div className="estimate-block">
            <p className="eyebrow">Estimated students by grade</p>
            <p className="field-hint" style={{ marginBottom: 6 }}>
              How many students from each grade you expect to take {selectedCourse.name}. Used only for the summary
              under the grid.
            </p>
            <div className="enrol-grid">
              {selectedCourse.grades
                .slice()
                .sort((a, b) => a - b)
                .map((grade) => (
                  <label key={grade} className="field">
                    <span>Grade {grade}</span>
                    <input
                      className="input input-sm"
                      type="number"
                      min={0}
                      max={9999}
                      value={selectedCourse.estimates?.[String(grade)] ?? 0}
                      onChange={(event) => {
                        const value = Math.max(0, Number(event.target.value) || 0);
                        planner.saveCourse({
                          ...selectedCourse,
                          estimates: { ...selectedCourse.estimates, [String(grade)]: value },
                        });
                      }}
                    />
                  </label>
                ))}
            </div>
            <p className="field-hint">
              {courseEstimateTotal(selectedCourse)} estimated students across{" "}
              {selectedCourse.grades.length} grade{selectedCourse.grades.length === 1 ? "" : "s"}.
            </p>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        eyebrow="Saved versions"
        title="Name this version"
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn btn-sm" onClick={() => setSaveOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={data.placements.length === 0}
              onClick={() => {
                const saved = planner.saveCurrent(saveName);
                setSaveOpen(false);
                setSaveName("");
                if (!saved) {
                  notify("The grid is empty, so there is nothing to save.", "error");
                  return;
                }
                notify(`Saved “${saved.name}”. Compare it in Saved versions.`, "success");
                setTab("versions");
              }}
            >
              Save version
            </button>
          </>
        }
      >
        <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
          Saves a read-only copy of the current grid ({data.placements.length} classes). The live grid stays editable.
        </p>
        <input
          className="input"
          value={saveName}
          onChange={(event) => setSaveName(event.target.value)}
          placeholder={`Saved grid ${data.snapshots.length + 1}`}
          aria-label="Version name"
        />
      </Modal>

      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        eyebrow="School"
        title="Planner settings"
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn btn-sm" onClick={() => setSettingsOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (!draft) return;
                if (draft.grades.length === 0) {
                  notify("Keep at least one grade enabled.", "error");
                  return;
                }
                if (draft.periods.filter((period) => period.enabled).length < 2) {
                  notify("Keep at least two periods on so a schedule can exist.", "error");
                  return;
                }
                const timeProblems = periodTimeProblems(draft.periods);
                if (timeProblems.length > 0) {
                  notify(timeProblems[0].message, "error");
                  return;
                }
                planner.saveSettings(draft);
                setSettingsOpen(false);
                notify("Planner settings updated.", "success");
              }}
            >
              Save settings
            </button>
          </>
        }
      >
        {draft ? (
          <>
            <div className="editor-grid">
              <label className="field">
                <span>School name</span>
                <input
                  className="input"
                  value={draft.schoolName}
                  onChange={(event) => setDraft({ ...draft, schoolName: event.target.value })}
                />
              </label>
              <label className="field">
                <span>School year</span>
                <input
                  className="input"
                  value={draft.schoolYear}
                  onChange={(event) => setDraft({ ...draft, schoolYear: event.target.value })}
                />
              </label>
              <label className="field">
                <span>PREP periods per teacher</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={4}
                  value={draft.minPrepPerTeacher}
                  onChange={(event) =>
                    setDraft({ ...draft, minPrepPerTeacher: Math.max(1, Number(event.target.value) || 1) })
                  }
                />
              </label>
              <label className="field">
                <span>Fewest teachers on PREP in one column</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={draft.periods.length}
                  value={draft.minPrepPerColumn}
                  onChange={(event) =>
                    setDraft({ ...draft, minPrepPerColumn: Math.max(0, Number(event.target.value) || 0) })
                  }
                />
                <small className="field-hint">0 means no minimum.</small>
              </label>
              <label className="field">
                <span>Most teachers on PREP in one column</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={draft.periods.length}
                  value={draft.maxPrepPerColumn === 0 ? "" : draft.maxPrepPerColumn}
                  placeholder="No limit"
                  onChange={(event) =>
                    setDraft({ ...draft, maxPrepPerColumn: Math.max(0, Number(event.target.value) || 0) })
                  }
                />
                <small className="field-hint">Leave empty or 0 for no upper bound.</small>
              </label>
            </div>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={draft.prepHardColumnCheck}
                onChange={(event) => setDraft({ ...draft, prepHardColumnCheck: event.target.checked })}
              />
              <span>
                <strong>Enforce the PREP column range as a hard check</strong>
                <small>
                  On: every column keeps {draft.minPrepPerColumn}–
                  {draft.maxPrepPerColumn === 0 ? "any" : draft.maxPrepPerColumn} teachers on PREP, and the generator
                  refuses a schedule that breaks it. Off: the range is reported as a recommendation.
                </small>
              </span>
            </label>

            <div>
              <p className="eyebrow">Columns, names and times</p>
              <div className="period-editor">
                <div className="period-row period-head-row">
                  <span>On</span>
                  <span>Name</span>
                  <span>Starts</span>
                  <span>Ends</span>
                </div>
                {draft.periods.map((period, index) => (
                  <div key={period.id} className={`period-row${period.enabled ? "" : " is-off"}`}>
                    <label className="check period-toggle">
                      <input
                        type="checkbox"
                        checked={period.enabled}
                        aria-label={`Show ${period.label}`}
                        onChange={() => {
                          const periods = draft.periods.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, enabled: !item.enabled } : item,
                          );
                          setDraft({ ...draft, periods });
                        }}
                      />
                    </label>
                    <input
                      className="input input-sm"
                      value={period.label}
                      aria-label={`Name for column ${index + 1}`}
                      onChange={(event) => {
                        const label = event.target.value;
                        setDraft({
                          ...draft,
                          periods: draft.periods.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, label } : item,
                          ),
                        });
                      }}
                    />
                    <input
                      className="input input-sm"
                      type="time"
                      value={normalizeTime(period.start) ?? ""}
                      aria-label={`Start time for ${period.label}`}
                      onChange={(event) => {
                        const start = event.target.value;
                        setDraft({
                          ...draft,
                          periods: draft.periods.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, start } : item,
                          ),
                        });
                      }}
                    />
                    <input
                      className="input input-sm"
                      type="time"
                      value={normalizeTime(period.end) ?? ""}
                      aria-label={`End time for ${period.label}`}
                      onChange={(event) => {
                        const end = event.target.value;
                        setDraft({
                          ...draft,
                          periods: draft.periods.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, end } : item,
                          ),
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
              <p className="field-hint">
                {draft.periods.filter((period) => period.enabled).length} columns on. Times are shown on the grid
                header and in exports. Turning a period off removes its column and any classes in it when you save.
              </p>
              {periodOrderWarning(draft.periods) ? (
                <p className="field-hint is-warn">{periodOrderWarning(draft.periods)}</p>
              ) : null}
            </div>

            <div>
              <p className="eyebrow">Students per grade</p>
              <p className="field-hint" style={{ marginBottom: 6 }}>
                Total enrolled in each grade. These are compared with the estimated students in each column on the
                grid; they never affect scheduling rules.
              </p>
              <div className="enrol-grid">
                {ALL_GRADES.map((grade) => (
                  <label key={grade} className="field">
                    <span>Grade {grade}</span>
                    <input
                      className="input input-sm"
                      type="number"
                      min={0}
                      max={9999}
                      value={draft.enrollment[String(grade)] ?? 0}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          enrollment: {
                            ...draft.enrollment,
                            [String(grade)]: Math.max(0, Number(event.target.value) || 0),
                          },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </div>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={draft.showEnrollmentTotals}
                onChange={(event) => setDraft({ ...draft, showEnrollmentTotals: event.target.checked })}
              />
              <span>
                <strong>Show estimated students under the grid</strong>
                <small>
                  Adds a summary under the schedule with estimated students per grade for each column. Turn it off if
                  you do not track enrolment.
                </small>
              </span>
            </label>

            <div>
              <p className="eyebrow">Grades</p>
              <div className="check-grid grades">
                {ALL_GRADES.map((grade) => (
                  <label key={grade} className="check">
                    <input
                      type="checkbox"
                      checked={draft.grades.includes(grade)}
                      onChange={() => {
                        const grades = draft.grades.includes(grade)
                          ? draft.grades.filter((item) => item !== grade)
                          : [...draft.grades, grade].sort((a, b) => a - b);
                        setDraft({ ...draft, grades });
                      }}
                    />
                    <span>Grade {grade}</span>
                  </label>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </Modal>

      {teacherEditor ? (
        <TeacherEditor
          open
          periods={data.settings.periods}
          teacher={teacherEditor.teacher}
          onSave={(teacher) => {
            planner.saveTeacher(teacher);
            setTeacherEditor(null);
            notify("Staff record saved.", "success");
          }}
          onDelete={(teacherId) => {
            planner.deleteTeacher(teacherId);
            setTeacherEditor(null);
            notify("Teacher deleted and assignments cleared.", "info");
          }}
          onClose={() => setTeacherEditor(null)}
        />
      ) : null}

      {windowsHelp ? (
        <Modal
          open
          onClose={() => setWindowsHelp(false)}
          eyebrow="Windows desktop"
          title="Get the Windows app"
          footer={
            <button type="button" className="btn btn-sm" onClick={() => setWindowsHelp(false)}>
              Close
            </button>
          }
        >
          <div className="stack">
            <p>
              The portable build is a single <strong>ClassHole-Portable.exe</strong> (76 MB). It is too large to
              sit inside this web page, so it is delivered separately from the project files.
            </p>
            <p className="eyebrow">Option 1 — the release download</p>
            <p>
              Beta builds are published to this project&apos;s GitHub Releases page. Download{" "}
              <strong>ClassHole-Portable.exe</strong> there, copy it to the Windows 10 PC and double-click. Windows
              shows a SmartScreen warning because the build is unsigned — choose{" "}
              <strong>More info → Run anyway</strong>.
            </p>
            <p className="eyebrow">Option 2 — install this site as an app</p>
            <p>
              In Microsoft Edge on Windows, open this page, then use the menu <strong>(…)</strong> →{" "}
              <strong>Apps</strong> → <strong>Install this site as an app</strong>. You get its own window and
              Start-menu entry with no download at all. Schedules are still saved on that machine.
            </p>
            <p className="eyebrow">Option 3 — build a fresh exe</p>
            <p>
              <code>WINDOWS.md</code> explains the GitHub Actions workflow: every push builds a Windows installer
              and portable exe, and pushing a tag like <code>v0.1.0</code> publishes a public release testers can
              download from.
            </p>
          </div>
        </Modal>
      ) : null}

      {editor ? (
        <CourseEditor
          open
          data={data}
          course={editor.course}
          onSave={(course) => planner.saveCourse(course)}
          onDelete={(courseId) => {
            planner.deleteCourse(courseId);
            setEditor(null);
            notify("Course deleted and its placements removed.", "info");
          }}
          onClose={() => setEditor(null)}
        />
      ) : null}

      <input
        ref={importRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importJson(file);
        }}
      />

      {toast ? <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} /> : null}
    </div>
  );
}

function Menu({ items }: { items: { label: string; icon: ReactNode; onClick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="btn btn-sm" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <MoreHorizontal size={14} /> Export <ChevronDown size={12} />
      </button>
      {open ? (
        <div className="menu" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                item.onClick();
                setOpen(false);
              }}
            >
              {item.icon} {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function IssueList({
  issues,
  data,
  showAll = false,
}: {
  issues: Issue[];
  data: PlannerData;
  showAll?: boolean;
}) {
  const courses = courseIndex(data);
  const teachers = teacherIndex(data);
  const groups = groupIssues(issues);
  if (issues.length === 0) {
    return (
      <div className="notice">
        <Check size={15} /> No rule breaks found.
      </div>
    );
  }
  return (
    <>
      {groups.map((group) => (
        <div key={group.kind}>
          <p className="eyebrow" style={{ marginTop: 2 }}>
            {group.kind} · {group.issues.length}
          </p>
          <ul className="issue-list">
            {(showAll ? group.issues : group.issues.slice(0, 5)).map((issue) => (
              <li key={issue.key} className="issue">
                <AlertTriangle size={15} className="issue-icon" />
                <div className="issue-body">
                  <p className="issue-title">{issue.title}</p>
                  <p className="issue-detail">{issue.detail}</p>
                  <div className="issue-related">
                    {issue.courseIds.map((id) => {
                      const course = courses.get(id);
                      return course ? (
                        <span key={id} className={`mini-chip ${toneClass(course.color)}`}>
                          {course.code} {course.name}
                        </span>
                      ) : null;
                    })}
                    {issue.teacherId && teachers.get(issue.teacherId) ? (
                      <span className="mini-chip">{teachers.get(issue.teacherId)?.name}</span>
                    ) : null}
                    {issue.periodId ? <span className="mini-chip">{periodLabel(data, issue.periodId)}</span> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

function RunReport({ result, data }: { result: SolveResult; data: PlannerData }) {
  const courses = courseIndex(data);
  return (
    <>
      <dl className="kv">
        <dt>Classes placed</dt>
        <dd>
          {result.placements.length} of {result.totalSections}
        </dd>
        <dt>Grade coverage</dt>
        <dd>
          {result.coverage} of {result.coverageTotal}
        </dd>
        <dt>Search</dt>
        <dd>
          {result.attempts} attempts · seed {result.seed} · {result.elapsedMs} ms
        </dd>
      </dl>
      {result.structural.length > 0 ? (
        <div>
          <p className="eyebrow">Rules that make any schedule impossible</p>
          <IssueList issues={result.structural} data={data} showAll />
        </div>
      ) : null}
      {!result.prepRuleMet ? (
        <div className="notice danger">
          <AlertTriangle size={15} />
          <span>
            The hard PREP column rule could not be met in{" "}
            {result.prepColumnsOff.map((id) => periodLabel(data, id)).join(", ") || "this run"}. Widen the 1–
            {data.settings.maxPrepPerColumn} range, enable another period, or apply the best attempt and adjust by hand.
          </span>
        </div>
      ) : null}
      {result.unplaced.length > 0 ? (
        <div>
          <p className="eyebrow">Unplaced classes and why</p>
          <ul className="issue-list">
            {result.unplaced.map((item) => {
              const course = courses.get(item.courseId);
              return (
                <li className="issue" key={`${item.courseId}-${item.section}`}>
                  <ArrowLeftRight size={15} className="issue-icon" />
                  <div className="issue-body">
                    <p className="issue-title">
                      {course?.name ?? item.courseId} · meeting {item.section}
                    </p>
                    <ul className="issue-detail" style={{ margin: 0, paddingLeft: 16 }}>
                      {item.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    {item.blockerCourseIds.length ? (
                      <div className="issue-causes">
                        Blocked by:
                        {item.blockerCourseIds.map((id) => {
                          const blocker = courses.get(id);
                          return blocker ? (
                            <span key={id} className={`mini-chip ${toneClass(blocker.color)}`}>
                              {blocker.code}
                            </span>
                          ) : null;
                        })}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="notice warn">
        <AlertTriangle size={15} />
        <span>
          Every class that can fit conflict-free has been placed. The rest need a rule change — widen a period rule, add
          eligible staff, or drop a conflict — then run again.
        </span>
      </div>
    </>
  );
}

function CatalogView({
  data,
  onEdit,
  onNew,
  onExport,
}: {
  data: PlannerData;
  onEdit: (course: Course) => void;
  onNew: () => void;
  onExport: () => void;
}) {
  const [query, setQuery] = useState("");
  const teachers = useMemo(() => new Map(data.teachers.map((item) => [item.id, item])), [data.teachers]);
  const periodName = (id: string) => periodLabel(data, id).replace("Period ", "P");
  const filtered = data.courses.filter((course) =>
    `${course.code} ${course.name} ${course.department}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Course catalog</h1>
          <p>
            The editable database of course names and definitions. Period rules, eligible staff, column conflicts, and
            grade eligibility live here; both the grid and the generator obey them.
          </p>
        </div>
        <div className="toolbar-group">
          <button type="button" className="btn btn-sm" onClick={onExport}>
            <Download size={13} /> Back up JSON
          </button>
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <Plus size={15} /> New course
          </button>
        </div>
      </div>
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>
              {filtered.length} of {data.courses.length} courses
            </h2>
            <p>Conflicts are symmetrical, so editing one course updates the other side too.</p>
          </div>
          <label className="search">
            <BookOpen size={14} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search courses"
              aria-label="Search courses"
            />
          </label>
        </div>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>Course</th>
                <th>Periods allowed</th>
                <th>Eligible staff</th>
                <th>Grades</th>
                <th>Conflicts</th>
                <th>Meets</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((course) => (
                <tr key={course.id}>
                  <td>
                    <div className="course-cell-main">
                      <span className={`code-chip ${toneClass(course.color)}`}>{course.code}</span>
                      <div>
                        <div className="course-name">{course.name}</div>
                        <div className="course-dept">{course.department}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="chips">
                      {course.pinnedPeriod ? (
                        <span className="mini-chip tone-gold">
                          Fixed · {periodName(course.pinnedPeriod)}
                        </span>
                      ) : null}
                      {course.periods.length ? (
                        course.periods.map((id) => (
                          <span key={id} className="mini-chip">
                            {periodName(id)}
                          </span>
                        ))
                      ) : (
                        <span className="empty-mini">none</span>
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="chips">
                      {course.staff.length ? (
                        course.staff.map((id) => (
                          <span key={id} className="mini-chip">
                            {teachers.get(id)?.name ?? "—"}
                          </span>
                        ))
                      ) : (
                        <span className="empty-mini">none</span>
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="chips">
                      {course.grades.map((grade) => (
                        <span key={grade} className="mini-chip">
                          {grade}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="chips">
                      {course.conflicts.length ? (
                        course.conflicts.map((id) => {
                          const other = data.courses.find((item) => item.id === id);
                          return (
                            <span key={id} className="mini-chip conflict">
                              {other?.code ?? id}
                            </span>
                          );
                        })
                      ) : (
                        <span className="empty-mini">none</span>
                      )}
                    </div>
                  </td>
                  <td className="mono">{course.sections}×</td>
                  <td>
                    <div className="row-actions">
                      <button type="button" className="btn btn-sm" onClick={() => onEdit(course)}>
                        Edit
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="span-empty">
                    No course matches that search.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function StaffView({
  data,
  onEdit,
  onNew,
}: {
  data: PlannerData;
  onEdit: (teacher: Teacher) => void;
  onNew: () => void;
}) {
  const loads = useMemo(() => {
    const map = new Map<string, number>();
    for (const placement of data.placements) {
      map.set(placement.teacherId, (map.get(placement.teacherId) ?? 0) + 1);
    }
    return map;
  }, [data.placements]);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Staff</h1>
          <p>
            These are the grid rows. The course catalog decides which teachers can teach what. Open a teacher to lock
            specific PREP periods or set availability.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onNew}>
          <Plus size={15} /> New teacher
        </button>
      </div>
      <div className="panel">
        <div className="panel-head">
          <div>
            <h2>{data.teachers.length} teachers</h2>
            <p>Load counts placed classes; the PREP column shows locked and remaining free periods.</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>Teacher</th>
                <th>Department</th>
                <th>Qualified courses</th>
                <th>Locked PREP</th>
                <th>Unavailable</th>
                <th>Load</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.teachers.map((teacher) => {
                const taught = data.courses.filter((course) => course.staff.includes(teacher.id));
                const load = loads.get(teacher.id) ?? 0;
                return (
                  <tr key={teacher.id}>
                    <td>
                      <div className="course-cell-main">
                        <span className="avatar" aria-hidden="true">
                          {initials(teacher.name)}
                        </span>
                        <div className="course-name" style={{ paddingTop: 4 }}>
                          {teacher.name}
                        </div>
                      </div>
                    </td>
                    <td>{teacher.department}</td>
                    <td>
                      <div className="chips">
                        {taught.length ? (
                          taught.map((course) => (
                            <span key={course.id} className={`mini-chip ${toneClass(course.color)}`}>
                              {course.code}
                            </span>
                          ))
                        ) : (
                          <span className="empty-mini">none</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="chips">
                        {teacher.prepPins.length ? (
                          teacher.prepPins.map((id) => (
                            <span key={id} className="mini-chip tone-gold">
                              {periodLabel(data, id)}
                            </span>
                          ))
                        ) : (
                          <span className="empty-mini">none</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="chips">
                        {teacher.unavailable.length ? (
                          teacher.unavailable.map((id) => (
                            <span key={id} className="mini-chip">
                              {periodLabel(data, id)}
                            </span>
                          ))
                        ) : (
                          <span className="empty-mini">every period</span>
                        )}
                      </div>
                    </td>
                    <td
                      className="mono"
                      style={{ color: load > teacher.maxLoad ? "var(--brick)" : undefined }}
                    >
                      {load}/{teacher.maxLoad}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="btn btn-sm" onClick={() => onEdit(teacher)}>
                          Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {data.teachers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="span-empty">
                    No teachers yet. Load the demo school or add the first teacher.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function diffCount(a: Placement[], b: Placement[]): number {
  const key = (placement: Placement) => `${placement.courseId}#${placement.section}`;
  const mapA = new Map(a.map((placement) => [key(placement), `${placement.teacherId}@${placement.periodId}`]));
  const mapB = new Map(b.map((placement) => [key(placement), `${placement.teacherId}@${placement.periodId}`]));
  let changed = 0;
  for (const [id, value] of mapA) if (mapB.get(id) !== value) changed += 1;
  for (const id of mapB.keys()) if (!mapA.has(id)) changed += 1;
  return changed;
}

function VersionsView({
  data,
  onSave,
  onRestore,
  onDelete,
  onRename,
  onToast,
}: {
  data: PlannerData;
  onSave: () => void;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onToast: (message: string, tone?: ToastState["tone"]) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(data.snapshots[0]?.id ?? null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const courses = useMemo(() => new Map(data.courses.map((course) => [course.id, course])), [data.courses]);
  const teachers = useMemo(() => new Map(data.teachers.map((teacher) => [teacher.id, teacher])), [data.teachers]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Saved versions</h1>
          <p>
            Every generated run is stored automatically, and you can save the live grid at any point. Open a version to
            see its classes and how many placements differ from the grid you are editing now.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={data.placements.length === 0}>
          <Save size={15} /> Save current grid
        </button>
      </div>

      {data.snapshots.length === 0 ? (
        <div className="empty">
          <div className="empty-rule" />
          <h3>No versions yet</h3>
          <div className="empty-copy">
            Build a schedule or save the current grid. Versions are kept separately, so you can compare a new
            permutation against any earlier run.
          </div>
          <button type="button" className="btn" onClick={onSave} disabled={data.placements.length === 0}>
            Save the current grid
          </button>
        </div>
      ) : (
        <div className="version-list">
          {data.snapshots.map((snapshot) => {
            const changed = diffCount(snapshot.placements, data.placements);
            const audit = auditFor(data, snapshot.placements);
            const coverage = new Set(snapshot.placements.map((placement) => placement.courseId)).size;
            const isOpen = openId === snapshot.id;
            return (
              <article className={`version${changed === 0 ? " is-current" : ""}`} key={snapshot.id}>
                <div className="version-head">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {renaming === snapshot.id ? (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          onRename(snapshot.id, nameDraft);
                          setRenaming(null);
                        }}
                        style={{ display: "flex", gap: 5 }}
                      >
                        <input
                          className="input"
                          style={{ height: 26 }}
                          autoFocus
                          value={nameDraft}
                          onChange={(event) => setNameDraft(event.target.value)}
                          aria-label="Version name"
                        />
                        <button type="submit" className="btn btn-sm">
                          Save
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="version-title"
                        onClick={() => {
                          setRenaming(snapshot.id);
                          setNameDraft(snapshot.name);
                        }}
                        title="Rename this version"
                      >
                        {snapshot.name}
                      </button>
                    )}
                    <p className="version-meta">
                      {snapshot.origin === "generated" ? "Generated run" : "Manual save"} ·{" "}
                      {formatWhen(snapshot.createdAt)}
                    </p>
                    <div className="version-stats">
                      <span className="tag mono">{snapshot.placements.length} classes</span>
                      <span className="tag mono">{coverage} courses</span>
                      <span className={`tag ${audit.length ? "danger" : "good"}`}>
                        {audit.length ? `${audit.length} conflicts` : "conflict-free"}
                      </span>
                      <span className={`tag ${changed === 0 ? "good" : ""}`}>
                        {changed === 0 ? "matches current grid" : `${changed} changes vs current`}
                      </span>
                    </div>
                  </div>
                  <div className="row-actions" style={{ flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-sm" onClick={() => setOpenId(isOpen ? null : snapshot.id)}>
                      {isOpen ? "Hide" : "Preview"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        onRestore(snapshot.id);
                        onToast(`Restored “${snapshot.name}” to the live grid.`, "success");
                      }}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${snapshot.name}`}
                      onClick={() => {
                        if (window.confirm(`Delete “${snapshot.name}”? This cannot be undone.`)) onDelete(snapshot.id);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                {isOpen ? (
                  <div className="version-body">
                    {snapshot.placements.map((placement) => {
                      const course = courses.get(placement.courseId);
                      return course ? (
                        <CourseTag
                          key={placement.id}
                          course={course}
                          suffix={`${periodLabel(data, placement.periodId).replace("Period ", "P")} · ${
                            teachers.get(placement.teacherId)?.name ?? "?"
                          }`}
                        />
                      ) : null;
                    })}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
