/**
 * Course conflicts, and the one function that guarantees they stay sane.
 *
 * A conflict means "these two courses must not run in the same column", because
 * the same students or the same teacher/resource would be needed twice. It is
 * the rule the whole timetable rests on, so the stored data has to be exactly
 * right: no pair may exist on only one side, no course may conflict with
 * itself, and no id may point at a course that is no longer there.
 *
 * The rule engine and the generator both tolerate imperfect data by checking
 * both directions, but that tolerance is a safety net, not the contract. If the
 * editor shows a conflict that the solver ignores — or the reverse — the user
 * is looking at a timetable they cannot trust. So every path that creates or
 * changes courses (load, import, save, delete, catalog) runs through
 * `sanitizeCourses` and the stored form is always canonical.
 */
import type { Course } from "./types";

/** Most courses one course may be tied to in a single column. */
export const MAX_SHARE_WITH = 10;

/**
 * Courses tied together by "must share a column", as connected groups.
 *
 * The link is directional in the editor (this course follows that one), but for
 * scheduling the effect is mutual: if A must line up with B, both have to land
 * in one column. Courses with no sections are left out — they never meet, so
 * they cannot share a column with anything.
 */
export interface ShareCluster {
  /** Stable id for the group, used for symmetry breaking and issue keys. */
  key: string;
  courses: Course[];
}

export function shareClusters(courses: Course[]): ShareCluster[] {
  const active = courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0);
  const known = new Map(active.map((course) => [course.id, course]));
  const parent = new Map<string, string>(active.map((course) => [course.id, course.id]));

  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    // Path compression keeps repeated lookups cheap on long chains.
    let walk = id;
    while (walk !== root) {
      const next = parent.get(walk) ?? root;
      parent.set(walk, root);
      walk = next;
    }
    return root;
  };
  const union = (a: string, b: string): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  for (const course of active) {
    for (const otherId of course.shareWith ?? []) {
      if (otherId === course.id || !known.has(otherId)) continue;
      union(course.id, otherId);
    }
  }

  const groups = new Map<string, Course[]>();
  for (const course of active) {
    const root = find(course.id);
    const list = groups.get(root) ?? [];
    list.push(course);
    groups.set(root, list);
  }

  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => {
      const ordered = [...group].sort((a, b) => a.id.localeCompare(b.id));
      return {
        key: ordered.map((course) => course.id).join("+"),
        courses: ordered,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Return courses whose conflicts are deduplicated, non-reflexive, free of ids
 * that no longer exist, and mirrored on both sides.
 *
 * Order is not meaningful, so the result is sorted: that makes two planners with
 * the same rules compare equal, which is what "no errors" looks like in tests.
 */
export function sanitizeCourses(courses: Course[]): Course[] {
  const known = new Set(courses.map((course) => course.id));
  /** Undirected adjacency, built from whatever was stored in either direction. */
  const links = new Map<string, Set<string>>();
  for (const course of courses) links.set(course.id, new Set());

  for (const course of courses) {
    const own = links.get(course.id);
    if (!own) continue;
    for (const otherId of course.conflicts) {
      if (otherId === course.id) continue;
      if (!known.has(otherId)) continue;
      own.add(otherId);
      links.get(otherId)?.add(course.id);
    }
  }

  /**
   * Allowed exceptions, before mirroring. Only a real conflict can be allowed:
   * an "allow" for a pair that no longer conflicts is meaningless and would
   * otherwise linger after the conflict was deleted.
   */
  const allowed = new Map<string, Set<string>>();
  for (const course of courses) {
    for (const otherId of course.allowedWith ?? []) {
      if (otherId === course.id || !known.has(otherId)) continue;
      if (!links.get(course.id)?.has(otherId)) continue;
      const own = allowed.get(course.id) ?? new Set<string>();
      own.add(otherId);
      allowed.set(course.id, own);
      const other = allowed.get(otherId) ?? new Set<string>();
      other.add(course.id);
      allowed.set(otherId, other);
    }
  }

  return courses.map((course) => {
    const next = [...(links.get(course.id) ?? [])].sort();
    const current = course.conflicts;
    /**
     * `shareWith` is directional on purpose: "this course must line up with
     * that one" does not require the other course to line up with anything, and
     * mirroring it would silently rewrite the school's intent.
     */
    const share = [...new Set(course.shareWith ?? [])]
      .filter((id) => id !== course.id && known.has(id))
      .sort()
      .slice(0, MAX_SHARE_WITH);
    const shareUnchanged =
      (course.shareWith ?? []).length === share.length &&
      share.every((id, index) => course.shareWith[index] === id);
    const allow = [...(allowed.get(course.id) ?? [])].sort();
    const allowUnchanged =
      (course.allowedWith ?? []).length === allow.length &&
      allow.every((id, index) => course.allowedWith?.[index] === id);
    const conflictsUnchanged =
      current.length === next.length && next.every((id, index) => current[index] === id);
    if (conflictsUnchanged && shareUnchanged && allowUnchanged) return course;
    return { ...course, conflicts: next, shareWith: share, allowedWith: allow };
  });
}

/** True when either side of the pair declares the conflict. */
export function coursesConflict(a: Course, b: Course): boolean {
  return a.conflicts.includes(b.id) || b.conflicts.includes(a.id);
}

/**
 * An override: the pair is a real conflict, but the school has decided these two
 * may share a column (two sections running opposite each other, for example).
 * The conflict stays on the books so the exception is visible and reversible.
 */
export function pairAllowed(a: Course, b: Course): boolean {
  return (a.allowedWith ?? []).includes(b.id) || (b.allowedWith ?? []).includes(a.id);
}

/** True when the pair may be placed in one column, whether or not it conflicts. */
export function pairMayShareColumn(a: Course, b: Course): boolean {
  return !coursesConflict(a, b) || pairAllowed(a, b);
}

/**
 * True when an override is backed by locks: both courses have a class pinned to
 * the grid. An override is otherwise a one-iteration experiment — it is dropped
 * before the next build and never written to storage.
 */
export function overrideIsPinned(
  placements: { courseId: string; locked?: boolean }[],
  courseIdA: string,
  courseIdB: string,
): boolean {
  const locked = (courseId: string) =>
    placements.some((placement) => placement.courseId === courseId && placement.locked);
  return locked(courseIdA) && locked(courseIdB);
}

/** Strip every override that is not backed by a lock on both courses. */
export function dropLooseOverrides<
  T extends { courses: Course[]; placements: { courseId: string; locked?: boolean }[] },
>(data: T): T {
  const courses = data.courses.map((course) => ({
    ...course,
    allowedWith: (course.allowedWith ?? []).filter((other) => overrideIsPinned(data.placements, course.id, other)),
  }));
  return { ...data, courses };
}

/**
 * True when the *search* may put these two in one column.
 *
 * An override is a permission granted by a person, not extra capacity for the
 * solver. There are reasons a school wants two courses side by side that this
 * program cannot know — rooms, specific students, a teacher's judgement — so a
 * generator that spends the exception wherever it helps would quietly turn
 * "these may share" into "these always share", and produce timetables nobody
 * asked for. The search therefore treats an excepted pair as conflicting until
 * a person pins it by locking a class on each side. Manual placement and the
 * audit still honour the override, because a person is doing the choosing.
 */
export function searchMayShareColumn(
  a: Course,
  b: Course,
  placements: { courseId: string; locked?: boolean }[],
): boolean {
  if (!coursesConflict(a, b)) return true;
  return pairAllowed(a, b) && overrideIsPinned(placements, a.id, b.id);
}

/** Every allowed pair once, lower id first, for reports and tests. */
export function allowedPairs(courses: Course[]): [string, string][] {
  return conflictPairs(courses).filter(([first, second]) => {
    const a = courses.find((course) => course.id === first);
    const b = courses.find((course) => course.id === second);
    return Boolean(a && b && pairAllowed(a, b));
  });
}

/** Every conflict pair once, with the lower id first, for reporting and tests. */
export function conflictPairs(courses: Course[]): [string, string][] {
  const pairs = new Set<string>();
  for (const course of courses) {
    for (const otherId of course.conflicts) {
      if (otherId === course.id) continue;
      const [first, second] = course.id < otherId ? [course.id, otherId] : [otherId, course.id];
      pairs.add(`${first}|${second}`);
    }
  }
  return [...pairs].sort().map((key) => {
    const [first, second] = key.split("|");
    return [first, second];
  });
}

/**
 * Data defects that would make a schedule quietly wrong rather than obviously
 * broken. These are reported to the user, not auto-corrected: a duplicate code
 * means two different courses share an identity, and only a person can decide
 * which one keeps it.
 */
export interface ConflictDefect {
  key: string;
  title: string;
  detail: string;
  courseIds: string[];
}

export function conflictDefects(courses: Course[]): ConflictDefect[] {
  const defects: ConflictDefect[] = [];
  const known = new Set(courses.map((course) => course.id));

  for (const course of courses) {
    if (course.conflicts.includes(course.id)) {
      defects.push({
        key: `self:${course.id}`,
        title: `${course.code || course.name} is set to conflict with itself`,
        detail: "A course always occupies its own column, so this rule is meaningless and is ignored. Untick it.",
        courseIds: [course.id],
      });
    }
    if ((course.shareWith ?? []).includes(course.id)) {
      defects.push({
        key: `share-self:${course.id}`,
        title: `${course.code || course.name} is set to share a column with itself`,
        detail: "That always holds, so it does nothing. Untick it.",
        courseIds: [course.id],
      });
    }
    const danglingShare = (course.shareWith ?? []).filter((id) => !known.has(id));
    if (danglingShare.length > 0) {
      defects.push({
        key: `share-dangling:${course.id}`,
        title: `${course.code || course.name} must share a column with ${danglingShare.length} deleted course${danglingShare.length === 1 ? "" : "s"}`,
        detail: "Those links were removed with the deleted course. Re-pick the course if the pairing still applies.",
        courseIds: [course.id],
      });
    }
    const dangling = course.conflicts.filter((id) => !known.has(id));
    if (dangling.length > 0) {
      defects.push({
        key: `dangling:${course.id}`,
        title: `${course.code || course.name} points at ${dangling.length} deleted course${dangling.length === 1 ? "" : "s"}`,
        detail: "Those conflict links were removed with the deleted course. Nothing to do unless this keeps reappearing.",
        courseIds: [course.id],
      });
    }
  }

  const byCode = new Map<string, Course[]>();
  for (const course of courses) {
    const code = course.code.trim().toUpperCase();
    if (!code) continue;
    const list = byCode.get(code) ?? [];
    list.push(course);
    byCode.set(code, list);
  }
  for (const [code, list] of byCode) {
    if (list.length < 2) continue;
    defects.push({
      key: `dup-code:${code}`,
      title: `Course code ${code} is used by ${list.length} courses`,
      detail:
        "Codes identify courses in exports and in the shipped exclusion list, so duplicates make those links ambiguous. Give each course a distinct code.",
      courseIds: list.map((course) => course.id),
    });
  }

  const blank = courses.filter((course) => !course.code.trim());
  if (blank.length > 0) {
    defects.push({
      key: "blank-code",
      title: `${blank.length} course${blank.length === 1 ? " has" : "s have"} no code`,
      detail: "A code is needed to match a course against exports and the shipped exclusion list.",
      courseIds: blank.map((course) => course.id),
    });
  }

  return defects;
}
