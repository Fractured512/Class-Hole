import { useMemo, useState } from "react";
import { AlertTriangle, Lock, LockOpen, Plus, Search, X } from "lucide-react";
import type { Issue } from "../lib/rules";
import type { Course, Placement, PlannerData, Teacher } from "../lib/types";
import { activePeriods, TERM_LABEL } from "../lib/types";
import { coursesConflict, pairAllowed } from "../lib/conflicts";
import { timeRange } from "../lib/time";
import { initials, Meter, toneClass } from "./ui";

interface GridProps {
  data: PlannerData;
  onCellClick: (periodId: string, teacherId: string) => void;
  onPlacementClick: (placement: Placement) => void;
  onDragPlacement: (placementId: string, teacherId: string, periodId: string) => void;
  onTeacherClick: (teacher: Teacher) => void;
  issues: Issue[];
  highlightCourseId: string | null;
  onOpenIssues: () => void;
  onToggleLock: (placementId: string) => void;
  onUnlockAll: () => void;
  /** How many lawful layouts exist for these rules, once one has been counted. */
  space?: { label: string; detail: string } | null;
}

export function MasterGrid({
  data,
  onCellClick,
  onPlacementClick,
  onDragPlacement,
  onTeacherClick,
  issues,
  highlightCourseId,
  onOpenIssues,
  onToggleLock,
  onUnlockAll,
  space,
}: GridProps) {
  const [query, setQuery] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const courses = useMemo(() => new Map(data.courses.map((c) => [c.id, c])), [data.courses]);
  /**
   * Course id -> the partner it is allowed to sit beside, for every override
   * that is actually in force somewhere on the grid. Sharing a column usually
   * means different rows, so this is worked out from the whole column rather
   * than from a single cell.
   */
  const overridePartners = useMemo(() => {
    const byPeriod = new Map<string, string[]>();
    for (const placement of data.placements) {
      const list = byPeriod.get(placement.periodId) ?? [];
      list.push(placement.courseId);
      byPeriod.set(placement.periodId, list);
    }
    const partners = new Map<string, string>();
    for (const list of byPeriod.values()) {
      for (const courseId of list) {
        const course = courses.get(courseId);
        if (!course) continue;
        for (const otherId of list) {
          if (otherId === courseId) continue;
          const other = courses.get(otherId);
          if (!other || !coursesConflict(course, other) || !pairAllowed(course, other)) continue;
          if (!partners.has(courseId)) partners.set(courseId, other.name);
        }
      }
    }
    return partners;
  }, [data.placements, courses]);
  /**
   * Every placement per cell. A teacher's cell normally holds one class, but a
   * fall and a spring course may share it, so this cannot be a one-per-cell map.
   */
  const cells = useMemo(() => {
    const map = new Map<string, Placement[]>();
    for (const placement of data.placements) {
      const key = `${placement.periodId}::${placement.teacherId}`;
      map.set(key, [...(map.get(key) ?? []), placement]);
    }
    return map;
  }, [data]);
  const issueByPlacement = useMemo(() => {
    const map = new Map<string, Issue[]>();
    for (const issue of issues) {
      for (const id of issue.placementIds ?? []) {
        map.set(id, [...(map.get(id) ?? []), issue]);
      }
    }
    return map;
  }, [issues]);

  const lockedCount = data.placements.filter((placement) => placement.locked).length;

  const teachers = data.teachers.filter((teacher) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    const taught = data.courses
      .filter((course) => course.staff.includes(teacher.id))
      .map((course) => `${course.code} ${course.name}`)
      .join(" ");
    return `${teacher.name} ${teacher.department} ${taught}`.toLowerCase().includes(q);
  });

  return (
    <div className="grid-shell">
      <div className="grid-toolbar">
        <label className="search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter teachers or courses"
            aria-label="Filter teachers or courses"
          />
          {query ? (
            <button type="button" className="search-clear" onClick={() => setQuery("")} aria-label="Clear filter">
              <X size={12} />
            </button>
          ) : null}
        </label>
        <span className="grid-hint">
          Click a cell to assign · drag a class to move it · lock a class to keep it through a rebuild
        </span>
        {space ? (
          <span className="grid-space" title={space.detail}>
            {space.label}
          </span>
        ) : null}
        {lockedCount > 0 ? (
          <span className="grid-locked">
            <Lock size={12} aria-hidden="true" />
            {lockedCount} locked
            <button type="button" className="link-btn" onClick={onUnlockAll}>
              Unlock all
            </button>
          </span>
        ) : null}
        {issues.length > 0 ? (
          <button type="button" className="btn btn-sm btn-danger grid-issue-btn" onClick={onOpenIssues}>
            <AlertTriangle size={13} /> {issues.length} rule {issues.length === 1 ? "break" : "breaks"}
          </button>
        ) : null}
      </div>

      <div className="grid-scroll">
        <table className="grid" aria-label="Master schedule grid">
          <thead>
            <tr>
              <th scope="col" className="corner">
                <span className="corner-teacher">Teacher</span>
                <span className="corner-period">Period →</span>
              </th>
              {activePeriods(data).map((period) => (
                <th scope="col" key={period.id} className="period-head">
                  <span className="period-label">{period.label.replace("Period ", "P")}</span>
                  <span className="period-time">
                    {timeRange(period.start, period.end)}
                  </span>
                </th>
              ))}
              <th scope="col" className="load-head">
                Load
              </th>
            </tr>
          </thead>
          <tbody>
            {teachers.map((teacher) => {
              // Columns taught, not classes: a fall/spring pair shares one period.
              const load = new Set(
                data.placements
                  .filter((placement) => placement.teacherId === teacher.id)
                  .map((placement) => placement.periodId),
              ).size;
              return (
                <tr key={teacher.id}>
                  <th scope="row" className="teacher-cell">
                    <button type="button" className="teacher-btn" onClick={() => onTeacherClick(teacher)}>
                      <span className="avatar" aria-hidden="true">
                        {initials(teacher.name)}
                      </span>
                      <span className="teacher-text">
                        <span className="teacher-name">{teacher.name}</span>
                        <span className="teacher-dept">
                          {teacher.department} · {activePeriods(data).length - load} PREP
                        </span>
                      </span>
                    </button>
                  </th>
                  {/**
                    * Must be the same list as the header above. Rendering every
                    * period record here while the header shows only enabled ones
                    * shifts each row left by the number of disabled periods, so a
                    * click under "P1" landed in the P0 cell.
                    */}
                  {activePeriods(data).map((period) => {
                    const cellId = `${period.id}::${teacher.id}`;
                    const here = cells.get(cellId) ?? [];
                    const unavailable = teacher.unavailable.includes(period.id);
                    const pinnedPrep = teacher.prepPins.includes(period.id);
                    const isDrop = dropTarget === cellId;
                    if (here.length > 0) {
                      const anyIssue = here.some((placement) => (issueByPlacement.get(placement.id) ?? []).length > 0);
                      return (
                        <td
                          key={period.id}
                          className={`grid-cell has-class${anyIssue ? " has-issue" : ""}${here.length > 1 ? " is-shared" : ""}${isDrop ? " is-drop" : ""}`}
                          onDragOver={(event) => {
                            event.preventDefault();
                            setDropTarget(cellId);
                          }}
                          onDragLeave={() => setDropTarget(null)}
                          onDrop={(event) => {
                            event.preventDefault();
                            setDropTarget(null);
                            if (dragId) onDragPlacement(dragId, teacher.id, period.id);
                            setDragId(null);
                          }}
                        >
                          <div className={`block-stack${here.length > 1 ? " is-pair" : ""}`}>
                            {here.map((placement) => {
                              const course = courses.get(placement.courseId);
                              if (!course) return null;
                              const cellIssues = issueByPlacement.get(placement.id) ?? [];
                              const dimmed = highlightCourseId && course.id !== highlightCourseId;
                              const locked = Boolean(placement.locked);
                              const overridePartner = overridePartners.get(course.id) ?? null;
                              return (
                                <div
                                  key={placement.id}
                                  className={`block ${toneClass(course.color)}${dimmed ? " is-dim" : ""}${locked ? " is-locked" : ""}`}
                                  draggable
                                  onDragStart={() => setDragId(placement.id)}
                                  onDragEnd={() => setDragId(null)}
                                  onClick={() => onPlacementClick(placement)}
                                  title={
                                    course.term === "Y"
                                      ? `${course.name} · all year`
                                      : `${course.name} · ${TERM_LABEL[course.term]} only`
                                  }
                                >
                                  <button
                                    type="button"
                                    className={`lock-btn${locked ? " is-on" : ""}`}
                                    aria-pressed={locked}
                                    aria-label={`${locked ? "Unlock" : "Lock"} ${course.name} with ${
                                      data.teachers.find((item) => item.id === placement.teacherId)?.name ?? "this teacher"
                                    } in ${period.label}`}
                                    title={
                                      locked
                                        ? "Locked: the next build keeps this class exactly here."
                                        : "Lock this class so the next build keeps it here."
                                    }
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onToggleLock(placement.id);
                                    }}
                                    draggable={false}
                                    onDragStart={(event) => event.stopPropagation()}
                                  >
                                    {locked ? <Lock size={10} /> : <LockOpen size={10} />}
                                  </button>
                                  <span className="block-code">
                                    {course.code}
                                    {course.term !== "Y" ? (
                                      <span className="block-term">{course.term}</span>
                                    ) : null}
                                    {overridePartner ? (
                                      <span
                                        className="block-override"
                                        title={`${course.name} conflicts with ${overridePartner}, but you allowed the pair to share a column.`}
                                      >
                                        OVR
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="block-name">{course.name}</span>
                                  {course.sections > 1 ? (
                                    <span className="block-section">§{placement.section}</span>
                                  ) : null}
                                  {cellIssues.length ? (
                                    <span className="block-warn" title={cellIssues[0].title}>
                                      <AlertTriangle size={11} />
                                    </span>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                          {here.length === 1 ? (
                            /**
                             * A cell with one class can still take a class from
                             * the opposite semester. Without this the only way
                             * to reach that second slot was a drag, which made
                             * the fall/spring rule look like it did not exist.
                             */
                            <button
                              type="button"
                              className="cell-add is-overlay"
                              onClick={() => onCellClick(period.id, teacher.id)}
                              aria-label={`Assign a second course to ${teacher.name} in ${period.label}`}
                              title="Add a course from the opposite semester to this cell"
                            >
                              <Plus size={11} />
                            </button>
                          ) : null}
                        </td>
                      );
                    }
                    return (
                      <td
                        key={period.id}
                        className={`grid-cell${unavailable ? " is-unavailable" : ""}${pinnedPrep ? " is-prep" : ""}${isDrop ? " is-drop" : ""}`}
                        onDragOver={(event) => {
                          event.preventDefault();
                          setDropTarget(cellId);
                        }}
                        onDragLeave={() => setDropTarget(null)}
                        onDrop={(event) => {
                          event.preventDefault();
                          setDropTarget(null);
                          if (dragId) onDragPlacement(dragId, teacher.id, period.id);
                          setDragId(null);
                        }}
                      >
                        <button
                          type="button"
                          className="cell-add"
                          onClick={() => onCellClick(period.id, teacher.id)}
                          aria-label={`Assign a course to ${teacher.name} in ${period.label}`}
                        >
                          <Plus size={13} />
                        </button>
                        {!pinnedPrep && !unavailable ? (
                          /**
                           * A nominal PREP tile, not a scheduled prep. It fills
                           * the empty cells so a teacher's day reads at a glance;
                           * the add button above it still opens the course picker.
                           */
                          <span className="prep-tile" aria-hidden="true">
                            <span className="prep-tile-label">PREP</span>
                            <span className="prep-tile-note">open</span>
                          </span>
                        ) : null}
                        {pinnedPrep ? <span className="prep-mark">PREP</span> : null}
                        {unavailable && !pinnedPrep ? <span className="unavailable-mark">Unavailable</span> : null}
                      </td>
                    );
                  })}
                  <td className="load-cell">
                    <Meter value={load} max={teacher.maxLoad} />
                    <span className={`load-num${load > teacher.maxLoad ? " over" : ""}`}>
                      {load}/{teacher.maxLoad}
                    </span>
                  </td>
                </tr>
              );
            })}
            {teachers.length === 0 ? (
              <tr>
                <td colSpan={activePeriods(data).length + 2} className="grid-empty">
                  No teachers match “{query}”. Clear the filter or add staff in the Staff tab.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CoursePicker({
  data,
  periodId,
  teacherId,
  onPick,
  onClose,
}: {
  data: PlannerData;
  periodId: string;
  teacherId: string;
  onPick: (course: Course) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const teacher = data.teachers.find((item) => item.id === teacherId);
  const period = data.settings.periods.find((item) => item.id === periodId);
  const eligible = data.courses.filter((course) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return `${course.code} ${course.name} ${course.department}`.toLowerCase().includes(q);
  });
  return (
    <div className="picker">
      <div className="picker-head">
        <div>
          <p className="eyebrow">Assign a course</p>
          <h3>
            {teacher?.name} · {period?.label}
          </h3>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close picker">
          <X size={15} />
        </button>
      </div>
      <label className="search picker-search">
        <Search size={14} aria-hidden="true" />
        <input
          autoFocus
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search the catalog"
          aria-label="Search the catalog"
        />
      </label>
      <ul className="picker-list">
        {eligible.map((course) => {
          const staffOk = course.staff.includes(teacherId);
          const periodOk = course.periods.includes(periodId);
          return (
            <li key={course.id}>
              <button type="button" className="picker-row" onClick={() => onPick(course)}>
                <span className={`picker-chip ${toneClass(course.color)}`}>{course.code}</span>
                <span className="picker-body">
                  <span className="picker-name">{course.name}</span>
                  <span className="picker-meta">
                    {course.department} · Grades {course.grades.join(", ") || "—"}
                    {course.term !== "Y" ? ` · ${TERM_LABEL[course.term]} only` : ""}
                  </span>
                </span>
                <span className="picker-flags">
                  {periodOk ? <span className="tag good">Period ok</span> : <span className="tag danger">Not this period</span>}
                  {staffOk ? <span className="tag good">Staff ok</span> : <span className="tag danger">Not this teacher</span>}
                </span>
              </button>
            </li>
          );
        })}
        {eligible.length === 0 ? <li className="picker-empty">No course matches that search.</li> : null}
      </ul>
      <p className="picker-foot">
        Rules are checked when you place the course. A blocked placement explains which course caused it.
      </p>
    </div>
  );
}
