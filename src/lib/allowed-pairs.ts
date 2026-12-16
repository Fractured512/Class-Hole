/**
 * Allowed pairs: the school's "these two may share a column" decisions.
 *
 * They are the opposite side of a conflict. A conflict normally lives as an
 * edge in `course.conflicts` (mirrored on both courses). Allowing a pair removes
 * that edge, so every rule and solver path agrees there is no rule left between
 * them. The shipped corrections (`ALLOWED_PAIRS` in `default-exclusions.ts`) are
 * simply pairs never added by the default list; exceptions a person adds in the
 * app are recorded by course code in `meta.allowedPairs`, so applying the
 * school's list again will not put the conflict back.
 *
 * This module is pure and UI-free: the worksheet and the setup wizard both use
 * it through the planner actions, and tests can prove what an edit does.
 */
import { ALLOWED_PAIRS, CONFIRMED_CONFLICT_PAIRS, pairIsAllowed } from "./default-exclusions";
import { conflictPairs, coursesConflict, sanitizeCourses } from "./conflicts";
import type { Course, PlannerData } from "./types";

function norm(code: string): string {
  return code.trim().toUpperCase();
}

function ordered(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

/** Stable key for a pair of catalog codes. */
export function codePairKey(a: string, b: string): string {
  const [first, second] = ordered(norm(a), norm(b));
  return `${first}|${second}`;
}

/** True when this pair is currently allowed by a saved in-app exception. */
export function isPlannerAllowedPair(data: PlannerData, codeA: string, codeB: string): boolean {
  const key = codePairKey(codeA, codeB);
  return (data.meta.allowedPairs ?? []).some(([a, b]) => codePairKey(a, b) === key);
}

/**
 * Pairs from the school's list that are neither on the planner as conflicts nor
 * already allowed. Applying these completes the list without undoing an
 * exception the school just made.
 */
export function missingDefaultPairs(data: PlannerData): [string, string][] {
  const byId = new Map<string, string>();
  for (const course of data.courses) {
    const code = norm(course.code);
    if (code) byId.set(course.id, code);
  }
  const existing = new Set<string>();
  for (const [a, b] of conflictPairs(data.courses)) {
    const codeA = byId.get(a);
    const codeB = byId.get(b);
    if (codeA && codeB) existing.add(codePairKey(codeA, codeB));
  }
  const allowed = new Set((data.meta.allowedPairs ?? []).map(([a, b]) => codePairKey(a, b)));
  return CONFIRMED_CONFLICT_PAIRS.filter(([a, b]) => {
    const key = codePairKey(a, b);
    return !existing.has(key) && !allowed.has(key);
  });
}

/**
 * Add explicit conflict pairs by catalog code, mirrored on both courses.
 * Add-only, and it skips any pair the school has allowed in the in-app editor
 * so reapplying the shipped list cannot undo an allowance.
 */
export function addConflictPairsData(
  data: PlannerData,
  pairs: [string, string][],
): { data: PlannerData; added: number } {
  const courses = data.courses.map((course) => ({
    ...course,
    conflicts: [...course.conflicts],
  }));
  const byCode = new Map(courses.map((course) => [norm(course.code), course]));
  const allowedKeys = new Set((data.meta.allowedPairs ?? []).map(([a, b]) => codePairKey(a, b)));
  let added = 0;
  for (const [firstCode, secondCode] of pairs) {
    const first = byCode.get(norm(firstCode));
    const second = byCode.get(norm(secondCode));
    if (!first || !second || first.id === second.id) continue;
    if (allowedKeys.has(codePairKey(firstCode, secondCode))) continue;
    if (!first.conflicts.includes(second.id)) {
      first.conflicts.push(second.id);
      added += 1;
    }
    if (!second.conflicts.includes(first.id)) {
      second.conflicts.push(first.id);
      added += 1;
    }
  }
  if (added === 0) return { data, added: 0 };
  return {
    data: {
      ...data,
      courses: sanitizeCourses(courses),
      meta: { ...data.meta, updatedAt: new Date().toISOString() },
    },
    added: added / 2,
  };
}

export interface AllowedPairEntry {
  key: string;
  /** Catalog codes, alphabetically ordered. */
  pair: [string, string];
  /** Matching course ids (aligned with `pair`). */
  courseIds: [string, string];
  /** Matching course names (aligned with `pair`). */
  names: [string, string];
  note: string;
  source: "shipped" | "planner";
}

/**
 * Every allowed pair on this planner, shipped corrections first and then the
 * school's own exceptions. A shipped correction only appears while it is
 * actually allowed: if someone removed the allowance, the pair conflicts and
 * drops out of this list.
 */
export function allowedPairEntries(data: PlannerData): AllowedPairEntry[] {
  const byCode = new Map<string, Course>();
  for (const course of data.courses) {
    const code = norm(course.code);
    if (code && !byCode.has(code)) byCode.set(code, course);
  }
  const entries: AllowedPairEntry[] = [];
  const seen = new Set<string>();

  const push = (
    codeA: string,
    codeB: string,
    note: string,
    source: AllowedPairEntry["source"],
  ) => {
    const key = codePairKey(codeA, codeB);
    if (seen.has(key)) return;
    const [first, second] = ordered(norm(codeA), norm(codeB));
    const firstCourse = byCode.get(first);
    const secondCourse = byCode.get(second);
    if (!firstCourse || !secondCourse || firstCourse.id === secondCourse.id) return;
    seen.add(key);
    entries.push({
      key,
      pair: [first, second],
      courseIds: [firstCourse.id, secondCourse.id],
      names: [firstCourse.name, secondCourse.name],
      note,
      source,
    });
  };

  for (const shipped of ALLOWED_PAIRS) {
    const codeA = norm(shipped.pair[0]);
    const codeB = norm(shipped.pair[1]);
    const a = byCode.get(codeA);
    const b = byCode.get(codeB);
    if (!a || !b) continue;
    // If these currently conflict, the allowance has been removed on purpose.
    if (coursesConflict(a, b)) continue;
    push(codeA, codeB, shipped.note, "shipped");
  }

  for (const [a, b] of data.meta.allowedPairs ?? []) {
    push(
      a,
      b,
      "Allowed on this planner — the conflict between them is removed.",
      "planner",
    );
  }

  return entries;
}

/**
 * Allow two conflicting courses to share a column, permanently.
 *
 * Their conflict edge is removed from both courses (so every rule and the
 * solver agree they no longer conflict), and the decision is recorded by code
 * unless it is one of the school's shipped corrections. Any temporary override
 * between them is dropped because there is no conflict left to override.
 */
export function addAllowedPairData(data: PlannerData, courseIdA: string, courseIdB: string): PlannerData {
  const a = data.courses.find((course) => course.id === courseIdA);
  const b = data.courses.find((course) => course.id === courseIdB);
  if (!a || !b || a.id === b.id) return data;

  const courses = sanitizeCourses(
    data.courses.map((course) => {
      if (course.id !== courseIdA && course.id !== courseIdB) return course;
      const other = course.id === courseIdA ? courseIdB : courseIdA;
      return {
        ...course,
        conflicts: course.conflicts.filter((id) => id !== other),
        allowedWith: (course.allowedWith ?? []).filter((id) => id !== other),
      };
    }),
  );

  const codeA = norm(a.code);
  const codeB = norm(b.code);
  let allowedPairs = data.meta.allowedPairs ?? [];
  if (codeA && codeB && !pairIsAllowed(codeA, codeB)) {
    const key = codePairKey(codeA, codeB);
    const pair = ordered(codeA, codeB);
    allowedPairs = [...allowedPairs.filter(([x, y]) => codePairKey(x, y) !== key), pair].sort(
      (x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]),
    );
  }

  return {
    ...data,
    courses,
    meta: { ...data.meta, allowedPairs, updatedAt: new Date().toISOString() },
  };
}

/**
 * Take an allowance back: the pair conflicts again.
 *
 * The conflict edge is restored on both courses (unless it is still there) and
 * the in-app exception record is removed. A shipped correction removed this way
 * simply conflicts again; applying the school's default list later will not
 * re-allow it unless the pair is restored through this editor.
 */
export function removeAllowedPairData(data: PlannerData, courseIdA: string, courseIdB: string): PlannerData {
  const a = data.courses.find((course) => course.id === courseIdA);
  const b = data.courses.find((course) => course.id === courseIdB);
  if (!a || !b || a.id === b.id) return data;

  const courses = sanitizeCourses(
    data.courses.map((course) => {
      if (course.id !== courseIdA && course.id !== courseIdB) return course;
      const other = course.id === courseIdA ? courseIdB : courseIdA;
      return {
        ...course,
        conflicts: [...new Set([...course.conflicts, other])],
      };
    }),
  );

  const key = codePairKey(a.code, b.code);
  const allowedPairs = (data.meta.allowedPairs ?? []).filter(([x, y]) => codePairKey(x, y) !== key);

  return {
    ...data,
    courses,
    meta: { ...data.meta, allowedPairs, updatedAt: new Date().toISOString() },
  };
}
