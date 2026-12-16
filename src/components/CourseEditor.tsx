import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import type { Issue } from "../lib/rules";
import type { Course, PlannerData } from "../lib/types";
import { formatTime, timeRange } from "../lib/time";
import {
  activePeriods,
  COLOR_KEYS,
  COLOR_LABELS,
  DEPARTMENTS,
  TERM_LABEL,
  TERMS,
} from "../lib/types";
import { MAX_SHARE_WITH, overrideIsPinned } from "../lib/conflicts";
import { Field, Modal, toneClass } from "./ui";

function newId(): string {
  return `c-${Math.random().toString(36).slice(2, 9)}`;
}

function blankCourse(data: PlannerData): Course {
  return {
    id: newId(),
    code: "",
    name: "",
    department: "Mathematics",
    color: "navy",
    periods: activePeriods(data).slice(0, 3).map((period) => period.id),
    staff: [],
    conflicts: [],
    allowedWith: [],
    grades: [data.settings.grades[0] ?? 9],
    sections: 1,
    pinnedPeriod: null,
    estimates: {},
    term: "Y",
    shareWith: [],
    notes: "",
  };
}

export function CourseEditor({
  open,
  data,
  course,
  onSave,
  onDelete,
  onClose,
}: {
  open: boolean;
  data: PlannerData;
  course: Course | null;
  onSave: (course: Course) => Issue[];
  onDelete: (courseId: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Course>(() => blankCourse(data));
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [result, setResult] = useState<Issue[] | null>(null);

  const sessionKey = `${open}:${course?.id ?? "new"}`;
  const lastSession = useRef("");

  useEffect(() => {
    if (!open || lastSession.current === sessionKey) return;
    lastSession.current = sessionKey;
    setDraft(course ? { ...course } : blankCourse(data));
    setError(null);
    setConfirmDelete(false);
    setResult(null);
  }, [open, sessionKey, course, data]);

  const toggle = (
    key: "periods" | "staff" | "grades" | "conflicts" | "allowedWith" | "shareWith",
    value: string | number,
  ) => {
    setDraft((current) => {
      /**
       * `allowedWith` is absent from courses saved before overrides existed, so
       * never assume the array is there.
       */
      const list = (current[key] ?? []) as (string | number)[];
      const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
      return { ...current, [key]: next } as Course;
    });
  };

  const submit = () => {
    if (!draft.name.trim()) {
      setError("Give the course a name.");
      return;
    }
    if (!draft.code.trim()) {
      setError("Give the course a short code, such as BIO.");
      return;
    }
    const duplicate = data.courses.some(
      (item) => item.id !== draft.id && item.code.toLowerCase() === draft.code.trim().toLowerCase(),
    );
    if (duplicate) {
      setError("That course code is already used by another course.");
      return;
    }
    setError(null);
    const issues = onSave({
      ...draft,
      code: draft.code.trim().toUpperCase(),
      name: draft.name.trim(),
    });
    setResult(issues);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow={course ? "Edit course" : "New course"}
      title={course ? course.name : "Add a course to the catalog"}
      footer={
        <>
          {course ? (
            <button
              type="button"
              className="btn btn-danger btn-sm spacer"
              onClick={() => (confirmDelete ? onDelete(course.id) : setConfirmDelete(true))}
            >
              <Trash2 size={13} /> {confirmDelete ? "Confirm delete" : "Delete course"}
            </button>
          ) : (
            <span className="spacer" />
          )}
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={submit}>
            Save course
          </button>
        </>
      }
    >
      <div className="editor-grid">
        <Field label="Course name" htmlFor="ce-name">
          <input
            id="ce-name"
            className="input"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            placeholder="Biology"
          />
        </Field>
        <Field label="Code" htmlFor="ce-code" hint="Short label used on the grid.">
          <input
            id="ce-code"
            className="input"
            value={draft.code}
            onChange={(event) => setDraft({ ...draft, code: event.target.value })}
            placeholder="BIO"
          />
        </Field>
        <Field label="Department" htmlFor="ce-dept">
          <select
            id="ce-dept"
            className="select"
            value={draft.department}
            onChange={(event) => setDraft({ ...draft, department: event.target.value })}
          >
            {DEPARTMENTS.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </Field>
        <Field label="Meetings per week" htmlFor="ce-sections" hint="Each meeting takes its own cell.">
          <input
            id="ce-sections"
            className="input"
            type="number"
            min={1}
            max={activePeriods(data).length}
            value={draft.sections}
            onChange={(event) =>
              setDraft({ ...draft, sections: Math.max(1, Number(event.target.value) || 1) })
            }
          />
        </Field>
        <Field
          label="Term"
          htmlFor="ce-term"
          hint="A fall and a spring course never meet at once: they can share one teacher's cell, or share a column under different teachers. Year courses meet all year and cannot share."
        >
          <select
            id="ce-term"
            className="select"
            value={draft.term}
            onChange={(event) => setDraft({ ...draft, term: event.target.value as Course["term"] })}
          >
            {TERMS.map((term) => (
              <option key={term} value={term}>
                {TERM_LABEL[term]} ({term})
              </option>
            ))}
          </select>
        </Field>
        <div className="full">
          <Field
            label="Fixed period"
            htmlFor="ce-pin"
            hint="Optional. The course can only be placed in this column; leave it on “No fixed period” for free placement."
          >
            <select
              id="ce-pin"
              className="select"
              value={draft.pinnedPeriod ?? ""}
              onChange={(event) => {
                const value = event.target.value || null;
                setDraft({
                  ...draft,
                  pinnedPeriod: value,
                  periods: value && !draft.periods.includes(value) ? [...draft.periods, value] : draft.periods,
                });
              }}
            >
              <option value="">No fixed period</option>
              {data.settings.periods
                .filter((period) => period.enabled)
                .map((period) => (
                  <option key={period.id} value={period.id}>
                    {period.label} ({timeRange(period.start, period.end)})
                  </option>
                ))}
            </select>
          </Field>
          {draft.pinnedPeriod && draft.sections > 1 ? (
            <div className="form-error" style={{ marginTop: 8 }}>
              A fixed period only works with one meeting. Set “Meetings per week” to 1, or the schedule will report a
              rule gap.
            </div>
          ) : null}
        </div>

        <div className="full">
          <Field label="Tone">
            <div className="chips">
              {COLOR_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`mini-chip ${toneClass(key)}`}
                  style={
                    draft.color === key
                      ? { outline: "2px solid var(--ink)", outlineOffset: 1 }
                      : undefined
                  }
                  onClick={() => setDraft({ ...draft, color: key })}
                  aria-pressed={draft.color === key}
                >
                  {COLOR_LABELS[key]}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <div className="full">
          <Field label="Notes" htmlFor="ce-notes">
            <input
              id="ce-notes"
              className="input"
              value={draft.notes}
              onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
              placeholder="Cohort notes, prerequisites…"
            />
          </Field>
        </div>
        <div className="full">
          <Field label="Periods this course may meet">
            <div className="check-grid">
              {data.settings.periods.map((period) => (
                <label key={period.id} className={`check${period.enabled ? "" : " is-blocked"}`}>
                  <input
                    type="checkbox"
                    disabled={!period.enabled}
                    checked={draft.periods.includes(period.id)}
                    onChange={() => toggle("periods", period.id)}
                  />
                  <span>
                    {period.label.replace("Period ", "P")}
                    {period.enabled ? " · " + formatTime(period.start) : " · off"}
                  </span>
                </label>
              ))}
            </div>
          </Field>
        </div>
        <div className="full">
          <Field label="Staff who can teach it">
            <div className="check-grid">
              {data.teachers.map((teacher) => (
                <label key={teacher.id} className="check">
                  <input
                    type="checkbox"
                    checked={draft.staff.includes(teacher.id)}
                    onChange={() => toggle("staff", teacher.id)}
                  />
                  <span>{teacher.name}</span>
                </label>
              ))}
              {data.teachers.length === 0 ? (
                <span className="empty-mini">No staff records yet.</span>
              ) : null}
            </div>
          </Field>
        </div>
        <div className="full">
          <Field
            label="Grades that may enrol"
            hint="Used by the grade coverage check for each period."
          >
            <div className="check-grid grades">
              {data.settings.grades.map((grade) => (
                <label key={grade} className="check">
                  <input
                    type="checkbox"
                    checked={draft.grades.includes(grade)}
                    onChange={() => toggle("grades", grade)}
                  />
                  <span>Grade {grade}</span>
                </label>
              ))}
            </div>
          </Field>
        </div>
        <div className="full">
          <Field
            label="Cannot share a column with"
            hint="Conflicts are symmetrical: ticking a course here also ticks this course on that course's record. Every row has an override switch — grey until the pair is a conflict. An override lets you put the pair in one column by hand, which is the right tool when the reason is something this program cannot know. The builder will not pair them on its own until you lock a class on each side; then the pairing is your decision and it is kept."
          >
            <div className="check-grid courses">
              {data.courses
                .filter((item) => item.id !== draft.id)
                .map((item) => {
                  const conflicting = draft.conflicts.includes(item.id);
                  const allowed = conflicting && (draft.allowedWith ?? []).includes(item.id);
                  /**
                   * An override without a lock on both courses is dropped on the
                   * next build and never written to storage, so say so in the row
                   * instead of letting it look permanent.
                   */
                  const pinned = allowed && overrideIsPinned(data.placements, draft.id, item.id);
                  return (
                    <label key={item.id} className={`check conflict-row${conflicting ? " is-conflict" : ""}`}>
                      <input
                        type="checkbox"
                        checked={conflicting}
                        onChange={() => toggle("conflicts", item.id)}
                      />
                      <span className="conflict-row-body">
                        {item.code} · {item.name}
                        {conflicting ? (
                          <span className={`conflict-row-note${allowed && !pinned ? " is-loose" : ""}`}>
                            {!allowed
                              ? "kept apart"
                              : pinned
                                ? "override on · may share a column"
                                : "override on · you place this by hand — lock both classes to let the builder pair them"}
                          </span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={conflicting && allowed}
                        disabled={!conflicting}
                        aria-label={
                          conflicting
                            ? `${allowed ? "Remove override" : "Override"}: ${item.code} may share a column with ${draft.code || "this course"}`
                            : `${item.code} is not a conflict yet; tick it to allow an override`
                        }
                        className={`override-switch${allowed ? " is-on" : ""}`}
                        title={
                          !conflicting
                            ? "Tick this course as a conflict first. Then this switch can let the pair share a column."
                            : allowed
                              ? "Override on: you may put this pair in one column by hand. The builder will not pair them for you until both classes are locked."
                              : "Allow this pair to share a column when you place them by hand."
                        }
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (conflicting) toggle("allowedWith", item.id);
                        }}
                      >
                        <span className="override-switch-knob" />
                      </button>
                    </label>
                  );
                })}
              {data.courses.length <= 1 ? (
                <span className="empty-mini">Add more courses to set conflict rules.</span>
              ) : null}
            </div>
          </Field>
        </div>
        <div className="full">
          <Field
            label="Must share a column with"
            hint={`Optional. Up to ${MAX_SHARE_WITH} courses. Meeting 1 goes in a column with partner meeting 1, meeting 2 with partner meeting 2, and so on. Two courses with the same number of meetings (2 or more) can then run opposite each other: every student takes one section of each, in different columns, so nobody is double-booked.`}
          >
            <div className="check-grid courses">
              {data.courses
                .filter((item) => item.id !== draft.id)
                .map((item) => {
                  const checked = draft.shareWith.includes(item.id);
                  const atLimit = !checked && draft.shareWith.length >= MAX_SHARE_WITH;
                  return (
                    <label key={item.id} className={`check${atLimit ? " is-blocked" : ""}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={atLimit}
                        onChange={() => toggle("shareWith", item.id)}
                      />
                      <span>
                        {item.code} · {item.name}
                      </span>
                    </label>
                  );
                })}
              {data.courses.length <= 1 ? (
                <span className="empty-mini">Add more courses to share a column.</span>
              ) : null}
            </div>
            <p className="field-hint" style={{ marginTop: 6 }}>
              {draft.shareWith.length} of {MAX_SHARE_WITH} selected. This link is one-way: the other course does not
              have to follow this one. With one meeting each, the two courses are alternatives in that slot — a
              student can take one or the other, not both.
            </p>
          </Field>
        </div>
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      {result && result.length > 0 ? (
        <div className="notice danger">
          <div>
            <strong>
              {result.length} existing placement{result.length === 1 ? " now breaks" : "s now break"} a rule.
            </strong>{" "}
            {result[0].title}. Open “Conflict review” on the grid to see every break.
          </div>
        </div>
      ) : null}
      {result && result.length === 0 ? (
        <div className="notice">Saved. The grid is still conflict-free.</div>
      ) : null}
    </Modal>
  );
}
