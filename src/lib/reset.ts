import { addConflictPairsData, missingDefaultPairs } from "./allowed-pairs";
import { sanitizeCourses } from "./conflicts";
import { CATALOG_VERSION, createCatalogCourses, shippedCourseCodes, shippedCourseIds } from "./catalog";
import { DEFAULT_EXCLUSION_PAIRS } from "./default-exclusions";
import {
  applyDefaultCourseAssignmentsData,
  createDefaultTeachers,
  isShippedStaffRoster,
  shippedTeacherIds,
} from "./demo";
import { pruneDangling } from "./startup";
import type { Course, PlannerData } from "./types";

/**
 * Human-only "start from scratch" actions.
 *
 * This module is deliberately *not* part of the rule engine. Nothing under
 * `src/lib` may import it: the solver must never be able to clear a teacher, a
 * course or a conflict to make an impossible rule set fit. Those deletes belong
 * to a person pressing a button, and `tests/reset-guard.test.ts` fails the build
 * if a scheduling module ever gains this import.
 *
 * Removing what the app supplies, for a school that wants an empty planner.
 *
 * The rule behind all three clears is the same: touch only rows this build
 * shipped. Anything a person added, renamed or re-staffed survives. That is what
 * makes "start from scratch" safe to offer next to real work — it cannot damage
 * a course somebody typed in.
 *
 * These functions are pure. They return a new planner plus what changed, so the
 * confirmation dialog can tell the user how many classes will disappear before
 * they commit to it.
 */

export interface Cleared {
  data: PlannerData;
  /** Default rows removed (teachers or courses). */
  removed: number;
  /** Classes removed from the live grid. */
  classesDropped: number;
  /** Classes removed from saved versions. */
  versionClassesDropped: number;
  /** Conflict pairs removed, for the conflict clear. */
  pairs: number;
}

export interface DefaultCounts {
  teachers: number;
  courses: number;
  conflicts: number;
}

/** How much of the shipped school is still in this planner. */
export function defaultCounts(data: PlannerData): DefaultCounts {
  const teacherIds = shippedTeacherIds();
  const courseIds = shippedCourseIds();
  return {
    teachers: data.teachers.filter((teacher) => teacherIds.has(teacher.id)).length,
    courses: data.courses.filter((course) => courseIds.has(course.id)).length,
    conflicts: countDefaultConflicts(data),
  };
}

/**
 * The shipped exclusion list, mapped onto the courses that are actually here.
 *
 * The list is stored by course code; conflicts are stored by course id, so the
 * pair has to be translated before it can be matched or removed. A pair whose
 * courses are not in this planner is skipped rather than invented.
 */
function defaultConflictPairs(data: PlannerData): [string, string][] {
  const byCode = new Map<string, string>();
  for (const course of data.courses) byCode.set(course.code.trim().toUpperCase(), course.id);
  const pairs: [string, string][] = [];
  for (const [codeA, codeB] of DEFAULT_EXCLUSION_PAIRS) {
    const a = byCode.get(codeA.trim().toUpperCase());
    const b = byCode.get(codeB.trim().toUpperCase());
    if (!a || !b || a === b) continue;
    pairs.push([a, b]);
  }
  return pairs;
}

function countDefaultConflicts(data: PlannerData): number {
  const courseById = new Map(data.courses.map((course) => [course.id, course]));
  return defaultConflictPairs(data).filter(([a, b]) => {
    const course = courseById.get(a);
    return Boolean(course?.conflicts.includes(b));
  }).length;
}

/** Drop classes that no longer have a course, teacher or period, and count them. */
function prune(data: PlannerData): Pick<Cleared, "data" | "classesDropped" | "versionClassesDropped"> {
  const pruned = pruneDangling(data);
  const versionClassesDropped = data.snapshots.reduce(
    (sum, snapshot, index) => sum + (snapshot.placements.length - pruned.data.snapshots[index].placements.length),
    0,
  );
  return {
    data: pruned.data,
    classesDropped: data.placements.length - pruned.data.placements.length,
    versionClassesDropped,
  };
}

/**
 * Remove the placeholder staff the shipped school opens with.
 *
 * Their ids are also stripped from every course's eligibility list, so a course
 * does not keep pointing at a teacher who is no longer there. The course stays;
 * it now has nobody assigned, which the catalog shows plainly.
 */
export function clearDefaultTeachers(data: PlannerData): Cleared {
  const ids = shippedTeacherIds();
  const teachers = data.teachers.filter((teacher) => !ids.has(teacher.id));
  const removed = data.teachers.length - teachers.length;
  if (removed === 0) {
    return { data, removed: 0, classesDropped: 0, versionClassesDropped: 0, pairs: 0 };
  }
  const remaining = new Set(teachers.map((teacher) => teacher.id));
  const courses = data.courses.map((course) => ({
    ...course,
    staff: course.staff.filter((id) => remaining.has(id) || !ids.has(id)),
  }));
  return { ...prune({ ...data, teachers, courses }), removed, pairs: 0 };
}

/**
 * Remove the rows the shipped catalog created.
 *
 * Course ids are what identify a default, because that is the only thing the
 * catalog controls. A school that imported its own copy of a course under a
 * different id keeps it.
 */
export function clearDefaultCourses(data: PlannerData): Cleared {
  const ids = shippedCourseIds();
  const courses = data.courses.filter((course) => !ids.has(course.id));
  const removed = data.courses.length - courses.length;
  if (removed === 0) {
    return { data, removed: 0, classesDropped: 0, versionClassesDropped: 0, pairs: 0 };
  }
  const kept = new Set(courses.map((course) => course.id));
  const tidied = courses.map((course) => ({
    ...course,
    // Links to a course that is gone cannot be met, so they go with it.
    shareWith: (course.shareWith ?? []).filter((id) => kept.has(id)),
  }));
  const cleaned = sanitizeCourses(tidied);
  const meta = {
    ...data.meta,
    catalogVersion: CATALOG_VERSION,
    // Nothing shipped is left, so stop treating this as a short catalog.
    defaultsCleared: cleaned.length === 0,
  };
  return { ...prune({ ...data, courses: cleaned, meta }), removed, pairs: 0 };
}

/**
 * Remove the conflict pairs the app ships as its starting matrix.
 *
 * Conflicts a school added itself are left alone, and an override that existed
 * only for a removed pair disappears with it — there is no conflict left for it
 * to permit.
 */
export function clearDefaultConflicts(data: PlannerData): Cleared {
  const pairs = defaultConflictPairs(data);
  const present = pairs.filter(([a, b]) =>
    data.courses.some((course) => course.id === a && course.conflicts.includes(b)),
  );
  if (present.length === 0) {
    return { data, removed: 0, classesDropped: 0, versionClassesDropped: 0, pairs: 0 };
  }
  const drop = new Map<string, Set<string>>();
  for (const [a, b] of present) {
    const forA = drop.get(a) ?? new Set<string>();
    forA.add(b);
    drop.set(a, forA);
    const forB = drop.get(b) ?? new Set<string>();
    forB.add(a);
    drop.set(b, forB);
  }
  const courses = data.courses.map((course) => {
    const gone = drop.get(course.id);
    if (!gone) return course;
    return {
      ...course,
      conflicts: course.conflicts.filter((id) => !gone.has(id)),
      allowedWith: (course.allowedWith ?? []).filter((id) => !gone.has(id)),
    };
  });
  return {
    data: { ...data, courses: sanitizeCourses(courses) },
    removed: 0,
    classesDropped: 0,
    versionClassesDropped: 0,
    pairs: present.length,
  };
}

/** Everything at once, for the "truly fresh start" box. */
export function clearDefaults(
  data: PlannerData,
  picks: { teachers: boolean; courses: boolean; conflicts: boolean },
): Cleared {
  let next = data;
  let removed = 0;
  let pairs = 0;
  let classesDropped = 0;
  let versionClassesDropped = 0;
  // Teachers first: clearing courses already drops every class, and this order
  // keeps the "N classes will be removed" figure honest.
  if (picks.teachers) {
    const result = clearDefaultTeachers(next);
    next = result.data;
    removed += result.removed;
    classesDropped += result.classesDropped;
    versionClassesDropped += result.versionClassesDropped;
  }
  if (picks.conflicts) {
    const result = clearDefaultConflicts(next);
    next = result.data;
    pairs += result.pairs;
  }
  if (picks.courses) {
    const result = clearDefaultCourses(next);
    next = result.data;
    removed += result.removed;
    classesDropped += result.classesDropped;
    versionClassesDropped += result.versionClassesDropped;
  }
  return { data: next, removed, pairs, classesDropped, versionClassesDropped };
}


/* ------------------------------------------------------------------ */
/* Reset to the shipped defaults (the opposite of the clears above)     */
/* ------------------------------------------------------------------ */

export interface ResetResult {
  data: PlannerData;
  /** True when the saved roster was not already the shipped placeholder roster. */
  staffReset: boolean;
  /** Catalog rows that were already on the planner and were put back to shipped content. */
  coursesRestored: number;
  /** Catalog courses that were missing and came back. */
  coursesAdded: number;
  /** Courses the school added, kept as they are apart from their staff links. */
  customKept: number;
  /** Conflict pairs from the school's shipped list now on the planner (181 when the full catalog is present). */
  pairs: number;
  /** Classes removed from the grid because their teacher or meeting no longer exists. */
  classesDropped: number;
  /** Classes removed from saved versions for the same reason. */
  versionClassesDropped: number;
}

/**
 * Put the planner back to how the app ships it: the fourteen placeholder
 * teachers, every catalog course with its shipped content and the school's
 * staff chart, and exactly the school's 181 default conflict pairs (allowances
 * included in the count are cleared too). Courses the school added stay, with
 * any teacher who is no longer on the roster removed from them. Classes that
 * no longer match a course's staff or meeting count leave the grid with the
 * count reported, the same way the clears report theirs.
 *
 * Human-only, like the clears above: the scheduler never calls this.
 */
export function resetToShippedData(data: PlannerData): ResetResult {
  const periodIds = data.settings.periods.filter((period) => period.enabled).map((period) => period.id);
  // The shipped compact chart runs Careers in spring rather than the catalog's
  // general term, so the reset uses the same row the first-run school uses.
  const shippedRows = createCatalogCourses(periodIds).map((row) =>
    row.code.trim().toUpperCase() === "CCS100" ? { ...row, term: "S" as const } : row,
  );
  const catalogCodes = shippedCourseCodes();

  // Match existing rows to catalog rows by code. A matched row keeps its id so
  // classes, share links and conflicts still point at the same course.
  const existingByCode = new Map<string, Course>();
  for (const course of data.courses) {
    const code = course.code.trim().toUpperCase();
    if (catalogCodes.has(code) && !existingByCode.has(code)) existingByCode.set(code, course);
  }
  const matchedIds = new Set<string>();
  let coursesRestored = 0;
  let coursesAdded = 0;
  const restoredRows: Course[] = shippedRows.map((row) => {
    const existing = existingByCode.get(row.code.trim().toUpperCase());
    if (existing) {
      matchedIds.add(existing.id);
      coursesRestored += 1;
      return { ...row, id: existing.id, conflicts: [], allowedWith: [] };
    }
    coursesAdded += 1;
    return { ...row, conflicts: [], allowedWith: [] };
  });
  const customCourses: Course[] = data.courses
    .filter((course) => !matchedIds.has(course.id) && !catalogCodes.has(course.code.trim().toUpperCase()))
    .map((course) => ({ ...course, conflicts: [], allowedWith: [] }));

  // Rows are back to shipped content but carry no conflicts yet, so the
  // allowance list has nothing left to permit.
  const base: PlannerData = {
    ...data,
    teachers: createDefaultTeachers(),
    courses: [...restoredRows, ...customCourses],
    meta: {
      ...data.meta,
      catalogVersion: CATALOG_VERSION,
      defaultsCleared: false,
      conflictsCleared: false,
      allowedPairs: [],
    },
  };
  // Shipped chart (staff and meetings) on the catalog rows; custom courses keep
  // their meetings with off-roster staff removed; classes that no longer fit go.
  const charted = applyDefaultCourseAssignmentsData(base);
  const pairsOn = addConflictPairsData(charted, missingDefaultPairs(charted));
  const next = pairsOn.data;

  return {
    data: next,
    staffReset: !isShippedStaffRoster(data.teachers),
    coursesRestored,
    coursesAdded,
    customKept: customCourses.length,
    pairs: pairsOn.added,
    classesDropped: data.placements.length - next.placements.length,
    versionClassesDropped: data.snapshots.reduce(
      (sum, snapshot, index) => sum + (snapshot.placements.length - next.snapshots[index].placements.length),
      0,
    ),
  };
}
