import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Download,
  Eraser,
  FolderOpen,
  History,
  ListPlus,
  MoreHorizontal,
  Plus,
  Lock,
  MonitorDown,
  Printer,
  RotateCcw,
  Upload,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  Shuffle,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import "./styles/base.css";
import "./styles/grid.css";
import "./styles/classes.css";
import { ClassList } from "./components/ClassList";
import { CourseEditor } from "./components/CourseEditor";
import { EnrollmentSummary } from "./components/EnrollmentSummary";
import { FreshStart, type FreshPicks } from "./components/FreshStart";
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
import {
  countTimetables,
  generateSchedule,
  scheduleKey,
  type LayoutCount,
  type SolveResult,
} from "./lib/solver";
import type { Course, Placement, PlannerData, Settings as PlannerSettings, Teacher } from "./lib/types";
import type { Draft } from "./lib/rules";

import { courseEstimateTotal } from "./lib/enrollment";
import { conflictDefects } from "./lib/conflicts";
import { CATALOG_SIZE, missingCatalogCount } from "./lib/catalog";
import { defaultCounts } from "./lib/reset";
import { ConflictListCheck } from "./components/ConflictListCheck";
import { SetupWizard } from "./components/SetupWizard";
import { SavesModal } from "./components/SavesModal";
import { QuickAssign } from "./components/QuickAssign";
import {
  WINDOWS_DOWNLOAD_IS_HOSTED,
  WINDOWS_DOWNLOAD_URL,
  WINDOWS_RELEASE_IS_PRIVATE,
  WINDOWS_RELEASES_PAGE,
} from "./lib/download";
import { activePeriods, ALL_GRADES, TERM_LABEL } from "./lib/types";
import { isPlannerData, normalizePlannerData } from "./lib/storage";
import { normalizeTime, periodOrderWarning, periodTimeProblems } from "./lib/time";
import { usePlanner } from "./state/usePlanner";

const runningInDesktop = /Electron/i.test(typeof navigator === "undefined" ? "" : navigator.userAgent);

type Tab = "classes" | "grid" | "catalog" | "staff" | "versions";
type ToastState = { message: string; tone: "success" | "error" | "info" };

/** Big numbers up here are a search space, not a class count; compact them. */
function formatUpperBound(bound: bigint): string {
  const text = bound.toString();
  if (text.length <= 6) return bound.toLocaleString();
  const exponent = text.length - 1;
  const mantissa = (Number(text.slice(0, 4)) / 1000).toFixed(1);
  return `${mantissa} × 10^${exponent}`;
}

/**
 * One line for the grid toolbar. `+` is not decoration: it means counting hit a
 * budget, so the real number is larger and the app refuses to invent one.
 */
function describeLayouts(count: LayoutCount, stale = false): { label: string; detail: string } {
  const number = count.exact ?? count.counted;
  const open = count.exact === null;
  const label =
    (count.exact === 0
      ? "0 layouts"
      : `${number.toLocaleString()}${open ? "+" : ""} layout${number === 1 && !open ? "" : "s"}`) +
    (stale ? " · recounting" : "");
  const detail =
    (stale ? "The course, teacher or period rules changed, so this count is being redone. " : "") +
    (count.exact === 0
      ? "No complete timetable satisfies the current rules, periods and locks."
      : `${
          open
            ? `Counting stopped after ${number.toLocaleString()} layouts, all of them valid.`
            : "Counted exactly by walking the same rules the builder uses."
        } A build returns one of these, not all of them, so rebuilding gives a different arrangement. ` +
        `Allowed columns alone permit up to ${formatUpperBound(count.upperBound)} before conflicts narrow it.`);
  return { label, detail };
}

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
  // The school asked to open on its class list, not on a grid that makes the
  // shipped list look like a timetable. Building a schedule switches to the grid.
  const [tab, setTab] = useState<Tab>("classes");
  const [picker, setPicker] = useState<{ periodId: string; teacherId: string } | null>(null);
  /** Teacher whose qualified courses are being added to the grid from the Staff page. */
  const [quickTeacherId, setQuickTeacherId] = useState<string | null>(null);
  const [formError, setFormError] = useState<{
    title: string;
    issues: Issue[];
    /** Extra reassurance under "Nothing was placed", e.g. that staff was left alone. */
    note?: string;
    /** The blocked placement, kept so an override can retry it immediately. */
    retry?: (Draft & { overrideStaff?: boolean });
  } | null>(null);
  const [issueSheet, setIssueSheet] = useState(false);
  const [editor, setEditor] = useState<{ course: Course | null } | null>(null);
  const [solve, setSolve] = useState<SolveResult | null>(null);
  /** Size of the layout space for the current rules, counted after a build. */
  const [space, setSpace] = useState<{ key: string; count: LayoutCount } | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [selectedPlacement, setSelectedPlacement] = useState<Placement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [windowsHelp, setWindowsHelp] = useState(false);
  const [conflictCheck, setConflictCheck] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [savesOpen, setSavesOpen] = useState(false);
  /** null = still checking; false = the .exe is not bundled with the published site. */
  const [exeAvailable, setExeAvailable] = useState<boolean | null>(null);
  const [saveName, setSaveName] = useState("");
  const [draft, setDraft] = useState<PlannerSettings | null>(null);
  const [teacherEditor, setTeacherEditor] = useState<{ teacher: Teacher | null } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  /** Set after an override is saved, so the blocked placement can be retried. */
  const [retryPlace, setRetryPlace] = useState<(Draft & { overrideStaff?: boolean }) | null>(null);

  const courses = useMemo(() => courseIndex(data), [data]);
  const teachers = useMemo(() => teacherIndex(data), [data]);
  const metrics = useMemo(() => scheduleMetrics(data, data.placements), [data]);
  const runningCourses = useMemo(
    () => data.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0).length,
    [data.courses],
  );
  /**
   * The stored grid that ships with the school. It is a class list laid out for
   * reading, not a timetable the rules have checked: calling it a schedule before
   * a build would be the exact overclaim the school warned against.
   */
  const shippedLayout = useMemo(
    () => data.placements.length > 0 && data.placements.every((placement) => placement.id.startsWith("pl-default-")),
    [data.placements],
  );
  const structural = useMemo(() => structuralIssues(data), [data]);
  const prep = useMemo(() => prepRows(data), [data]);
  const prepNotes = useMemo(
    () => (data.settings.prepHardColumnCheck ? [] : prepAdvice(data)),
    [data],
  );
  /**
   * Defects in the conflict data itself: duplicate codes, one-way pairs, links
   * to deleted courses. These do not block a run, but they are exactly how a
   * schedule ends up obeying a rule the user did not mean.
   */
  const defects = useMemo(() => conflictDefects(data.courses), [data.courses]);
  /**
   * An old save can carry the current catalog version and still hold the
   * 36-course example. Comparing the actual course codes catches that, and the
   * banner over the page explains it instead of leaving it looking like an old
   * deployment.
   */
  /*
   * A blank planner is a choice, not a stale copy: once someone clears the
   * shipped courses, stop telling them their build is out of date.
   */
  const missingCourses = useMemo(
    () => (data.meta.defaultsCleared ? 0 : missingCatalogCount(data.courses)),
    [data.courses, data.meta.defaultsCleared],
  );
  const totalIssues = issues.length + structural.length + defects.length;
  const prepOk = prep.filter((row) => row.preps >= data.settings.minPrepPerTeacher).length;

  const notify = (message: string, tone: ToastState["tone"] = "info") => setToast({ message, tone });

  /**
   * The setup wizard opens by itself only on a fresh shipped school (first visit
   * or ?fresh=1) and only until it has been finished or skipped once. Existing
   * saves are never interrupted by an upgrade.
   */
  useEffect(() => {
    if (!planner.hydrated) return;
    if (planner.firstOpen && !data.meta.setupComplete) setSetupOpen(true);
  }, [planner.hydrated, planner.firstOpen, data.meta.setupComplete]);

  const closeSetup = (message?: string) => {
    setSetupOpen(false);
    planner.markSetupComplete();
    if (typeof message === "string" && message) notify(message, "success");
  };

  const addConflictPairList = (pairs: [string, string][]) => {
    const added = planner.addConflictPairs(pairs);
    notify(
      added > 0
        ? `Added ${added} conflict pair${added === 1 ? "" : "s"}. The scheduler obeys them from now on.`
        : "Those pairs are already in place.",
      added > 0 ? "success" : "info",
    );
    return added;
  };

  const allowSharingPair = (courseIdA: string, courseIdB: string) => {
    const first = courses.get(courseIdA);
    const second = courses.get(courseIdB);
    if (!first || !second) return;
    planner.addAllowedPair(courseIdA, courseIdB);
    notify(
      `${first.code} and ${second.code} may now share a column. The conflict was removed from both courses.`,
      "success",
    );
  };

  const revokeSharingPair = (courseIdA: string, courseIdB: string) => {
    const first = courses.get(courseIdA);
    const second = courses.get(courseIdB);
    if (!first || !second) return;
    planner.removeAllowedPair(courseIdA, courseIdB);
    notify(
      `${first.code} and ${second.code} conflict again. The allowance was removed.`,
      "info",
    );
  };

  const clearAllConflictsAsk = () => {
    if (!window.confirm(
      "Remove every course conflict from this planner? The catalog and schedule stay; only the exclusion rules are cleared.",
    )) {
      return;
    }
    const cleared = planner.clearAllConflicts();
    notify(
      cleared > 0 ? `Cleared ${cleared} course conflicts.` : "There were no course conflicts to clear.",
      cleared > 0 ? "success" : "info",
    );
  };

  const clearDefaultStaffFromWizard = () => {
    const before = defaultCounts(data).teachers;
    if (before === 0) return;
    if (
      !window.confirm(
        `Remove ${before} shipped placeholder teacher${before === 1 ? "" : "s"}? Their courses stay in the catalog, with nobody assigned.`,
      )
    ) {
      return;
    }
    const result = planner.resetDefaults({ teachers: true, courses: false, conflicts: false });
    const classes =
      result.classesDropped > 0
        ? ` ${result.classesDropped} class${result.classesDropped === 1 ? "" : "es"} left the grid.`
        : "";
    notify(`Removed ${before} placeholder staff.${classes} Add your own teachers below.`, "success");
  };

  // A save from before the school catalog stays untouched, but the user is told
  // once how to pull the school catalog in.
  useEffect(() => {
    if (!planner.catalogNotice) return;
    setToast({ message: planner.catalogNotice, tone: "info" });
    planner.clearCatalogNotice();
  }, [planner, planner.catalogNotice]);

  const placeCourse = (course: Course, options?: { overrideStaff?: boolean }) => {
    if (!picker) return;
    const draft = {
      courseId: course.id,
      teacherId: picker.teacherId,
      periodId: picker.periodId,
      section: 1,
    };
    // The picker only asks for the override on courses this teacher is not
    // listed for. `placeWithStaffOverride` adds them to the staff list and places
    // the class together, and writes nothing if another rule is still in the way.
    const overrideStaff = Boolean(options?.overrideStaff) && !course.staff.includes(picker.teacherId);
    const result = overrideStaff ? planner.placeWithStaffOverride(draft) : planner.place(draft);
    const teacherName = teachers.get(picker.teacherId)?.name ?? "this teacher";
    const period = periodLabel(data, picker.periodId);
    if (result.ok) {
      setPicker(null);
      notify(
        overrideStaff
          ? `Added ${teacherName} to ${course.code}’s staff list and placed ${course.name} in ${period}.`
          : `Placed ${course.name} with ${teacherName} in ${period}.`,
        "success",
      );
      return;
    }
    setPicker(null);
    setFormError({
      title: `${course.name} cannot go in ${period} with ${teacherName}`,
      issues: result.issues,
      note: overrideStaff
        ? `${teacherName} was not added to ${course.code}’s staff list; the course and the grid are unchanged.`
        : undefined,
      retry: overrideStaff ? { ...draft, overrideStaff: true } : draft,
    });
  };

  /**
   * The pair that a blocked placement is fighting with. Only a column conflict
   * between exactly two courses can be excepted — anything else in the way
   * (staff, period rule, cell already full) has no override.
   */
  const blockedPair = useMemo(() => {
    const issue = formError?.issues.find(
      (item) => item.kind === "Column conflict" && item.courseIds.length === 2,
    );
    if (!issue) return null;
    const [first, second] = issue.courseIds.map((id) => courses.get(id));
    if (!first || !second) return null;
    return { first, second };
  }, [formError, courses]);

  /**
   * Placing has to wait for the override to reach the planner's data, so the
   * retry runs after the render that carries it rather than straight after the
   * click. The ref stops a second pass from attempting the same placement twice.
   */
  const retryRunning = useRef(false);
  useEffect(() => {
    if (!retryPlace || retryRunning.current) return;
    retryRunning.current = true;
    const { overrideStaff, ...draft } = retryPlace;
    const result = overrideStaff ? planner.placeWithStaffOverride(draft) : planner.place(draft);
    retryRunning.current = false;
    setRetryPlace(null);
    if (result.ok) {
      const addedTo =
        overrideStaff && data.courses.find((item) => item.id === draft.courseId)?.code
          ? `Added ${data.teachers.find((item) => item.id === draft.teacherId)?.name ?? "the teacher"} to ${
              data.courses.find((item) => item.id === draft.courseId)?.code
            }’s staff list, placed the class, and saved the override for this build. Lock both courses to keep the exception.`
          : null;
      notify(
        addedTo ?? "Override on for this build. The class was placed; lock both courses to keep the exception.",
        "success",
      );
    } else {
      setFormError({
        title: "The override was saved, but the class still cannot go there",
        issues: result.issues,
        note: overrideStaff
          ? `${data.teachers.find((item) => item.id === draft.teacherId)?.name ?? "The teacher"} was not added to the course’s staff list; the course and the grid are unchanged.`
          : undefined,
      });
    }
  }, [retryPlace, data, planner, notify]);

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
      retry: placement
        ? { courseId: placement.courseId, teacherId, periodId, section: placement.section }
        : undefined,
    });
  };

  /**
   * Counting is a second, exhaustive walk, so it runs after the build has been
   * applied and the toast has painted. A build never waits on it, and a stale
   * count is dropped when the rules change.
   */
  const refreshSpace = (snapshot: PlannerData, key: string) => {
    window.setTimeout(() => {
      setSpace({ key, count: countTimetables(snapshot) });
    }, 60);
  };

  const runGenerate = () => {
    if (data.courses.length === 0) {
      notify("Add at least one course before building a schedule.", "error");
      return;
    }
    setBusy(true);
    const key = scheduleKey(data);
    window.setTimeout(() => {
      const result = generateSchedule(data, data.meta.nextRun);
      setBusy(false);
      refreshSpace(data, key);
      if (result.complete && result.structural.length === 0 && result.prepRuleMet) {
        const snapshot = planner.applyGenerated(result);
        notify(
          `Conflict-free schedule built: ${result.placements.length} classes across ${activePeriods(data).length} periods${
            result.lockedCount > 0 ? `, ${result.lockedCount} kept locked` : ""
          }. Saved as ${snapshot.name}.`,
          "success",
        );
        setTab("grid");
        return;
      }
      setSolve(result);
    }, 40);
  };

  const currentKey = useMemo(() => scheduleKey(data), [data]);
  const spaceCount = space?.count ?? null;
  const spaceStale = Boolean(space && space.key !== currentKey);
  const spaceBadge = useMemo(
    () => (spaceCount ? describeLayouts(spaceCount, spaceStale) : null),
    [spaceCount, spaceStale],
  );

  /*
   * Editing a rule makes the stored count wrong, so redo it quietly. Debounced
   * because a catalogue edit touches several courses in a row, and skipped while
   * nothing has been counted yet.
   */
  useEffect(() => {
    if (!space || space.key === currentKey) return;
    const timer = window.setTimeout(() => {
      setSpace({ key: currentKey, count: countTimetables(data) });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [space, currentKey, data]);

  /**
   * Step through the other valid layouts the count promises, without making a
   * saved version of each one. The run counter moves on, so each press lands on
   * a different arrangement; locks still apply, and Undo steps back.
   */
  const shuffleLayout = () => {
    if (data.courses.length === 0) return;
    setBusy(true);
    window.setTimeout(() => {
      const result = generateSchedule(data, data.meta.nextRun);
      setBusy(false);
      refreshSpace(data, scheduleKey(data));
      if (result.complete && result.structural.length === 0 && result.prepRuleMet) {
        const changed = result.placements.some((placement) => {
          const before = data.placements.find(
            (item) => item.courseId === placement.courseId && item.section === placement.section,
          );
          return !before || before.periodId !== placement.periodId || before.teacherId !== placement.teacherId;
        });
        if (!changed) {
          notify("This is the only layout the rules allow, so there is nothing else to show.", "info");
          return;
        }
        planner.applyLayout(result);
        notify("Showing another valid layout. Save version to keep this one.", "success");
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
    // A private repo's asset URL 404s without a signed-in, authorised account,
    // so send people to the Releases page to sign in first.
    if (WINDOWS_RELEASE_IS_PRIVATE && WINDOWS_RELEASES_PAGE) {
      window.open(WINDOWS_RELEASES_PAGE, "_blank", "noopener,noreferrer");
      return;
    }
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
      const imported = planner.importData(normalizePlannerData(parsed));
      notify(
        imported.dropped > 0
          ? `Imported ${parsed.courses.length} courses, but left out ${imported.dropped} class${
              imported.dropped === 1 ? "" : "es"
            } that pointed at a course, teacher or period this planner does not have.`
          : `Imported ${parsed.courses.length} courses and ${parsed.placements.length} placed classes.`,
        imported.dropped > 0 ? "info" : "success",
      );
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
              {data.courses.length} courses{" "}
              <span
                className="build-stamp"
                title="Build this page was made from. If this never changes after a refresh, the browser is showing a cached copy — hard-reload with Ctrl+Shift+R."
              >
                {__APP_BUILD__}
              </span>
            </p>
          </div>
          <div className="mast-actions">
            <button
              type="button"
              className="btn btn-sm saves-button"
              onClick={() => setSavesOpen(true)}
              title="Named planners: open, rename, create a new one from the shipped school, or delete"
            >
              <FolderOpen size={13} />{" "}
              <span className="saves-button-label">
                {planner.saves.find((save) => save.id === planner.activeSaveId)?.name ?? "Named saves"}
              </span>
            </button>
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
                ["classes", "Class list", ClipboardList, runningCourses],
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
        {missingCourses > 0 ? (
          <div className="shelf-warning" role="status">
            <AlertTriangle size={16} />
            <div className="shelf-warning-copy">
              <strong>
                This planner is missing {missingCourses} of the {CATALOG_SIZE} shipped courses
              </strong>{" "}
              and has {data.teachers.length} staff, so it is likely an old saved copy rather than the current build.
              You are on build {__APP_BUILD__}. Opening the shipped school keeps this grid in Saved versions.
            </div>
            <div className="shelf-warning-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  const kept = planner.openShippedSchool();
                  notify(
                    kept
                      ? `Opened the shipped school. Your earlier grid is kept as “${kept.name}”.`
                      : "Opened the shipped school.",
                    "success",
                  );
                }}
              >
                Open the shipped school
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const added = planner.loadCatalog();
                  notify(
                    added > 0
                      ? `Added ${added} courses from the school catalog.`
                      : "Every catalog course is already in this planner.",
                  );
                }}
              >
                Add missing courses only
              </button>
            </div>
          </div>
        ) : null}
        {tab === "classes" ? (
          <ClassList
            data={data}
            busy={busy}
            onBuild={runGenerate}
            onOpenGrid={() => setTab("grid")}
            onOpenCatalog={() => setTab("catalog")}
            onOpenSetup={() => setSetupOpen(true)}
          />
        ) : null}

        {tab === "grid" ? (
          <>
            <div className="page-head">
              <div>
                <h1>{shippedLayout ? "The shipped class list, laid out" : "Periods across. Teachers down."}</h1>
                <p>
                  {shippedLayout
                    ? "This layout came with the class list. It has not been checked against a full set of course rules, so treat it as a starting point, not a finished timetable."
                    : "Click any cell to assign a course, or drag a class to another cell. Every placement is checked against the catalog: allowed periods, eligible staff, column conflicts, and teacher load."}
                </p>
              </div>
            </div>

            {shippedLayout ? (
              <div className="notice warn grid-layout-warning">
                <AlertTriangle size={15} />
                <span>
                  <strong>This is not a finished schedule.</strong> It is the school's shipped class list arranged on
                  the grid so you can see it. Build a schedule to place every meeting against the rules before you
                  print or share it.
                </span>
              </div>
            ) : null}

            <div className="statusbar">
              <div className="stat">
                <span className="stat-num">
                  {metrics.placed}
                  <small>/{metrics.total}</small>
                </span>
                <span className="stat-lab">{shippedLayout ? "classes in the list" : "classes placed"}</span>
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
                  {totalIssues > 0
                    ? `${totalIssues} rule issue${totalIssues === 1 ? "" : "s"} to review`
                    : metrics.placed < metrics.total
                      ? `No rule breaks yet · ${metrics.total - metrics.placed} to place`
                      : shippedLayout
                        ? "Class list layout · no schedule claimed"
                        : "All rules passing"}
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
                {data.placements.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={shuffleLayout}
                    disabled={busy}
                    title="Show a different layout from the ones the rules allow. Not saved as a version until you save it."
                  >
                    <Shuffle size={13} /> Another layout
                  </button>
                ) : null}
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
                        label: "Check the school's conflict list",
                        icon: <ShieldCheck size={14} />,
                        onClick: () => setConflictCheck(true),
                      },
                      {
                        label: "Named saves…",
                        icon: <FolderOpen size={14} />,
                        onClick: () => setSavesOpen(true),
                      },
                      {
                        label: "Setup wizard",
                        icon: <Sparkles size={14} />,
                        onClick: () => setSetupOpen(true),
                      },
                      {
                        label: "Clear all course conflicts",
                        icon: <Eraser size={14} />,
                        onClick: () => {
                          if (
                            !window.confirm(
                              "Remove every course conflict from this planner? The catalog and schedule stay; only the exclusion rules are cleared.",
                            )
                          ) {
                            return;
                          }
                          const cleared = planner.clearAllConflicts();
                          notify(
                            cleared > 0
                              ? `Cleared ${cleared} course conflicts.`
                              : "There were no course conflicts to clear.",
                          );
                        },
                      },
                      {
                        label: "Start from scratch…",
                        icon: <Trash2 size={14} />,
                        // One route to a blank planner, in Planner settings, so
                        // "fresh start" cannot mean two different things.
                        onClick: () => setSettingsOpen(true),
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
                space={spaceBadge}
                onToggleLock={(placementId) => {
                  const placement = data.placements.find((item) => item.id === placementId);
                  const course = placement ? courses.get(placement.courseId) : undefined;
                  const locked = planner.toggleLock(placementId);
                  notify(
                    locked
                      ? `${course?.name ?? "Class"} locked. The next build keeps it in place.`
                      : `${course?.name ?? "Class"} unlocked.`,
                    "info",
                  );
                }}
                onUnlockAll={() => {
                  const count = planner.unlockAll();
                  if (count > 0) notify(`Unlocked ${count} class${count === 1 ? "" : "es"}.`, "info");
                }}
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
            onQuickAssign={(teacher) => setQuickTeacherId(teacher.id)}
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

      {quickTeacherId
        ? (() => {
            const teacher = teachers.get(quickTeacherId);
            if (!teacher) return null;
            return (
              <Modal
                open
                onClose={() => setQuickTeacherId(null)}
                eyebrow="Quick assign"
                title={`Add courses to the grid for ${teacher.name}`}
                wide
              >
                <QuickAssign
                  data={data}
                  teacher={teacher}
                  onAssign={(ids) => planner.quickAssign(teacher.id, ids)}
                  onToast={notify}
                  onClose={() => setQuickTeacherId(null)}
                />
              </Modal>
            );
          })()
        : null}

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
            {blockedPair && formError?.retry ? (
              <button
                type="button"
                className="btn btn-sm btn-allow"
                onClick={() => {
                  planner.allowPair(blockedPair.first.id, blockedPair.second.id);
                  setRetryPlace(formError.retry ?? null);
                  setFormError(null);
                }}
                title={`Record that ${blockedPair.first.name} and ${blockedPair.second.name} may share a column, then place this class again`}
              >
                Allow {blockedPair.first.code} and {blockedPair.second.code} to share a column
              </button>
            ) : null}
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
        {formError?.note ? <p className="form-note">{formError.note}</p> : null}
        <IssueList issues={formError?.issues ?? []} data={data} />
      </Modal>

      <Modal
        open={Boolean(solve)}
        onClose={() => setSolve(null)}
        eyebrow="Run report"
        title={
          solve?.complete && solve.prepRuleMet
            ? "Schedule built"
            : solve &&
                solve.placements.length === solve.totalSections &&
                solve.totalSections > 0 &&
                solve.structural.length === 0 &&
                solve.coverageIssues.length > 0
              ? "All classes placed, but grade coverage has gaps"
              : solve?.exhausted
                ? "No schedule fits these rules"
                : "Search stopped short of a full schedule"
        }
        accent={solve && !solve.complete ? "danger" : "default"}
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
        {solve ? <RunReport result={solve} data={data} space={spaceCount} /> : null}
      </Modal>

      <Drawer open={issueSheet} onClose={() => setIssueSheet(false)} title="Conflict review" eyebrow="Rule engine">
        <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
          {totalIssues === 0
            ? "Every placement clears the catalog rules."
            : "Each item names the course causing the break and the class it clashes with."}
        </p>
        <IssueList issues={[...structural, ...issues]} data={data} showAll />
        {defects.length > 0 ? (
          <>
            <p className="eyebrow" style={{ marginTop: 4 }}>
              Conflict data · fix these first
            </p>
            <ul className="issue-list">
              {defects.map((defect) => (
                <li className="issue" key={defect.key}>
                  <AlertTriangle size={15} className="issue-icon" />
                  <div className="issue-body">
                    <p className="issue-title">{defect.title}</p>
                    <p className="issue-detail">{defect.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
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
            <div className="ruled-out settings-wizard">
              <p className="eyebrow">Guided setup</p>
              <p className="field-hint" style={{ marginBottom: 8 }}>
                Walk through staff, course assignments and the conflict list in three steps. You can accept the
                shipped answers or set up your own.
              </p>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setSettingsOpen(false);
                  setSetupOpen(true);
                }}
              >
                <Sparkles size={13} /> Open setup wizard
              </button>
            </div>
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

            <FreshStart
              data={data}
              onReset={() => {
                const result = planner.resetToShippedDefaults();
                const parts: string[] = [];
                if (result.staffReset) parts.push("14 shipped teachers back");
                if (result.coursesRestored > 0 || result.coursesAdded > 0) {
                  parts.push(
                    `catalog restored${result.coursesAdded > 0 ? ` (+${result.coursesAdded} missing course${result.coursesAdded === 1 ? "" : "s"})` : ""}`,
                  );
                }
                parts.push(`${result.pairs} default conflict pair${result.pairs === 1 ? "" : "s"} applied`);
                const classes =
                  result.classesDropped > 0
                    ? ` ${result.classesDropped} class${result.classesDropped === 1 ? "" : "es"} that no longer match left the grid.`
                    : "";
                notify(`Reset to the shipped defaults: ${parts.join(", ")}.${classes}`, "success");
              }}
              onClear={(picks: FreshPicks) => {
                const before = defaultCounts(data);
                const result = planner.resetDefaults(picks);
                const parts: string[] = [];
                if (picks.teachers && before.teachers > 0)
                  parts.push(`${before.teachers} placeholder staff`);
                if (picks.courses && before.courses > 0) parts.push(`${before.courses} catalog courses`);
                if (picks.conflicts && before.conflicts > 0)
                  parts.push(`${before.conflicts} conflict pair${before.conflicts === 1 ? "" : "s"}`);
                if (parts.length === 0) {
                  notify("Nothing to remove — those defaults are already gone.", "info");
                  return;
                }
                const classes =
                  result.classesDropped > 0
                    ? ` ${result.classesDropped} class${result.classesDropped === 1 ? "" : "es"} left the grid.`
                    : "";
                notify(`Removed ${parts.join(", ")}.${classes}`, "success");
              }}
            />
          </>
        ) : null}
      </Modal>

      <Modal
        open={conflictCheck}
        onClose={() => setConflictCheck(false)}
        wide
        eyebrow="Conflict list"
        title="Turn your notes into conflict pairs"
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn btn-sm" onClick={() => setConflictCheck(false)}>
              Close
            </button>
          </>
        }
      >
        <ConflictListCheck
          data={data}
          onAddPairs={addConflictPairList}
          onAllowPair={allowSharingPair}
          onRevokeAllowedPair={revokeSharingPair}
        />
      </Modal>

      <SavesModal
        open={savesOpen}
        onClose={() => setSavesOpen(false)}
        saves={planner.saves}
        activeSaveId={planner.activeSaveId}
        location={planner.savesLocation}
        onOpen={planner.openSave}
        onCreate={planner.createSave}
        onRename={planner.renameSave}
        onDelete={planner.deleteSave}
        onOpenFolder={planner.openSavesFolder}
        onNotify={(message, tone = "info") => notify(message, tone)}
      />

      <SetupWizard
        open={setupOpen}
        data={data}
        shippedTeacherCount={defaultCounts(data).teachers}
        onClose={closeSetup}
        onFinish={closeSetup}
        onEditTeacher={(teacher) => setTeacherEditor({ teacher })}
        onAddTeacher={() => setTeacherEditor({ teacher: null })}
        onClearDefaultStaff={clearDefaultStaffFromWizard}
        onApplyDefaultStaff={planner.applyDefaultStaff}
        onEditCourse={(course) => setEditor({ course })}
        onApplyDefaultCourseAssignments={planner.applyDefaultCourseAssignments}
        onAddPairs={addConflictPairList}
        onClearAllConflicts={clearAllConflictsAsk}
        onAllowPair={allowSharingPair}
        onRevokeAllowedPair={revokeSharingPair}
      />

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
            {WINDOWS_RELEASE_IS_PRIVATE && WINDOWS_RELEASES_PAGE ? (
              <>
                <p>
                  Beta builds live on a private GitHub Releases page. You need a GitHub account that has been given
                  access to the project, so ask for an invitation before you start.
                </p>
                <p>
                  Open the{" "}
                  <a href={WINDOWS_RELEASES_PAGE} target="_blank" rel="noopener noreferrer">
                    Releases page
                  </a>
                  , sign in, then download <strong>ClassHole-Portable.exe</strong>. Copy it to the Windows 10 PC and
                  double-click. Windows shows a SmartScreen warning because the build is unsigned — choose{" "}
                  <strong>More info → Run anyway</strong>.
                </p>
              </>
            ) : (
              <p>
                Beta builds are published to this project&apos;s GitHub Releases page. Download{" "}
                <strong>ClassHole-Portable.exe</strong> there, copy it to the Windows 10 PC and double-click. Windows
                shows a SmartScreen warning because the build is unsigned — choose{" "}
                <strong>More info → Run anyway</strong>.
              </p>
            )}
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
          onSave={(course) => {
            const issues = planner.saveCourse(course);
            if (issues.length > 0) {
              notify(
                `Course saved. ${issues.length} existing placement${issues.length === 1 ? "" : "s"} now break${
                  issues.length === 1 ? "s" : ""
                } a rule — open “Conflict review” on the grid to see where.`,
                "info",
              );
            } else {
              notify("Course saved.", "success");
            }
            return issues;
          }}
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

function RunReport({
  result,
  data,
  space,
}: {
  result: SolveResult;
  data: PlannerData;
  space?: LayoutCount | null;
}) {
  const courses = courseIndex(data);
  const teachers = teacherIndex(data);
  const coverageBlocked =
    result.unplaced.length === 0 &&
    result.placements.length === result.totalSections &&
    result.totalSections > 0 &&
    result.coverageIssues.length > 0;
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
          {result.nodes.toLocaleString()} layouts tried · {result.attempts} restart
          {result.attempts === 1 ? "" : "s"} · {result.elapsedMs} ms
        </dd>
        {result.tightSections > 0 ? (
          <>
            <dt>Tightest classes</dt>
            <dd>
              {result.tightSections} had only one legal column
            </dd>
          </>
        ) : null}
        {space ? (
          <>
            <dt>Possible layouts</dt>
            <dd>
              {space.exact === null
                ? `at least ${space.counted.toLocaleString()}`
                : space.exact.toLocaleString()}{" "}
              <span style={{ color: "var(--muted)" }}>
                of up to {formatUpperBound(space.upperBound)} allowed by the periods alone
              </span>
            </dd>
          </>
        ) : null}
        {result.lockedCount > 0 ? (
          <>
            <dt>Kept locked</dt>
            <dd>
              {result.lockedCount} class{result.lockedCount === 1 ? "" : "es"} the run could not move
            </dd>
          </>
        ) : null}
      </dl>
      {result.lockedCount > 0 && !result.complete ? (
        <div className="notice warn">
          <Lock size={15} />
          <span>
            {result.lockedCount === 1 ? "1 class is" : `${result.lockedCount} classes are`} locked, and the rules
            cannot be met while {result.lockedCount === 1 ? "it stays" : "they stay"} put. Unlock{" "}
            {result.lockedCount === 1 ? "it" : "one"} on the grid (the lock on the class) and rebuild.
          </span>
        </div>
      ) : null}
      {result.complete && result.prepRuleMet ? (
        <div className="notice good">
          <CheckCircle2 size={15} />
          <span>
            All {result.totalSections} classes are placed and every rule holds.
            {result.tightSections > 0
              ? ` ${result.tightSections} of them had a single legal column, so there was little or no room to move — the search kept them there instead of bending a rule.`
              : " The rules left enough room for the search to arrange them freely."}
          </span>
        </div>
      ) : null}
      {result.structural.length > 0 ? (
        <div>
          <p className="eyebrow">Rules that make any schedule impossible</p>
          <IssueList issues={result.structural} data={data} showAll />
        </div>
      ) : null}
      {result.prepShortTeachers.length > 0 ? (
        <div className="notice danger">
          <AlertTriangle size={15} />
          <span>
            {result.prepShortTeachers.length === 1
              ? "1 teacher ends"
              : `${result.prepShortTeachers.length} teachers end`}{" "}
            the week with fewer than {Math.max(1, data.settings.minPrepPerTeacher)} free period
            {Math.max(1, data.settings.minPrepPerTeacher) === 1 ? "" : "s"}:{" "}
            {result.prepShortTeachers
              .map((id) => teachers.get(id)?.name ?? "a deleted teacher")
              .join(", ")}
            . Lower the required PREP, unlock a class or two, or give the teacher fewer classes.
          </span>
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
      {result.coverageIssues.length > 0 ? (
        <div>
          <p className="eyebrow">Grade coverage warnings</p>
          <IssueList issues={result.coverageIssues} data={data} showAll />
        </div>
      ) : null}
      {coverageBlocked ? (
        <div className="notice warn">
          <AlertTriangle size={15} />
          <span>
            Every class is placed, but at least one grade has no class in some period. The builder will not call
            this schedule finished while a grade is left without a class. Add or widen a course for the grade
            above, add meetings, or switch that period off; or apply the best attempt and adjust by hand.
          </span>
        </div>
      ) : null}
      {!result.complete && !result.exhausted && result.structural.length === 0 && !coverageBlocked ? (
        <div className="notice warn">
          <AlertTriangle size={15} />
          <span>
            The search hit its {result.elapsedMs} ms limit before it could either finish or prove the rules impossible.
            That is not proof: run it again for another attempt, or ease one constraint below to widen the space.
          </span>
        </div>
      ) : null}
      {!result.complete && result.structural.length === 0 && !coverageBlocked ? (
        <div className="notice warn">
          <AlertTriangle size={15} />
          <span>
            A small school with tight rules often has only a handful of valid timetables, and this rule set has none
            among the ones above. Something has to give: drop one conflict, add a teacher, or free another period.
          </span>
        </div>
      ) : null}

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
  const [matrixOpen, setMatrixOpen] = useState(false);
  const teachers = useMemo(() => new Map(data.teachers.map((item) => [item.id, item])), [data.teachers]);
  /**
   * The conflict rules as a single scannable list. Checking every course one at a
   * time is how a wrong rule survives, so this is the review surface: every
   * course, every partner, in one place.
   */
  const matrix = useMemo(() => {
    const byId = new Map(data.courses.map((course) => [course.id, course]));
    const rows = data.courses
      .map((course) => {
        const allowed = new Set(course.allowedWith ?? []);
        return {
          course,
          partners: course.conflicts
            .map((id) => byId.get(id))
            .filter((item): item is Course => Boolean(item))
            .map((item) => item.code)
            .sort(),
          overridden: course.conflicts
            .filter((id) => allowed.has(id))
            .map((id) => byId.get(id)?.code)
            .filter((code): code is string => Boolean(code))
            .sort(),
        };
      })
      .sort((a, b) => a.course.code.localeCompare(b.course.code));
    const pairs = rows.reduce((sum, row) => sum + row.partners.length, 0) / 2;
    const isolated = rows.filter((row) => row.partners.length === 0).map((row) => row.course.code);
    /** Each allowed pair once, in a stable order, for the review list. */
    const overrides = new Map<string, string>();
    for (const row of rows) {
      for (const code of row.overridden) {
        const key = [row.course.code, code].sort().join("|");
        overrides.set(key, key.split("|").join(" and "));
      }
    }
    return { rows, pairs, isolated, overrides: [...overrides.values()] };
  }, [data.courses]);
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
          <button type="button" className="btn btn-sm" onClick={() => setMatrixOpen(true)}>
            <ShieldCheck size={13} /> Review conflicts ({matrix.pairs})
            {matrix.overrides.length > 0 ? (
              <span className="override-badge">{matrix.overrides.length} overridden</span>
            ) : null}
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
                <th>Term</th>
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
                    <span
                      className={`mini-chip${course.term === "Y" ? "" : " tone-gold"}`}
                      title={
                        course.term === "Y"
                          ? "Meets all year, so it cannot share a teacher's cell."
                          : `Runs in ${TERM_LABEL[course.term].toLowerCase()} only, so it can share a cell with the opposite semester.`
                      }
                    >
                      {TERM_LABEL[course.term]}
                    </span>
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
                  <td colSpan={8} className="span-empty">
                    No course matches that search.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
      <Modal
        open={matrixOpen}
        onClose={() => setMatrixOpen(false)}
        eyebrow="Conflict matrix"
        title={`${matrix.pairs} conflict pair${matrix.pairs === 1 ? "" : "s"}${
          matrix.overrides.length > 0 ? ` · ${matrix.overrides.length} overridden` : ""
        }`}
        footer={
          <button type="button" className="btn btn-sm" onClick={() => setMatrixOpen(false)}>
            Close
          </button>
        }
      >
        <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
          Courses that cannot share a column, listed symmetrically. A pair means the same students, teacher or room would
          be needed twice, so the generator keeps them apart unless you override that pair.
        </p>
        {matrix.overrides.length > 0 ? (
          <div className="notice">
            <ArrowLeftRight size={15} />
            <span>
              <strong>Overridden:</strong> {matrix.overrides.join("; ")}. Still conflicts, but allowed to share a
              column for the current build. The exception is only kept in the saved planner when both courses are locked
              on the grid; otherwise the next build drops it. Switch it off in either course's conflict list.
            </span>
          </div>
        ) : null}
        {matrix.isolated.length > 0 ? (
          <div className="notice warn">
            <AlertTriangle size={15} />
            <span>
              {matrix.isolated.length} course{matrix.isolated.length === 1 ? " has" : "s have"} no conflicts at all:{" "}
              {matrix.isolated.join(", ")}. That is correct only if the course never competes for a slot. If students
              take it alongside another course, mark the pair or the timetable may double-book them.
            </span>
          </div>
        ) : null}
        <ul className="issue-list">
          {matrix.rows
            .filter((row) => row.partners.length > 0)
            .map((row) => (
              <li className="issue" key={row.course.id}>
                <div className="issue-body">
                  <p className="issue-title">
                    {row.course.code} · {row.course.name}{" "}
                    <span style={{ color: "var(--muted)", fontWeight: 400 }}>
                      {row.partners.length} conflict{row.partners.length === 1 ? "" : "s"}
                    </span>
                  </p>
                  <div className="issue-causes">{row.partners.join(", ")}</div>
                </div>
              </li>
            ))}
        </ul>
      </Modal>
    </>
  );
}

function StaffView({
  data,
  onEdit,
  onNew,
  onQuickAssign,
}: {
  data: PlannerData;
  onEdit: (teacher: Teacher) => void;
  onNew: () => void;
  /** Open the dialog that ticks which qualified courses to add to the grid. */
  onQuickAssign: (teacher: Teacher) => void;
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
                      <div className="qualified-cell">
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
                        <button
                          type="button"
                          className="btn btn-sm qualified-add"
                          onClick={() => onQuickAssign(teacher)}
                          title={`Tick which of ${teacher.name}’s qualified courses to add to the grid`}
                        >
                          <ListPlus size={13} aria-hidden="true" /> Add to grid
                        </button>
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
  onRestore: (id: string) => { dropped: number };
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
                        const restored = onRestore(snapshot.id);
                        onToast(
                          restored.dropped > 0
                            ? `Restored “${snapshot.name}”, but left out ${restored.dropped} class${
                                restored.dropped === 1 ? "" : "es"
                              } whose course, teacher or period no longer exists.`
                            : `Restored “${snapshot.name}” to the live grid.`,
                          restored.dropped > 0 ? "info" : "success",
                        );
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
