import { AlertTriangle, Eraser, GraduationCap, Users } from "lucide-react";
import { clearDefaultCourses, clearDefaultTeachers, defaultCounts } from "../lib/reset";
import type { PlannerData } from "../lib/types";

export type FreshPicks = { teachers: boolean; courses: boolean; conflicts: boolean };

/**
 * The "start from scratch" box, at the bottom of Planner settings.
 *
 * Three separate clears rather than one reset button: a school usually wants to
 * replace its staff or its course list, not both, and being able to do one at a
 * time is what makes the defaults safe to ship. Each action only touches rows
 * this build supplied, and the count on the button is read from the planner, so
 * it cannot claim to remove something that is not there.
 */
export function FreshStart({ data, onClear }: { data: PlannerData; onClear: (picks: FreshPicks) => void }) {
  const counts = defaultCounts(data);
  // Previews, so the confirmation can quote the damage instead of saying "some".
  const teachers = clearDefaultTeachers(data);
  const courses = clearDefaultCourses(data);

  const classesLine = (live: number, versions: number) => {
    const parts: string[] = [];
    if (live > 0) parts.push(`${live} class${live === 1 ? "" : "es"} on the grid`);
    if (versions > 0) parts.push(`${versions} in saved versions`);
    return parts.join(" and ");
  };

  return (
    <div className="fresh-start">
      <p className="eyebrow">Start from scratch</p>
      <p className="field-hint" style={{ marginBottom: 8 }}>
        Remove the rows this build ships with. Anything you added, renamed or re-staffed is kept. These act
        immediately — the Save button above only saves the settings.
      </p>
      <div className="fresh-list">
        <div className="fresh-row">
          <Users size={15} className="fresh-icon" />
          <div className="fresh-copy">
            <strong>Default staff</strong>
            <small>
              {counts.teachers > 0
                ? `${counts.teachers} placeholder teacher${counts.teachers === 1 ? "" : "s"} from the shipped school`
                : "No shipped teachers left"}
              {teachers.classesDropped > 0
                ? ` · ${classesLine(teachers.classesDropped, teachers.versionClassesDropped)} would be removed`
                : ""}
            </small>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={counts.teachers === 0}
            onClick={() => {
              if (counts.teachers === 0) return;
              const warn = classesLine(teachers.classesDropped, teachers.versionClassesDropped);
              const message =
                `Remove ${counts.teachers} placeholder teacher${counts.teachers === 1 ? "" : "s"}? ` +
                (warn ? `${warn} will be removed with them. ` : "") +
                "Their courses stay in the catalog, with nobody assigned.";
              if (window.confirm(message)) onClear({ teachers: true, courses: false, conflicts: false });
            }}
          >
            <Eraser size={13} /> Clear {counts.teachers}
          </button>
        </div>

        <div className="fresh-row">
          <GraduationCap size={15} className="fresh-icon" />
          <div className="fresh-copy">
            <strong>Default courses</strong>
            <small>
              {counts.courses > 0
                ? `${counts.courses} catalog course${counts.courses === 1 ? "" : "s"} from the shipped school`
                : "No shipped courses left"}
              {courses.classesDropped > 0
                ? ` · ${classesLine(courses.classesDropped, courses.versionClassesDropped)} would be removed`
                : ""}
            </small>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={counts.courses === 0}
            onClick={() => {
              if (counts.courses === 0) return;
              const warn = classesLine(courses.classesDropped, courses.versionClassesDropped);
              const message =
                `Remove ${counts.courses} catalog course${counts.courses === 1 ? "" : "s"}? ` +
                (warn ? `${warn} will be removed with them. ` : "") +
                "Your own courses and their rules stay.";
              if (window.confirm(message)) onClear({ teachers: false, courses: true, conflicts: false });
            }}
          >
            <Eraser size={13} /> Clear {counts.courses}
          </button>
        </div>

        <div className="fresh-row">
          <AlertTriangle size={15} className="fresh-icon" />
          <div className="fresh-copy">
            <strong>Default course conflicts</strong>
            <small>
              {counts.conflicts > 0
                ? `${counts.conflicts} shipped conflict pair${counts.conflicts === 1 ? "" : "s"} in this planner`
                : "None in this planner"}
            </small>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={counts.conflicts === 0}
            onClick={() => {
              if (counts.conflicts === 0) return;
              const message =
                `Remove ${counts.conflicts} shipped conflict pair${counts.conflicts === 1 ? "" : "s"}? ` +
                "Conflicts you added yourself stay.";
              if (window.confirm(message)) onClear({ teachers: false, courses: false, conflicts: true });
            }}
          >
            <Eraser size={13} /> Clear {counts.conflicts}
          </button>
        </div>
      </div>
      {counts.teachers === 0 && counts.courses === 0 ? (
        <p className="field-hint" style={{ marginTop: 8 }}>
          This planner has no shipped rows left. Add your own on the Staff and Course catalog tabs.
        </p>
      ) : null}
    </div>
  );
}
