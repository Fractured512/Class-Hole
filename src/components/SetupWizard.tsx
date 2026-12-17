import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eraser,
  GraduationCap,
  Pencil,
  Plus,
  ShieldCheck,
  Users,
} from "lucide-react";
import { CONFIRMED_CONFLICT_PAIRS } from "../lib/default-exclusions";
import {
  createDefaultTeachers,
  createSchoolData,
  hasShippedCourseAssignments,
  hasShippedStaffIds,
  isShippedStaffRoster,
} from "../lib/demo";
import { conflictPairs } from "../lib/conflicts";
import { allowedPairEntries, missingDefaultPairs } from "../lib/allowed-pairs";
import type { Course, PlannerData, Teacher } from "../lib/types";
import { ConflictListCheck } from "./ConflictListCheck";
import { Modal } from "./ui";

type Step = 0 | 1 | 2;
type Mode = "accept" | "custom";

function teacherName(data: PlannerData, id: string): string {
  return data.teachers.find((teacher) => teacher.id === id)?.name ?? "Removed teacher";
}

/**
 * The guided first-run setup: staff, then courses, then conflicts.
 *
 * Each step offers the shipped answer first ("Accept the default…") or the
 * hands-on path. Nothing is written by clicking a card — edits made in the
 * hands-on views save immediately through the same planner actions used by the
 * rest of the app, and the final step applies the default conflict list only
 * when that option is still selected. "Set up conflicts myself" opens the real
 * conflict worksheet, including the allowed-pair editor.
 *
 * The wizard closes without forcing anything: a school can skip it and open it
 * again from the class list, Planner settings or the grid menu.
 */
export function SetupWizard({
  open,
  data,
  shippedTeacherCount,
  onClose,
  onFinish,
  onEditTeacher,
  onAddTeacher,
  onClearDefaultStaff,
  onApplyDefaultStaff,
  onEditCourse,
  onApplyDefaultCourseAssignments,
  onAddPairs,
  onClearAllConflicts,
  onAllowPair,
  onRevokeAllowedPair,
}: {
  open: boolean;
  data: PlannerData;
  shippedTeacherCount: number;
  onClose: () => void;
  onFinish: (message?: string) => void;
  onEditTeacher: (teacher: Teacher) => void;
  onAddTeacher: () => void;
  onClearDefaultStaff: () => void;
  onApplyDefaultStaff: () => void;
  onEditCourse: (course: Course) => void;
  onApplyDefaultCourseAssignments: () => void;
  onAddPairs: (pairs: [string, string][]) => number;
  onClearAllConflicts: () => void;
  onAllowPair: (courseIdA: string, courseIdB: string) => void;
  onRevokeAllowedPair: (courseIdA: string, courseIdB: string) => void;
}) {
  const [step, setStep] = useState<Step>(0);
  const [staffMode, setStaffMode] = useState<Mode>("accept");
  const [courseMode, setCourseMode] = useState<Mode>("accept");
  const [conflictMode, setConflictMode] = useState<Mode>("accept");
  const [query, setQuery] = useState("");
  const [showAllCourses, setShowAllCourses] = useState(false);

  const dataRef = useRef(data);
  dataRef.current = data;

  /*
   * Every fresh opening starts from the first step, with the cards preselected
   * to match what this planner already has. Opening the wizard on a school with
   * its own staff or staffing must never preselect "replace it with the shipped
   * defaults": replacing is something the user picks, not the starting state.
   */
  useEffect(() => {
    if (!open) return;
    const current = dataRef.current;
    const hasOwnConflicts = conflictPairs(current.courses).length > 0;
    const conflictsNeedDecision =
      missingDefaultPairs(current).length > 0 &&
      (Boolean(current.meta.conflictsCleared) || hasOwnConflicts);
    const rosterIsShipped = isShippedStaffRoster(current.teachers);
    const coursesEmpty = current.courses.every((course) => course.staff.length === 0);
    setStep(0);
    setStaffMode(rosterIsShipped ? "accept" : "custom");
    // The default course chart only makes sense with the shipped roster. When
    // the roster is in place (or the chart is already applied), preselect it;
    // a roster the school replaced sends people to the hands-on course step.
    // A planner whose courses were left with nobody assigned has nothing to
    // lose, so the chart is preselected there too — that is the repair path.
    setCourseMode(
      hasShippedCourseAssignments(current) || (rosterIsShipped && coursesEmpty) ? "accept" : "custom",
    );
    setConflictMode(conflictsNeedDecision ? "custom" : "accept");
    setQuery("");
    setShowAllCourses(false);
  }, [open]);

  const shippedTeachers = useMemo(() => createDefaultTeachers(), []);
  const shippedSchool = useMemo(() => createSchoolData(), []);
  const staffIsShipped = useMemo(() => isShippedStaffRoster(data.teachers), [data.teachers]);
  const rosterHasShippedIds = useMemo(() => hasShippedStaffIds(data.teachers), [data.teachers]);
  const coursesAreShipped = useMemo(() => hasShippedCourseAssignments(data), [data]);
  // Can the shipped course chart (keyed by the shipped teacher ids) be put on
  // this roster? Yes when the step-0 card accepts the shipped staff, or when
  // the roster still carries every shipped teacher id (renamed teachers keep
  // their id, so a renamed roster can still take the chart).
  const willUseShippedStaff = staffMode === "accept" || rosterHasShippedIds;
  const shippedRunning = useMemo(
    () => shippedSchool.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0),
    [shippedSchool.courses],
  );
  const shippedMeetings = useMemo(
    () => shippedRunning.reduce((sum, course) => sum + Math.max(0, Math.floor(course.sections)), 0),
    [shippedRunning],
  );
  const runningCourses = useMemo(
    () => data.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0),
    [data.courses],
  );
  const unassigned = useMemo(
    () => runningCourses.filter((course) => course.staff.length === 0),
    [runningCourses],
  );
  const conflictCount = useMemo(() => conflictPairs(data.courses).length, [data.courses]);
  const missing = useMemo(() => missingDefaultPairs(data), [data]);
  const allowedCount = useMemo(() => allowedPairEntries(data).length, [data]);

  const listedCourses = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.courses
      .filter((course) => showAllCourses || Math.max(0, Math.floor(course.sections)) > 0)
      .filter((course) => {
        if (!needle) return true;
        const staff = course.staff.map((id) => teacherName(data, id)).join(" ");
        return `${course.code} ${course.name} ${staff}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));
  }, [data, query, showAllCourses]);

  const stepTitle =
    step === 0
      ? "Choose your staff"
      : step === 1
        ? "Set up courses and teaching assignments"
        : "Set up the conflict rules";

  /**
   * Apply what the cards say and close. No modal confirm sits in front of this:
   * the cards themselves spell out any replacement (and are only preselected
   * when they match the planner), and a blocked or dismissed browser dialog
   * used to leave the wizard open so the finish looked lost.
   */
  const finish = () => {
    const replaceStaff = staffMode === "accept" && !staffIsShipped;
    // `staffMode === "accept"` means the shipped roster will be in place by the
    // time the chart is applied, even if the saved roster is somebody else's.
    const resetCourses =
      courseMode === "accept" &&
      (staffMode === "accept" || rosterHasShippedIds) &&
      !coursesAreShipped;
    const addPairs = conflictMode === "accept" ? missing.length : 0;
    const changes: string[] = [];
    if (replaceStaff) {
      onApplyDefaultStaff();
      if (data.teachers.length > 0) changes.push(`staff reset to the ${shippedTeachers.length} shipped teachers`);
    }
    if (resetCourses) {
      onApplyDefaultCourseAssignments();
      changes.push("course assignments reset to the shipped chart");
    }
    if (addPairs > 0) {
      onAddPairs(missing);
      changes.push(`${addPairs} default conflict pair${addPairs === 1 ? "" : "s"} applied`);
    }
    onFinish(changes.length > 0 ? `Setup finished: ${changes.join(", ")}.` : "Setup finished. Your planner is saved.");
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      eyebrow={`Setup wizard · Step ${step + 1} of 3`}
      title={stepTitle}
      footer={
        <>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onClose()}>
            Skip setup
          </button>
          <span className="spacer" />
          {step > 0 ? (
            <button type="button" className="btn btn-sm" onClick={() => setStep((step - 1) as Step)}>
              <ArrowLeft size={13} /> Back
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (step === 2) finish();
              else setStep((step + 1) as Step);
            }}
          >
            {step === 2 ? (
              <>
                <Check size={13} /> Finish setup
              </>
            ) : (
              <>
                {step === 0 ? "Courses and staff" : "Conflicts"} <ArrowRight size={13} />
              </>
            )}
          </button>
        </>
      }
    >
      <ol className="wizard-steps" aria-label="Setup steps">
        {[
          ["Staff", Users],
          ["Courses", GraduationCap],
          ["Conflicts", ShieldCheck],
        ].map(([label, Icon], index) => {
          const real = index as Step;
          return (
            <li
              key={label as string}
              className={`wizard-step${real === step ? " is-current" : ""}${real < step ? " is-done" : ""}`}
            >
              <button
                type="button"
                onClick={() => {
                  if (real < step) setStep(real);
                }}
                disabled={real > step}
                aria-current={real === step ? "step" : undefined}
              >
                <span className="wizard-step-num">
                  {real < step ? <Check size={12} /> : <Icon size={13} />}
                </span>
                <span>{label as string}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {step === 0 ? (
        <div className="stack">
          <p className="field-hint">
            The shipped school comes with placeholder staff so every course already has a teacher. Accept them as-is and
            rename people later on the Staff tab, or replace them with your own roster now.
          </p>
          <div className="choice-grid">
            <button
              type="button"
              className={`choice-card${staffMode === "accept" ? " is-selected" : ""}`}
              aria-pressed={staffMode === "accept"}
              onClick={() => {
                // The shipped course chart is keyed to the shipped staff, so
                // accepting the staff also lines up the default course step.
                // Step 1 still lets the school switch to hands-on assigning.
                setStaffMode("accept");
                setCourseMode("accept");
              }}
            >
              <span className="choice-radio" aria-hidden="true" />
              <span className="choice-body">
                <strong>Accept the default staff</strong>
                <small>
                  {shippedTeachers.length} placeholder teachers shipped with Class Hole.{" "}
                  {staffIsShipped
                    ? "Already in place on this planner."
                    : data.teachers.length === 0
                      ? "Your planner has no staff yet."
                      : `Your saved roster has ${data.teachers.length} teacher${data.teachers.length === 1 ? "" : "s"}; finishing replaces it with this shipped list.`}
                </small>
                {!staffIsShipped && data.teachers.length > 0 ? (
                  <span className="choice-warn">
                    Your saved teacher names, assignments and classes tied to them will be replaced. Custom courses stay.
                  </span>
                ) : null}
                <span className="wizard-chips">
                  {shippedTeachers.map((teacher) => (
                    <span className="wizard-chip" key={teacher.id}>
                      {teacher.name}
                    </span>
                  ))}
                </span>
              </span>
            </button>
            <button
              type="button"
              className={`choice-card${staffMode === "custom" ? " is-selected" : ""}`}
              aria-pressed={staffMode === "custom"}
              onClick={() => {
                // With a roster of the school's own, the shipped chart no longer
                // applies: start the course step on hands-on assigning so a
                // click-through cannot leave the courses without teachers.
                setStaffMode("custom");
                setCourseMode("custom");
              }}
            >
              <span className="choice-radio" aria-hidden="true" />
              <span className="choice-body">
                <strong>Set up my own staff</strong>
                <small>Edit names, departments and availability, add your teachers, or start from an empty roster.</small>
              </span>
            </button>
          </div>

          {staffMode === "custom" ? (
            <div className="wizard-panel">
              <div className="worksheet-actions">
                <span className="worksheet-count">
                  {data.teachers.length} teacher{data.teachers.length === 1 ? "" : "s"} on this planner
                  {shippedTeacherCount > 0
                    ? ` · ${shippedTeacherCount} shipped placeholder${shippedTeacherCount === 1 ? "" : "s"}`
                    : ""}
                </span>
                {shippedTeacherCount > 0 ? (
                  <button type="button" className="btn btn-sm btn-danger" onClick={onClearDefaultStaff}>
                    <Eraser size={13} /> Remove shipped teachers
                  </button>
                ) : null}
                <button type="button" className="btn btn-sm" onClick={onAddTeacher}>
                  <Plus size={13} /> Add teacher
                </button>
              </div>
              {data.teachers.length === 0 ? (
                <div className="notice">
                  <Users size={15} />
                  <span>No teachers yet. Add your staff here, then continue to assign courses.</span>
                </div>
              ) : (
                <ul className="wizard-roster">
                  {data.teachers.map((teacher) => (
                    <li key={teacher.id}>
                      <span className="wizard-roster-name">
                        <strong>{teacher.name}</strong>
                        <small>
                          {teacher.department} · up to {teacher.maxLoad} periods
                          {teacher.unavailable.length > 0
                            ? ` · unavailable ${teacher.unavailable.length} period${teacher.unavailable.length === 1 ? "" : "s"}`
                            : ""}
                        </small>
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onEditTeacher(teacher)}
                        aria-label={`Edit ${teacher.name}`}
                      >
                        <Pencil size={12} /> Edit
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="stack">
          <p className="field-hint">
            The default catalog already pairs every running course with its teacher from the school&apos;s chart. Accept
            those assignments, or review and change who can teach each course.
          </p>
          <div className="choice-grid">
            <button
              type="button"
              className={`choice-card${courseMode === "accept" ? " is-selected" : ""}`}
              aria-pressed={courseMode === "accept"}
              onClick={() => setCourseMode("accept")}
            >
              <span className="choice-radio" aria-hidden="true" />
              <span className="choice-body">
                <strong>Accept the default course assignments</strong>
                <small>
                  Shipped chart: {shippedRunning.length} running course{shippedRunning.length === 1 ? "" : "s"} ·{" "}
                  {shippedMeetings} weekly meeting{shippedMeetings === 1 ? "" : "s"} · {shippedSchool.courses.length}{" "}
                  catalog courses.{" "}
                  {rosterHasShippedIds && coursesAreShipped
                    ? "Already in place on this planner."
                    : "Finishing puts these staff assignments and meeting counts on the catalog courses."}
                </small>
                {!willUseShippedStaff ? (
                  <span className="choice-warn">
                    The shipped chart uses the shipped teachers. Go back and accept the default staff, or assign
                    courses to your own staff below.
                  </span>
                ) : !coursesAreShipped ? (
                  <span className="choice-warn">
                    Your saved course staffing differs; finishing replaces it with the shipped chart. Courses you
                    added yourself stay.
                  </span>
                ) : null}
              </span>
            </button>
            <button
              type="button"
              className={`choice-card${courseMode === "custom" ? " is-selected" : ""}`}
              aria-pressed={courseMode === "custom"}
              onClick={() => setCourseMode("custom")}
            >
              <span className="choice-radio" aria-hidden="true" />
              <span className="choice-body">
                <strong>Assign courses to staff</strong>
                <small>Open each course to choose its teachers, meetings, term and allowed periods.</small>
              </span>
            </button>
          </div>

          {courseMode === "custom" ? (
            <div className="wizard-panel">
              <div className="wizard-course-tools">
                <input
                  className="input input-sm"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by course or teacher…"
                  aria-label="Search courses"
                />
                <label className="check wizard-show-all">
                  <input
                    type="checkbox"
                    checked={showAllCourses}
                    onChange={(event) => setShowAllCourses(event.target.checked)}
                  />
                  <span>Show all {data.courses.length} catalog courses</span>
                </label>
              </div>
              {unassigned.length > 0 ? (
                <div className="notice warn">
                  <Users size={15} />
                  <span>
                    <strong>
                      {unassigned.length} running course{unassigned.length === 1 ? " has" : "s have"} no teacher
                      assigned.
                    </strong>{" "}
                    {unassigned
                      .slice(0, 6)
                      .map((course) => course.code || course.name)
                      .join(", ")}
                    {unassigned.length > 6 ? "…" : ""}. Open a course to assign someone before building.
                  </span>
                </div>
              ) : null}
              <ul className="wizard-course-list">
                {listedCourses.map((course) => {
                  const sections = Math.max(0, Math.floor(course.sections));
                  return (
                    <li key={course.id} className={sections === 0 ? "is-idle" : undefined}>
                      <span className="wizard-course-main">
                        <span className="wizard-course-code">{course.code || "—"}</span>
                        <span className="wizard-course-text">
                          <strong>{course.name}</strong>
                          <small>
                            {sections === 0
                              ? "Not running (0 meetings)"
                              : `${sections} meeting${sections === 1 ? "" : "s"} per week`}
                          </small>
                        </span>
                      </span>
                      <span className="wizard-staff-list">
                        {course.staff.length > 0 ? (
                          course.staff.map((id) => (
                            <span className="wizard-chip" key={id}>
                              {teacherName(data, id)}
                            </span>
                          ))
                        ) : sections > 0 ? (
                          <span className="is-bad">No teacher assigned</span>
                        ) : (
                          <span className="empty-mini">Not scheduled</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onEditCourse(course)}
                        aria-label={`Assign ${course.name}`}
                      >
                        <Pencil size={12} /> Assign / edit
                      </button>
                    </li>
                  );
                })}
              </ul>
              {listedCourses.length === 0 ? (
                <p className="field-hint">No courses match that search.</p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 2 ? (
        <div className="stack">
          <p className="field-hint">
            The school&apos;s conflict list says which courses may not share a column. A conflict is enforced at student
            level: it stops two courses sharing a column only when that would leave a student no way to take both.
          </p>
          <div className="choice-grid">
            <button
              type="button"
              className={`choice-card${conflictMode === "accept" ? " is-selected" : ""}`}
              aria-pressed={conflictMode === "accept"}
              onClick={() => setConflictMode("accept")}
            >
              <span className="choice-radio" aria-hidden="true" />
              <span className="choice-body">
                <strong>Accept the default conflict list</strong>
                <small>
                  {CONFIRMED_CONFLICT_PAIRS.length} conflict pairs from the school&apos;s list.{" "}
                  {missing.length === 0
                    ? "All of them are already applied."
                    : `${missing.length} still to apply when you finish.`}
                </small>
                <span className="choice-note">
                  {allowedCount} allowed pair{allowedCount === 1 ? "" : "s"} in place. Allowing a pair is kept when the
                  list is applied.
                </span>
              </span>
            </button>
            <button
              type="button"
              className={`choice-card${conflictMode === "custom" ? " is-selected" : ""}`}
              aria-pressed={conflictMode === "custom"}
              onClick={() => setConflictMode("custom")}
            >
              <span className="choice-radio" aria-hidden="true" />
              <span className="choice-body">
                <strong>Set up conflicts myself</strong>
                <small>
                  Choose which pairs are applied, allow pairs to share a column, and clear the list if you want to start
                  from none.
                </small>
              </span>
            </button>
          </div>

          {conflictMode === "custom" ? (
            <div className="wizard-panel">
              <div className="worksheet-actions">
                <span className="worksheet-count">
                  {conflictCount} conflict pair{conflictCount === 1 ? "" : "s"} on this planner
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={conflictCount === 0}
                  onClick={onClearAllConflicts}
                >
                  <Eraser size={13} /> Clear all conflicts
                </button>
              </div>
              <ConflictListCheck
                data={data}
                onAddPairs={onAddPairs}
                onAllowPair={onAllowPair}
                onRevokeAllowedPair={onRevokeAllowedPair}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
