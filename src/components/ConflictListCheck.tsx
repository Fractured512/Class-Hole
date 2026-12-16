import { useMemo, useState } from "react";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import {
  CONFIRMED_CONFLICT_PAIRS,
  CONFLICT_GROUPS,
  STATED_CONFLICTS,
  SUPPORT_COURSES,
  groupDemand,
  unknownGroupCodes,
} from "../lib/default-exclusions";
import { conflictPairs, coursesConflict } from "../lib/conflicts";
import { allowedPairEntries, missingDefaultPairs } from "../lib/allowed-pairs";
import type { PlannerData } from "../lib/types";

/**
 * The school's conflict groups, read as what they say: each is a list of courses
 * that may not share a column.
 *
 * Every pair inside a group conflicts, in both directions, unless the school has
 * allowed that pair to sit together — except Groups 8, 10 and 11, where only the
 * first course conflicts with the courses after it.
 *
 * A conflict is enforced at student level (see `student-rule.ts`): there must be
 * a way for a student to take every set of mutually conflicting courses in
 * different columns. Columns are therefore counted in courses, not meetings: a
 * course meeting twice is one conflicting course, and its second section may sit
 * opposite another course. The exceptions and the support-course rule are shown
 * with the reason the school gave, so a correction is visible as a correction.
 *
 * Allowed pairs are editable here: the list below shows the shipped corrections
 * that are still in place plus the school's own allowances, and the editor can
 * add a conflicting pair to it or remove an allowance so the pair conflicts
 * again. The change is saved in the planner, not just shown.
 */
export function ConflictListCheck({
  data,
  onAddPairs,
  onAllowPair,
  onRevokeAllowedPair,
}: {
  data: PlannerData;
  onAddPairs: (pairs: [string, string][]) => number;
  onAllowPair: (courseIdA: string, courseIdB: string) => void;
  onRevokeAllowedPair: (courseIdA: string, courseIdB: string) => void;
}) {
  const available = data.settings.periods.filter((period) => period.enabled).length;

  const rows = useMemo(() => groupDemand(data.courses, available), [data.courses, available]);
  const typos = useMemo(() => unknownGroupCodes(data.courses.map((course) => course.code)), [data.courses]);

  const existing = useMemo(() => {
    const set = new Set<string>();
    const byId = new Map(data.courses.map((course) => [course.id, course.code.trim().toUpperCase()]));
    for (const [a, b] of conflictPairs(data.courses)) {
      const first = byId.get(a);
      const second = byId.get(b);
      if (first && second) set.add([first, second].sort().join("|"));
    }
    return set;
  }, [data.courses]);

  const missing = useMemo(() => missingDefaultPairs(data), [data]);
  const allowed = useMemo(() => allowedPairEntries(data), [data]);
  const courseOptions = useMemo(
    () => [...data.courses].sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name)),
    [data.courses],
  );

  const [allowA, setAllowA] = useState("");
  const [allowB, setAllowB] = useState("");
  const first = data.courses.find((course) => course.id === allowA);
  const second = data.courses.find((course) => course.id === allowB);
  const pairConflict = Boolean(first && second && first.id !== second.id && coursesConflict(first, second));
  const allowHint = !first || !second
    ? "Pick two courses that conflict on this planner to allow them to share a column."
    : first.id === second.id
      ? "Pick two different courses."
      : pairConflict
        ? `${first.code} and ${second.code} conflict. Allowing removes that conflict from both courses.`
        : `${first.code} and ${second.code} do not conflict on this planner, so there is nothing to allow.`;

  const over = rows.filter((row) => row.exceeds);

  return (
    <div className="stack">
      <div className="notice">
        <Info size={15} />
        <span>
          <strong>Each group means “the following courses may not share a column.”</strong> Every pair on a group is
          a conflict, both ways round, unless it is listed under <em>Allowed to share</em> below. Groups 8, 10 and 11
          are narrower: only the first course (HS ELD L, HS Leadership, HS ELD H) may not share a column with the
          courses after it.
          <br />
          <strong>How a conflict is enforced:</strong> it stops two courses sharing a column only when that would
          leave a student no way to take both. For every set of mutually conflicting courses, a student needs a
          different column for each — so a course that meets twice may put its second section opposite another
          course, and columns are counted in courses, not meetings.
        </span>
      </div>

      {typos.length > 0 ? (
        <div className="notice danger">
          <AlertTriangle size={15} />
          <span>
            These codes are in a group but not in the catalog, so they match nothing:{" "}
            <strong>{typos.join(", ")}</strong>. Fix the spelling, or add the missing course.
          </span>
        </div>
      ) : null}

      <div className="ruled-out allowed-editor">
        <p className="eyebrow">
          Allowed to share a column — {allowed.length} correction{allowed.length === 1 ? "" : "s"} in place
        </p>
        {allowed.length > 0 ? (
          <ul className="allowed-list">
            {allowed.map((entry) => (
              <li key={entry.key} className="allowed-row">
                <span className="allowed-copy">
                  <strong>
                    {entry.pair[0]} + {entry.pair[1]}
                  </strong>{" "}
                  <span className="allowed-names">
                    {entry.names[0]} / {entry.names[1]}
                  </span>{" "}
                  — {entry.note}
                </span>
                {onRevokeAllowedPair ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger allowed-remove"
                    onClick={() => onRevokeAllowedPair(entry.courseIds[0], entry.courseIds[1])}
                    title={`Remove the allowance: ${entry.pair[0]} and ${entry.pair[1]} will conflict again.`}
                  >
                    <X size={12} /> Remove allowance
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="field-hint">No allowed pairs on this planner yet. Every pair inside a group conflicts.</p>
        )}
        <p className="field-hint">
          Every other pair inside a group conflicts. Removing an allowance puts the conflict back; adding one removes
          it. Applying the school&apos;s list later keeps the allowances you make here.
        </p>
        {onAllowPair ? (
          <div className="allowed-add">
            <p className="eyebrow">Allow another pair to share a column</p>
            <div className="allowed-form">
              <label className="field">
                <span>First course</span>
                <select
                  id="cp-allow-a"
                  className="select"
                  value={allowA}
                  onChange={(event) => setAllowA(event.target.value)}
                >
                  <option value="">Choose a course…</option>
                  {courseOptions.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.code} · {course.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Second course</span>
                <select
                  id="cp-allow-b"
                  className="select"
                  value={allowB}
                  onChange={(event) => setAllowB(event.target.value)}
                >
                  <option value="">Choose a course…</option>
                  {courseOptions.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.code} · {course.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-sm btn-primary allowed-add-btn"
                disabled={!pairConflict}
                onClick={() => {
                  if (!pairConflict || !first || !second) return;
                  onAllowPair(first.id, second.id);
                  setAllowA("");
                  setAllowB("");
                }}
              >
                <Check size={13} /> Allow to share a column
              </button>
            </div>
            <p className="field-hint">{allowHint}</p>
          </div>
        ) : null}
      </div>

      {STATED_CONFLICTS.length > 0 ? (
        <div className="ruled-out">
          <p className="eyebrow">Stated conflicts — pairs that belong to no group together</p>
          <ul>
            {STATED_CONFLICTS.map(({ pair, note }) => (
              <li key={pair.join("|")}>
                <strong>
                  {pair[0]} + {pair[1]}
                </strong>{" "}
                — {note}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="ruled-out">
        <p className="eyebrow">Support courses — taken alongside their subject, so they conflict</p>
        <ul>
          {SUPPORT_COURSES.map(({ code, subjects, note }) => (
            <li key={code}>
              <strong>
                {code} + {subjects.join(" / ")}
              </strong>{" "}
              — {note}
            </li>
          ))}
        </ul>
        <p className="field-hint">
          A “Support” suffix marks an additional course for students who also take the subject named before it, so
          the student must attend both and they may not share a column.
        </p>
      </div>

      {over.length > 0 ? (
        <div className="notice danger">
          <AlertTriangle size={15} />
          <span>
            <strong>
              Under the student-level rule, {over.length === 1 ? "one group needs" : `${over.length} groups need`} more
              columns than the {available} you have enabled.
            </strong>{" "}
            {over
              .map((row) => `${row.label} needs ${row.columns} (${row.blockedBy.join(", ")})`)
              .join("; ")}
            . An allowed pair removes both courses from one another's column count; enabling more periods raises the
            limit. Counted in courses, not meetings.
          </span>
        </div>
      ) : null}

      <table className="conflict-check">
        <thead>
          <tr>
            <th>Group</th>
            <th>Running</th>
            <th>Separate columns needed</th>
            <th>Fits {available}?</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const group = CONFLICT_GROUPS.find((item) => item.label === row.label)!;
            return (
              <tr key={row.label} className={row.exceeds ? "is-over" : undefined}>
                <td>
                  <strong>{row.label}</strong>
                  <div className="pool-note">
                    {group.codes.length} courses listed · {row.rule === "first" ? "first course only" : "all pairs"}
                  </div>
                </td>
                <td className="is-number">
                  {row.running.length}
                  {row.running.length < group.codes.length ? (
                    <span className="pool-note"> of {group.codes.length}</span>
                  ) : null}
                </td>
                <td className="is-number" title={row.blockedBy.join(", ")}>
                  {row.columns}
                </td>
                <td>
                  {row.exceeds ? (
                    <span className="is-bad">
                      <AlertTriangle size={12} /> No
                    </span>
                  ) : (
                    <span className="is-good">
                      <Check size={12} /> Yes
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="field-hint">
        {existing.size > 0
          ? `${existing.size} conflict pair${existing.size === 1 ? "" : "s"} are on this planner now.`
          : "No conflicts are on this planner yet."}{" "}
        {missing.length === 0
          ? "The whole list is applied."
          : `${missing.length} of the list's ${CONFIRMED_CONFLICT_PAIRS.length} pairs are not applied.`}
      </p>

      {missing.length > 0 ? (
        <div className="worksheet-actions">
          <span className="worksheet-count">
            {over.length > 0
              ? "Applying this will flag the week as too tight until pairs are allowed or periods are added."
              : "Nothing is added until you click."}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onAddPairs(missing)}
          >
            <Check size={13} /> Apply the {missing.length} missing pair{missing.length === 1 ? "" : "s"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
