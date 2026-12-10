import { useMemo, useState } from "react";
import { AlertTriangle, Plus, Search, X } from "lucide-react";
import type { Issue } from "../lib/rules";
import { occupancy } from "../lib/rules";
import type { Course, Placement, PlannerData, Teacher } from "../lib/types";
import { activePeriods } from "../lib/types";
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
}: GridProps) {
  const [query, setQuery] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const courses = useMemo(() => new Map(data.courses.map((c) => [c.id, c])), [data.courses]);
  const cells = useMemo(() => occupancy(data), [data]);
  const issueByPlacement = useMemo(() => {
    const map = new Map<string, Issue[]>();
    for (const issue of issues) {
      for (const id of issue.placementIds ?? []) {
        map.set(id, [...(map.get(id) ?? []), issue]);
      }
    }
    return map;
  }, [issues]);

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
          Click a cell to assign · drag a class to move it
        </span>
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
              const load = data.placements.filter((placement) => placement.teacherId === teacher.id).length;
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
                  {data.settings.periods.map((period) => {
                    const cellId = `${period.id}::${teacher.id}`;
                    const placement = cells.get(cellId);
                    const course = placement ? courses.get(placement.courseId) : undefined;
                    const cellIssues = placement ? issueByPlacement.get(placement.id) ?? [] : [];
                    const unavailable = teacher.unavailable.includes(period.id);
                    const pinnedPrep = teacher.prepPins.includes(period.id);
                    const dimmed = highlightCourseId && (!course || course.id !== highlightCourseId);
                    const isDrop = dropTarget === cellId;
                    if (placement && course) {
                      return (
                        <td
                          key={period.id}
                          className={`grid-cell has-class${cellIssues.length ? " has-issue" : ""}${isDrop ? " is-drop" : ""}`}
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
                          <div
                            className={`block ${toneClass(course.color)}${dimmed ? " is-dim" : ""}`}
                            draggable
                            onDragStart={() => setDragId(placement.id)}
                            onDragEnd={() => setDragId(null)}
                            onClick={() => onPlacementClick(placement)}
                          >
                            <span className="block-code">{course.code}</span>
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
