import { useMemo } from "react";
import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  ClipboardList,
  Printer,
  Settings,
  Sparkles,
  Users,
} from "lucide-react";
import { departmentTone, initials, toneClass } from "./ui";
import { buildClassList, gradeRangeLabel } from "../lib/class-list";
import type { PlannerData } from "../lib/types";
import { TERM_LABEL } from "../lib/types";

/**
 * The opening view: the school's classes listed by teacher.
 *
 * It is intentionally not the grid. The grid answers "what happens in period 3",
 * which is a schedule question; the school asked to start from its class list,
 * which only says who teaches what and how many meetings each class has. Putting
 * that on a period grid made a shipped list look like a finished timetable, and
 * a finished timetable is a claim this app has not earned until it has checked
 * every rule.
 */
export function ClassList({
  data,
  busy,
  onBuild,
  onOpenGrid,
  onOpenCatalog,
  onOpenSetup,
}: {
  data: PlannerData;
  busy: boolean;
  onBuild: () => void;
  onOpenGrid: () => void;
  onOpenCatalog: () => void;
  onOpenSetup: () => void;
}) {
  const model = useMemo(() => buildClassList(data), [data]);
  const classes = model.runningCourses;
  const meetings = model.totalMeetings;

  return (
    <div className="class-list">
      <div className="page-head class-list-head">
        <div>
          <p className="eyebrow">{model.shipped ? "Shipped class list · not a schedule" : "Class list · not a schedule"}</p>
          <h1>Who teaches what</h1>
          <p>
            The school's courses, grouped by teacher. Every row is a class and the number beside it is how many
            meetings it runs. No period has been chosen here.
          </p>
        </div>
        <div className="class-list-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onBuild}
            disabled={busy || classes === 0}
          >
            <Sparkles size={15} className={busy ? "spin" : ""} />
            {busy ? "Building schedule…" : "Build a schedule"}
          </button>
          <button type="button" className="btn" onClick={onOpenGrid}>
            <CalendarDays size={14} /> Open the grid
          </button>
          <button type="button" className="btn btn-ghost" onClick={onOpenSetup}>
            <Settings size={14} /> Setup wizard
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => window.print()}>
            <Printer size={14} /> Print
          </button>
        </div>
      </div>

      <div className="notice warn class-list-warning">
        <AlertTriangle size={16} />
        <span>
          <strong>This is a class list, not a schedule.</strong> It tells you who teaches what and how many
          meetings each class has. It does not say when anything meets, and it makes no claim that these classes
          fit together. Build a schedule to place every meeting in a period and check the rules.
        </span>
      </div>

      <div className="statusbar class-list-stats">
        <div className="stat">
          <span className="stat-num">{data.teachers.length}</span>
          <span className="stat-lab">teachers</span>
        </div>
        <div className="stat">
          <span className="stat-num">{classes}</span>
          <span className="stat-lab">courses running</span>
        </div>
        <div className="stat">
          <span className="stat-num">{meetings}</span>
          <span className="stat-lab">class meetings</span>
        </div>
        <div className="stat">
          <span className="stat-num">
            {model.teachers.filter((row) => row.meetings > 0).length}
            <small>/{data.teachers.length}</small>
          </span>
          <span className="stat-lab">teachers with classes</span>
        </div>
        <div className="stat-action">
          <span className="class-list-badge">
            <ClipboardList size={13} /> No periods assigned
          </span>
        </div>
      </div>

      <div className="teacher-grid">
        {model.teachers.map(({ teacher, entries, meetings: teacherMeetings, grades }) => (
          <article className="teacher-card" key={teacher.id}>
            <header className="teacher-card-head">
              <span className={`teacher-initials ${departmentTone(teacher.department)}`}>
                {initials(teacher.name)}
              </span>
              <div className="teacher-identity">
                <h2>{teacher.name}</h2>
                <p>
                  {teacher.department}
                  <span aria-hidden="true"> · </span>
                  {gradeRangeLabel(grades)}
                </p>
              </div>
              <span className="teacher-meetings" title={`${teacherMeetings} class meetings`}>
                {teacherMeetings}
                <small>{teacherMeetings === 1 ? " mtg" : " mtgs"}</small>
              </span>
            </header>

            {entries.length > 0 ? (
              <ul className="class-rows">
                {entries.map((entry) => {
                  const { course, placed, sections, sharedStaff } = entry;
                  return (
                    <li className="class-row" key={course.id}>
                      <span className={`class-code ${toneClass(course.color)}`}>{course.code}</span>
                      <span className="class-body">
                        <span className="class-name">{course.name}</span>
                        <span className="class-meta">
                          {gradeRangeLabel(course.grades)}
                          {course.term !== "Y" ? (
                            <span className={`class-term term-${course.term.toLowerCase()}`}>
                              {TERM_LABEL[course.term]}
                            </span>
                          ) : null}
                          {sharedStaff.length > 0 ? (
                            <span
                              className="class-shared"
                              title={`Also eligible: ${sharedStaff.map((member) => member.name).join(", ")}`}
                            >
                              shared
                            </span>
                          ) : null}
                        </span>
                      </span>
                      <span className={`class-meetings${placed !== sections ? " is-short" : ""}`}>
                        {placed}
                        {placed !== sections ? <small> of {sections}</small> : null}
                        <small>{placed === 1 ? " mtg" : " mtgs"}</small>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="class-empty">No classes in the latest class list.</p>
            )}
          </article>
        ))}
      </div>

      {model.unassigned.length > 0 ? (
        <section className="class-unassigned">
          <div className="class-section-head">
            <div>
              <p className="eyebrow">Needs a teacher</p>
              <h2>
                {model.unassigned.length} running course{model.unassigned.length === 1 ? "" : "s"} not assigned
              </h2>
            </div>
            <span className="class-section-count">
              {model.unassignedMeetings} meeting{model.unassignedMeetings === 1 ? "" : "s"}
            </span>
          </div>
          <p className="class-section-copy">
            These classes are in the catalog and have meetings, but no teacher in the class list. Assign one, or
            set the meetings to zero if the course is not running.
          </p>
          <div className="unassigned-rows">
            {model.unassigned.map((entry) => (
              <div className="unassigned-row" key={entry.course.id}>
                <span className={`class-code ${toneClass(entry.course.color)}`}>{entry.course.code}</span>
                <span className="class-body">
                  <span className="class-name">{entry.course.name}</span>
                  <span className="class-meta">{gradeRangeLabel(entry.course.grades)}</span>
                </span>
                <span className="class-meetings">
                  {entry.sections}
                  <small>{entry.sections === 1 ? " mtg" : " mtgs"}</small>
                </span>
              </div>
            ))}
          </div>
          <button type="button" className="btn btn-sm" onClick={onOpenCatalog}>
            <BookOpen size={13} /> Open the course catalog
          </button>
        </section>
      ) : null}

      <footer className="class-list-footer">
        <Users size={14} />
        <span>
          {model.teachers.length} teachers · {classes} running courses · {meetings} class meetings. A finished
          schedule must place every meeting in a period without putting conflicting courses in the same column.
        </span>
      </footer>
    </div>
  );
}
