import { useMemo, useState } from "react";
import { Check, ListPlus } from "lucide-react";
import type { PlannerData, Teacher } from "../lib/types";
import { activePeriods } from "../lib/types";
import {
  meetingCount,
  qualifiedCourses,
  unplacedMeetings,
  type QuickAssignResult,
} from "../lib/quick-assign";
import { toneClass } from "./ui";

/**
 * Staff page: tick which of a teacher's qualified courses to put on the grid.
 *
 * The courses offered are exactly the teacher's qualified list (the courses
 * whose staff list names them). Each course shows how many of its meetings are
 * still waiting for a period; "Add to grid" hands the ticked courses to the
 * quick-assign action, which places every meeting only where the rule engine
 * finds no rule broken and reports back whatever could not be placed.
 */
export function QuickAssign({
  data,
  teacher,
  onAssign,
  onToast,
  onClose,
}: {
  data: PlannerData;
  teacher: Teacher;
  /** Run the placement and return what happened (data is the new planner). */
  onAssign: (courseIds: string[]) => QuickAssignResult;
  onToast: (message: string, tone?: "info" | "success" | "error") => void;
  onClose: () => void;
}) {
  const periods = activePeriods(data);
  const qualified = useMemo(() => qualifiedCourses(data, teacher.id), [data, teacher.id]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [report, setReport] = useState<{ result: QuickAssignResult; courseIds: string[] } | null>(null);

  // Only courses that still have meetings to place can be chosen, so stale ids
  // left in `selected` after a course changes or loses this teacher never count.
  const rows = qualified.map((course) => ({
    course,
    total: meetingCount(course),
    remaining: unplacedMeetings(data, course.id),
  }));
  const openRows = rows.filter((row) => row.remaining > 0);
  const chosen = openRows.filter((row) => selected.has(row.course.id));
  const chosenMeetings = chosen.reduce((sum, row) => sum + row.remaining, 0);

  const toggle = (courseId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(courseId)) next.delete(courseId);
      else next.add(courseId);
      return next;
    });
  };

  const assign = () => {
    if (chosen.length === 0) return;
    const ids = chosen.map((row) => row.course.id);
    const result = onAssign(ids);
    setReport({ result, courseIds: ids });
    setSelected(new Set(ids.filter((id) => unplacedMeetings(result.data, id) > 0)));
    if (result.placed > 0) {
      const titles = ids
        .map((id) => result.data.courses.find((course) => course.id === id))
        .filter((course): course is NonNullable<typeof course> => Boolean(course))
        .map((course) => `${course.code}${result.placedByCourse[course.id] ? ` +${result.placedByCourse[course.id]}` : ""}`);
      const summary = `Added ${result.placed} class${result.placed === 1 ? "" : "es"} to the grid for ${teacher.name}: ${titles.join(", ")}.${
        result.blocked.length ? ` ${result.blocked.length} course${result.blocked.length === 1 ? "" : "s"} could not be fully placed.` : ""
      }`;
      onToast(summary, result.blocked.length ? "info" : "success");
    } else {
      onToast(`No class could be placed for ${teacher.name}. Nothing was changed.`, "info");
    }
  };

  const reportNames = report
    ? report.courseIds
        .map((id) => report.result.data.courses.find((course) => course.id === id))
        .filter((course): course is NonNullable<typeof course> => Boolean(course))
    : [];

  return (
    <div className="quick-assign">
      <p className="quick-intro">
        {teacher.name} is qualified for {qualified.length} course{qualified.length === 1 ? "" : "s"}. Tick the ones to add
        to the grid; each course’s remaining meetings go into free {periods.length === 1 ? "period" : "periods"} where
        every rule passes. Anything that cannot be placed is listed below and left off the grid.
      </p>

      {rows.length === 0 ? (
        <p className="quick-empty">
          No course lists {teacher.name} as staff yet. Add them to a course’s staff list in the Classes tab, or assign an
          unqualified course from the grid with the override toggle.
        </p>
      ) : (
        <>
          <div className="quick-tools">
            <span className="quick-count">
              {openRows.length} of {rows.length} course{rows.length === 1 ? "" : "s"} still{" "}
              {openRows.length === 1 ? "has" : "have"} meetings to place
            </span>
            <span className="spacer" />
            <button
              type="button"
              className="btn btn-sm"
              disabled={openRows.length === 0}
              onClick={() => setSelected(new Set(openRows.map((row) => row.course.id)))}
            >
              Select all that need meetings
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={chosen.length === 0}
              onClick={() => setSelected(new Set())}
            >
              Clear
            </button>
          </div>

          <ul className="quick-list">
            {rows.map(({ course, total, remaining }) => {
              const checked = remaining > 0 && selected.has(course.id);
              const inputId = `quick-${course.id}`;
              return (
                <li key={course.id} className={remaining === 0 ? "is-done" : checked ? "is-checked" : ""}>
                  <label htmlFor={inputId} className="quick-row">
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={checked}
                      disabled={remaining === 0}
                      onChange={() => toggle(course.id)}
                    />
                    <span className={`picker-chip ${toneClass(course.color)}`}>{course.code}</span>
                    <span className="picker-body">
                      <span className="picker-name">{course.name}</span>
                      <span className="picker-meta">
                        {course.department} · Grades {course.grades.join(", ") || "—"}
                        {total === 0 ? " · no meetings set" : ""}
                      </span>
                    </span>
                    <span className="picker-flags">
                      {remaining === 0 ? (
                        <span className="tag good">
                          <Check size={10} aria-hidden="true" /> All {total} placed
                        </span>
                      ) : (
                        <span className="tag mono">
                          {remaining} of {total} left
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {report ? (
        <div className="quick-report" role="status">
          {report.result.placed > 0 ? (
            <p className="quick-report-ok">
              <Check size={13} aria-hidden="true" /> Added {report.result.placed} class
              {report.result.placed === 1 ? "" : "es"} to the grid for {teacher.name}
              {reportNames.length
                ? `: ${reportNames
                    .map((course) => `${course.code}${report.result.placedByCourse[course.id] ? ` +${report.result.placedByCourse[course.id]}` : ""}`)
                    .join(", ")}`
                : ""}
              .
            </p>
          ) : (
            <p className="quick-report-none">Nothing was placed, so the grid is unchanged.</p>
          )}
          {report.result.blocked.length > 0 ? (
            <>
              <p className="quick-report-warn">
                Still waiting for a free period ({report.result.blocked.length} course
                {report.result.blocked.length === 1 ? "" : "s"}):
              </p>
              <ul className="quick-blocked">
                {report.result.blocked.map((item) => {
                  const course = report.result.data.courses.find((entry) => entry.id === item.courseId);
                  const reasons = [...new Set(item.issues.map((issue) => issue.title))];
                  return (
                    <li key={item.courseId}>
                      <strong>
                        {course?.code ?? "Course"} — {item.remaining} meeting{item.remaining === 1 ? "" : "s"} left
                      </strong>
                      {reasons.length ? (
                        <ul className="quick-reasons">
                          {reasons.map((title) => (
                            <li key={title}>{title}</li>
                          ))}
                        </ul>
                      ) : (
                        <ul className="quick-reasons">
                          <li>No period is enabled in Planner settings.</li>
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="quick-report-hint">
                Free a period for {teacher.name}, check the course’s period rules, or move a conflicting class, then try
                again. Locked classes and PREP periods are never changed by quick assign.
              </p>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="quick-actions">
        <span className="quick-summary">
          {chosen.length === 0
            ? "Tick at least one course."
            : `${chosen.length} course${chosen.length === 1 ? "" : "s"} selected · ${chosenMeetings} meeting${
                chosenMeetings === 1 ? "" : "s"
              } to place`}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="btn btn-primary"
          disabled={chosen.length === 0}
          onClick={assign}
          title={
            chosen.length === 0
              ? "Tick the qualified courses to add to the grid"
              : `Place the remaining meetings of ${chosen.map((row) => row.course.code).join(", ")} for ${teacher.name}`
          }
        >
          <ListPlus size={14} aria-hidden="true" /> Add to grid
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
