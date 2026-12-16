import { searchMayShareColumn, shareClusters } from "./conflicts";
import {
  buildStudentRuleModel,
  createCliqueStamp,
  studentRuleHolds,
  type CliqueStamp,
  type StudentRuleModel,
} from "./student-rule";
import type { Course, Placement, PlannerData } from "./types";
import {
  activePeriods,
  oppositeTerms,
  prepColumnBounds,
  teachingLimit,
  teachingPeriods,
} from "./types";
import {
  checkPlacement,
  courseIndex,
  coverageCount,
  dedupeIssues,
  gradeCoverageGaps,
  periodLabel,
  sortedIds,
  structuralIssues,
  teacherLoads,
  type Issue,
} from "./rules";

/**
 * How the search is shaped, because that is the whole product.
 *
 * A small school with a lot of conflict rules has very few valid timetables —
 * sometimes one. So the solver must not "give up and suggest something close":
 * it has to search the narrow space properly and say plainly when no timetable
 * exists.
 *
 * The key decision is what to branch on. A section can be taught by any of its
 * eligible teachers, so branching over (teacher, period) pairs multiplies the
 * branching factor by the size of the staff list while changing almost nothing:
 * any column that has one free teacher almost always has another. Teacher choice
 * is a *matching* problem, not a search problem. So:
 *
 *   - the search tree assigns each section a **column**;
 *   - whether the column's classes can be staffed is answered exactly by a
 *     bipartite matching (classes ↔ teachers with remaining load).
 *
 * That reduces the tree to course-vs-column, which is the constraint set the
 * school actually wrote: conflicts, allowed periods, sections per course.
 * Matching is re-run on each placement, so a column is never left in a state
 * that only looks feasible.
 */

export interface UnplacedReport {
  courseId: string;
  section: number;
  reasons: string[];
  blockerCourseIds: string[];
}

export interface SolveResult {
  placements: Placement[];
  unplaced: UnplacedReport[];
  structural: Issue[];
  /** Grade setup warnings: columns no class open to a grade can cover. */
  coverageIssues: Issue[];
  coverage: number;
  coverageTotal: number;
  totalSections: number;
  complete: boolean;
  /**
   * False when a PREP rule could not be satisfied: either the hard column range
   * or a teacher's minimum free periods.
   */
  prepRuleMet: boolean;
  prepColumnsOff: string[];
  /** Teachers left with fewer free periods than the school requires. */
  prepShortTeachers: string[];
  /**
   * True when the search explored every remaining possibility without finding a
   * timetable. Unlike a timeout this is a real answer: the rules cannot all be
   * met, and something has to give.
   */
  exhausted: boolean;
  /** Search nodes visited, for the run report. */
  nodes: number;
  /** Sections that had only one legal column before the search began. */
  tightSections: number;
  /** Classes the user locked, which this run had to keep exactly where they are. */
  lockedCount: number;
  attempts: number;
  seed: number;
  elapsedMs: number;
}

interface SectionRef {
  course: Course;
  section: number;
  /** True when the user locked this meeting on the grid. */
  locked?: boolean;
  /** Legal columns, in settings order so symmetry breaking is stable. */
  periods: string[];
  staff: string[];
}

interface AttemptResult {
  placements: Placement[];
  /** Column per section index; null when unplaced. */
  columns: (string | null)[];
  placed: number;
  complete: boolean;
  exhausted: boolean;
  nodes: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Columns whose PREP count falls outside the configured range. */
export function prepSpread(data: PlannerData, placements: Placement[]): number {
  const { min, max } = prepColumnBounds(data);
  const floor = data.settings.prepHardColumnCheck ? min : 0;
  return activePeriods(data).filter((period) => {
    const onPrep = data.teachers.filter(
      (teacher) => !placements.some((placement) => placement.teacherId === teacher.id && placement.periodId === period.id),
    ).length;
    return onPrep < floor || onPrep > max;
  }).length;
}

export function conflictGraph(data: PlannerData): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const course of data.courses) graph.set(course.id, new Set());
  const valid = new Set(data.courses.map((course) => course.id));
  /**
   * An override is a person's permission, not the search's spare capacity. A
   * pair is only free here once both courses are locked together, which is the
   * human decision to keep that exact arrangement. Until then it stays an edge,
   * so neither the generator nor the layout count will volunteer the pairing.
   */
  const allowed = new Set(
    data.courses
      .filter((course) => (course.allowedWith ?? []).length > 0)
      .flatMap((course) => (course.allowedWith ?? []).map((other) => `${course.id}|${other}`))
      .filter((key) => {
        const [first, second] = key.split("|");
        return searchMayShareColumn(
          data.courses.find((course) => course.id === first)!,
          data.courses.find((course) => course.id === second)!,
          data.placements,
        );
      }),
  );
  for (const course of data.courses) {
    for (const other of course.conflicts) {
      if (!valid.has(other) || other === course.id) continue;
      if (allowed.has(`${course.id}|${other}`)) continue;
      graph.get(course.id)?.add(other);
      graph.get(other)?.add(course.id);
    }
  }
  return graph;
}

/**
 * Everything the student-level conflict rule needs, built once per run.
 *
 * The rule's conflict graph is the search's graph (`conflictGraph`, so a pinned
 * override is already gone) minus opposite-term pairs — a fall and a spring
 * course never meet, so they never compete for a student's column. Only
 * courses with meetings take part: a course that does not run cannot clash with
 * anything.
 */
export interface StudentRuleContext {
  model: StudentRuleModel;
  /** Course id → mask of every column the course may use. */
  allowedMask: Map<string, number>;
  /** Active period id → its one-bit column mask, in settings order. */
  columnBit: Map<string, number>;
}

function studentRuleContext(data: PlannerData, graph: Map<string, Set<string>>): StudentRuleContext {
  const active = activePeriods(data);
  const columnBit = new Map(active.map((period, index) => [period.id, 1 << index]));
  const termOf = new Map(data.courses.map((course) => [course.id, course.term]));
  const running = data.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0);
  const allowedMask = new Map<string, number>();
  for (const course of running) {
    let mask = 0;
    for (const periodId of course.pinnedPeriod ? [course.pinnedPeriod] : course.periods) {
      mask |= columnBit.get(periodId) ?? 0;
    }
    allowedMask.set(course.id, mask);
  }
  const model = buildStudentRuleModel(
    running.map((course) => course.id),
    (a, b) => {
      if (!graph.get(a)?.has(b)) return false;
      const termA = termOf.get(a) ?? "Y";
      const termB = termOf.get(b) ?? "Y";
      return !oppositeTerms(termA, termB);
    },
  );
  return { model, allowedMask, columnBit };
}

/**
 * Live state of the student-level rule during a search.
 *
 * Each course carries a mask: the columns it already occupies, plus — while a
 * section of it is still unplaced — every column it is allowed to use. Placing
 * a section shrinks the mask; unplacing grows it back. Only the cliques that
 * contain a course of the unit just placed can change, so `allows` tests just
 * those.
 */
interface StudentTracker {
  masks: Int32Array;
  seedLocked(periodId: string, refIndexes: number[]): void;
  /** Could this unit go in this column and still leave every clique a matching? */
  allows(unitIndex: number, periodId: string): boolean;
  place(unitIndex: number, periodId: string): void;
  unplace(unitIndex: number, periodId: string): void;
  /** Exact check: every clique has a matching. */
  holds(): boolean;
}

function createStudentTracker(
  rule: StudentRuleContext,
  units: UnitRef[],
  sections: SectionRef[],
): StudentTracker {
  const { model, allowedMask, columnBit } = rule;
  const size = model.courseIds.length;
  const allowed = new Int32Array(size);
  const placed = new Int32Array(size);
  const pending = new Int32Array(size);
  const masks = new Int32Array(size);
  for (let node = 0; node < size; node += 1) {
    allowed[node] = allowedMask.get(model.courseIds[node]) ?? 0;
    masks[node] = allowed[node];
  }
  const nodeOf = (courseId: string): number => model.index.get(courseId) ?? -1;
  const unitNodes: number[][] = units.map((unit) =>
    unit.courses.map((course) => nodeOf(course.id)).filter((node) => node >= 0),
  );
  for (const nodes of unitNodes) {
    for (const node of nodes) pending[node] += 1;
  }
  const maskOf = (node: number): number => placed[node] | (pending[node] > 0 ? allowed[node] : 0);
  const stamp: CliqueStamp = createCliqueStamp(model);

  return {
    masks,
    seedLocked(periodId, refIndexes) {
      const bit = columnBit.get(periodId) ?? 0;
      if (!bit) return;
      for (const refIndex of refIndexes) {
        const node = nodeOf(sections[refIndex].course.id);
        if (node < 0) continue;
        placed[node] |= bit;
        masks[node] = maskOf(node);
      }
    },
    allows(unitIndex, periodId) {
      const bit = columnBit.get(periodId) ?? 0;
      if (!bit) return false;
      const nodes = unitNodes[unitIndex];
      if (nodes.length === 0) return true;
      const saved: number[] = [];
      for (const node of nodes) {
        saved.push(masks[node]);
        masks[node] = placed[node] | bit | (pending[node] > 1 ? allowed[node] : 0);
      }
      const ok = studentRuleHolds(model, masks, nodes, stamp);
      for (let i = 0; i < nodes.length; i += 1) masks[nodes[i]] = saved[i];
      return ok;
    },
    place(unitIndex, periodId) {
      const bit = columnBit.get(periodId) ?? 0;
      if (!bit) return;
      for (const node of unitNodes[unitIndex]) {
        placed[node] |= bit;
        pending[node] -= 1;
        masks[node] = maskOf(node);
      }
    },
    unplace(unitIndex, periodId) {
      const bit = columnBit.get(periodId) ?? 0;
      if (!bit) return;
      for (const node of unitNodes[unitIndex]) {
        placed[node] &= ~bit;
        pending[node] += 1;
        masks[node] = maskOf(node);
      }
    },
    holds() {
      return studentRuleHolds(model, masks);
    },
  };
}

function buildSections(data: PlannerData, graph: Map<string, Set<string>>): SectionRef[] {
  const sections: SectionRef[] = [];
  const locked = new Set(
    data.placements
      .filter((placement) => placement.locked)
      .map((placement) => `${placement.courseId}#${placement.section}`),
  );
  const enabled = new Map(activePeriods(data).map((period, index) => [period.id, index]));
  const staffIds = new Set(data.teachers.map((teacher) => teacher.id));
  for (const course of data.courses) {
    const count = Math.max(0, Math.floor(course.sections));
    const periods = (course.pinnedPeriod ? [course.pinnedPeriod] : course.periods)
      .filter((id) => enabled.has(id))
      .sort((a, b) => (enabled.get(a) ?? 0) - (enabled.get(b) ?? 0));
    const staff = course.staff.filter((id) => staffIds.has(id));
    for (let section = 1; section <= count; section += 1) {
      sections.push({
        course,
        section,
        periods,
        staff,
        locked: locked.has(`${course.id}#${section}`),
      });
    }
  }
  // Courses with more conflicts first, tight domains first.
  return sections.sort((a, b) => {
    const conflictDelta = (graph.get(b.course.id)?.size ?? 0) - (graph.get(a.course.id)?.size ?? 0);
    if (conflictDelta !== 0) return conflictDelta;
    return a.periods.length - b.periods.length;
  });
}

/**
 * Staffing for one column, including the two ways a cell can hold two classes.
 *
 * A teacher's cell normally holds one class. Two exceptions let it hold two:
 *
 *   - a fall course and a spring course never meet in the same term, so one
 *     teacher can teach both;
 *   - two such courses that are also marked as conflicting are allowed to share
 *     a cell for exactly that reason — the conflict rule is overridden because
 *     the classes do not run simultaneously. By the school's ruling they may
 *     also sit in the same column under two different teachers.
 *
 * Everything reduces to a bipartite matching of cells to distinct teachers,
 * which is polynomial and therefore cheap enough to run on every placement. The
 * pairing step only merges a fall and a spring class into one cell when the
 * column does not have enough teachers for separate cells.
 *
 * Course conflicts are **not** decided here. The school's rule is student-level
 * (see `student-rule.ts`): conflicting courses may share a column when a student
 * can still take each of them in a different column, so only the student-rule
 * tracker can judge a column. Staffing only asks whether distinct teachers can
 * cover the classes.
 */
function matchColumn(
  data: PlannerData,
  periodId: string,
  sectionIndexes: number[],
  refs: SectionRef[],
  loadOutside: (teacherId: string) => number,
  limits: Map<string, number>,
  pinned: Map<number, string> = new Map(),
): Map<number, string> | null {
  const teachers = new Map(data.teachers.map((teacher) => [teacher.id, teacher]));

  /** Teachers who can take this section here and still have room this week. */
  const eligible = (index: number): string[] => {
    const ref = refs[index];
    const options: string[] = [];
    for (const teacherId of ref.staff) {
      const teacher = teachers.get(teacherId);
      if (!teacher) continue;
      if (teacher.unavailable.includes(periodId)) continue;
      if (!teachingPeriods(data, teacherId).includes(periodId)) continue;
      if ((limits.get(teacherId) ?? 0) - loadOutside(teacherId) <= 0) continue;
      options.push(teacherId);
    }
    return options;
  };

  /**
   * A locked class keeps its teacher, so that teacher is not available to
   * anything else in the column. Validate the pinned assignment the same way a
   * searched one would be: eligible staff, free then, and room left in the week.
   */
  const termByTeacher = new Map<string, string[]>();
  for (const [index, teacherId] of pinned) {
    const ref = refs[index];
    const teacher = teachers.get(teacherId);
    if (!teacher) return null;
    if (!ref.staff.includes(teacherId)) return null;
    if (teacher.unavailable.includes(periodId)) return null;
    if (!teachingPeriods(data, teacherId).includes(periodId)) return null;
    if ((limits.get(teacherId) ?? 0) - loadOutside(teacherId) <= 0) return null;
    const terms = termByTeacher.get(teacherId) ?? [];
    if (terms.some((term) => !oppositeTerms(term as never, ref.course.term))) return null;
    terms.push(ref.course.term);
    termByTeacher.set(teacherId, terms);
  }

  /** Match units (one cell each) to distinct teachers. */
  const matchUnits = (units: number[][]): Map<number, string> | null => {
    const taken = new Set(pinned.values());
    const candidates = units.map((unit) => {
      let options: string[] | null = null;
      for (const index of unit) {
        const forSection = new Set(eligible(index));
        options =
          options === null ? [...forSection] : options.filter((id) => forSection.has(id));
      }
      return (options ?? []).filter((id) => !taken.has(id));
    });
    if (candidates.some((options) => options.length === 0)) return null;

    const held = new Map<string, number>();
    const tryAssign = (unitIndex: number, seen: Set<string>): boolean => {
      for (const teacherId of candidates[unitIndex]) {
        if (seen.has(teacherId)) continue;
        seen.add(teacherId);
        const occupant = held.get(teacherId);
        if (occupant === undefined || tryAssign(occupant, seen)) {
          held.set(teacherId, unitIndex);
          return true;
        }
      }
      return false;
    };
    for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
      if (!tryAssign(unitIndex, new Set())) return null;
    }
    const result = new Map<number, string>();
    for (const [teacherId, unitIndex] of held) {
      for (const index of units[unitIndex]) result.set(index, teacherId);
    }
    return result;
  };

  const freeSections = sectionIndexes.filter((index) => !pinned.has(index));

  /**
   * Each free section starts as its own cell. The fall/spring pairing step
   * below merges a fall and a spring class into one cell only when the column
   * does not have enough teachers for separate cells.
   */
  const cells: number[][] = freeSections.map((index) => [index]);

  const merge = (matched: Map<number, string> | null): Map<number, string> | null => {
    if (!matched) return null;
    const all = new Map(pinned);
    for (const [index, teacherId] of matched) all.set(index, teacherId);
    return all;
  };

  const matched = merge(matchUnits(cells));
  if (matched) return matched;

  /**
   * Over capacity: let more fall/spring pairs share a cell until the column
   * fits, fewest pairings first so the least sharing that works wins.
   */
  const singletons = cells.filter((cell) => cell.length === 1);
  const fall = singletons.filter((cell) => refs[cell[0]].course.term === "F");
  const spring = singletons.filter((cell) => refs[cell[0]].course.term === "S");
  if (fall.length === 0 || spring.length === 0) return null;

  const budget = 50000;
  let tried = 0;
  const maxPairs = Math.min(fall.length, spring.length);

  const attempt = (pairs: [number[], number[]][]): Map<number, string> | null => {
    tried += 1;
    if (tried > budget) return null;
    const units: number[][] = cells.filter(
      (cell) => cell.length === 2 || !pairs.some(([fallCell, springCell]) => fallCell === cell || springCell === cell),
    );
    for (const [fallCell, springCell] of pairs) units.push([fallCell[0], springCell[0]]);
    return merge(matchUnits(units));
  };

  const search = (target: number): Map<number, string> | null => {
    const pairs: [number[], number[]][] = [];
    const usedSpring = new Set<number>();
    const walk = (fallPos: number): Map<number, string> | null => {
      if (tried > budget) return null;
      if (pairs.length === target) return attempt(pairs);
      if (fallPos >= fall.length) return null;
      for (let springPos = 0; springPos < spring.length; springPos += 1) {
        const springCell = spring[springPos];
        if (usedSpring.has(springPos)) continue;
        usedSpring.add(springPos);
        pairs.push([fall[fallPos], springCell]);
        const found = walk(fallPos + 1);
        pairs.pop();
        usedSpring.delete(springPos);
        if (found) return found;
      }
      return walk(fallPos + 1);
    };
    return walk(0);
  };

  for (let target = 1; target <= maxPairs; target += 1) {
    const found = search(target);
    if (found) return found;
    if (tried > budget) break;
  }
  return null;
}

interface UnitRef {
  /** Section indexes that must land in the same column. */
  refs: number[];
  courses: Course[];
  /** Columns allowed by every member, in settings order. */
  periods: string[];
  /** Stable group id, used to break symmetry between identical units. */
  group: string;
}

/**
 * Turn sections into the things the search actually places.
 *
 * A course can require another course in its column. Placing them independently
 * would let the search satisfy one and quietly break the other, so linked
 * courses become one unit: the k-th meeting of every course in the group is
 * placed as a single decision. That is also what makes the requirement provable
 * rather than best-effort.
 */
function buildUnits(data: PlannerData, sections: SectionRef[], graph: Map<string, Set<string>>): UnitRef[] {
  const byCourse = new Map<string, number[]>();
  sections.forEach((ref, index) => {
    const list = byCourse.get(ref.course.id) ?? [];
    list.push(index);
    byCourse.set(ref.course.id, list);
  });

  const units: UnitRef[] = [];
  const assigned = new Set<number>();

  for (const cluster of shareClusters(data.courses)) {
    const members = cluster.courses
      .map((course) => ({ course, indexes: byCourse.get(course.id) ?? [] }))
      .filter((member) => member.indexes.length > 0);
    if (members.length === 0) continue;
    const meetings = Math.max(...members.map((member) => member.indexes.length));
    for (let position = 0; position < meetings; position += 1) {
      const picked = members
        .map((member) => ({ course: member.course, index: member.indexes[position] }))
        .filter((member): member is { course: Course; index: number } => member.index !== undefined);
      if (picked.length === 0) continue;
      const refs = picked.map((member) => member.index);
      for (const index of refs) assigned.add(index);
      units.push({
        refs,
        courses: picked.map((member) => member.course),
        periods: intersectPeriods(refs.map((index) => sections[index].periods)),
        group: cluster.key,
      });
    }
  }

  sections.forEach((ref, index) => {
    if (assigned.has(index) || ref.locked) return;
    units.push({ refs: [index], courses: [ref.course], periods: ref.periods, group: ref.course.id });
  });

  const degree = (unit: UnitRef): number =>
    unit.courses.reduce((sum, course) => sum + (graph.get(course.id)?.size ?? 0), 0);

  return units.sort((a, b) => {
    const conflictDelta = degree(b) - degree(a);
    if (conflictDelta !== 0) return conflictDelta;
    return a.periods.length - b.periods.length;
  });
}

/** Settings order, so symmetry breaking and domain output stay stable. */
function intersectPeriods(lists: string[][]): string[] {
  if (lists.length === 0) return [];
  return lists[0].filter((id) => lists.every((list) => list.includes(id)));
}

/**
 * The user's locked classes, indexed by the section they belong to.
 *
 * Locks live on a placement, not on a course, so two meetings of one course can
 * be locked independently. A locked class is seeded into its column before the
 * search starts and is never handed to another teacher.
 */
function lockedLayout(data: PlannerData, sections: SectionRef[]) {
  const byColumn = new Map<string, number[]>();
  const teacher = new Map<number, string>();
  const placementBySection = new Map<number, Placement>();
  sections.forEach((ref, index) => {
    if (!ref.locked) return;
    const placement = data.placements.find(
      (item) => item.locked && item.courseId === ref.course.id && item.section === ref.section,
    );
    if (!placement) return;
    teacher.set(index, placement.teacherId);
    placementBySection.set(index, placement);
    byColumn.set(placement.periodId, [...(byColumn.get(placement.periodId) ?? []), index]);
  });
  return { byColumn, teacher, placementBySection };
}

interface AttemptOptions {
  deadline: number;
  nodeCap: number;
  /**
   * Counting mode. Instead of stopping at the first timetable, keep the search
   * going and tally every complete layout it reaches. The caller owns the
   * counter so it can read a partial total when a budget stops the walk.
   */
  collect?: { cap: number; solutions: number; capped: boolean };
  /** Grades that must have a class in every enabled column at every solution. */
  requiredGrades?: number[];
}

/**
 * Work out which grades the builder must cover in every column, and which
 * grades are genuinely under-supplied by the course setup.
 *
 * A grade counts as offered when at least one running course is open to it —
 * the same test the grid audit uses. It is required in the search when the
 * classes open to it can statically cover every enabled column: each free unit
 * or locked class is one candidate that can take one allowed column, and a
 * bipartite matching checks whether every column gets its own candidate. When
 * they cannot, that is a setup warning, not a contradictory-rule failure, so
 * the grade is reported instead of making the whole timetable impossible.
 */
interface GradeCoveragePlan {
  requiredGrades: number[];
  unsuppliedGrades: number[];
  issues: Issue[];
}

function planGradeCoverage(
  data: PlannerData,
  sections: SectionRef[],
  units: UnitRef[],
): GradeCoveragePlan {
  const active = activePeriods(data);
  if (active.length === 0) return { requiredGrades: [], unsuppliedGrades: [], issues: [] };
  const columnPos = new Map(active.map((period, index) => [period.id, index]));
  const locked = lockedLayout(data, sections);
  const lockedPeriod = new Map<number, string>();
  for (const [periodId, indexes] of locked.byColumn) {
    for (const index of indexes) lockedPeriod.set(index, periodId);
  }

  const freeByGrade = new Map<number, number[]>();
  for (const unit of units) {
    let mask = 0;
    for (const periodId of unit.periods) {
      const pos = columnPos.get(periodId);
      if (pos !== undefined) mask |= 1 << pos;
    }
    for (const grade of new Set(unit.courses.flatMap((course) => course.grades))) {
      const list = freeByGrade.get(grade) ?? [];
      list.push(mask);
      freeByGrade.set(grade, list);
    }
  }
  const lockedByGrade = new Map<number, number[]>();
  sections.forEach((ref, index) => {
    if (!ref.locked) return;
    const periodId = lockedPeriod.get(index);
    if (!periodId) return;
    const pos = columnPos.get(periodId);
    if (pos === undefined) return;
    for (const grade of new Set(ref.course.grades)) {
      const list = lockedByGrade.get(grade) ?? [];
      list.push(1 << pos);
      lockedByGrade.set(grade, list);
    }
  });

  const requiredGrades: number[] = [];
  const unsuppliedGrades: number[] = [];
  const issues: Issue[] = [];
  for (const grade of [...data.settings.grades].sort((a, b) => a - b)) {
    const offered = data.courses.some(
      (course) => course.sections > 0 && course.grades.includes(grade),
    );
    if (!offered) continue;
    const candidates = [...(freeByGrade.get(grade) ?? []), ...(lockedByGrade.get(grade) ?? [])];
    const assigned = new Map<number, number>();
    const tryColumn = (col: number, seen: Set<number>): boolean => {
      for (let c = 0; c < candidates.length; c += 1) {
        if ((candidates[c] & (1 << col)) === 0 || seen.has(c)) continue;
        seen.add(c);
        const previous = assigned.get(c);
        if (previous === undefined || tryColumn(previous, seen)) {
          assigned.set(c, col);
          return true;
        }
      }
      return false;
    };
    let matched = 0;
    for (let col = 0; col < active.length; col += 1) {
      if (tryColumn(col, new Set())) matched += 1;
    }
    if (matched === active.length) {
      requiredGrades.push(grade);
      continue;
    }
    unsuppliedGrades.push(grade);
    let reachable = 0;
    for (const mask of candidates) reachable |= mask;
    const unreachable = active.filter((_, index) => (reachable & (1 << index)) === 0);
    if (unreachable.length > 0) {
      for (const period of unreachable) {
        issues.push({
          key: `grade-unavailable:${grade}:${period.id}`,
          kind: "Grade coverage warning",
          title: `Grade ${grade} has no class available in ${period.label}`,
          detail: `No running class open to grade ${grade} can meet in ${period.label}. Add a course or meeting for grade ${grade} in that period, widen a course's allowed periods, or switch ${period.label} off. Until then the builder cannot give those students a class in ${period.label}.`,
          courseIds: [],
          periodId: period.id,
        });
      }
    } else {
      issues.push({
        key: `grade-coverage-short:${grade}`,
        kind: "Grade coverage warning",
        title: `Grade ${grade} can cover at most ${matched} of ${active.length} periods`,
        detail: `The courses open to grade ${grade} do not have enough meetings to give those students a class in every period; at least ${active.length - matched} column${active.length - matched === 1 ? "" : "s"} would be left without one. Add meetings to a course open to grade ${grade}, add another course for them, or switch off a period grade ${grade} does not need.`,
        courseIds: [],
      });
    }
  }
  return { requiredGrades, unsuppliedGrades, issues };
}

function runAttempt(
  data: PlannerData,
  sections: SectionRef[],
  units: UnitRef[],
  graph: Map<string, Set<string>>,
  rule: StudentRuleContext,
  rng: () => number,
  options: AttemptOptions,
): AttemptResult {
  const totalSections = sections.length;
  const limits = new Map(data.teachers.map((teacher) => [teacher.id, teachingLimit(data, teacher.id)]));
  const courseById = courseIndex(data);
  const periodOrder = new Map(activePeriods(data).map((period, index) => [period.id, index]));
  const prepBounds = prepColumnBounds(data);
  const hardPrep = data.settings.prepHardColumnCheck;
  /** Live masks of the student-level conflict rule (see `student-rule.ts`). */
  const student = createStudentTracker(rule, units, sections);
  /*
   * Grade coverage is a hard leaf constraint: every required grade needs a
   * class open to it in every enabled column. Coverage counts are kept live as
   * units are placed and removed, so pruning can reject a branch as soon as
   * some uncovered column can no longer be staffed by a remaining unit open to
   * that grade.
   */
  const active = activePeriods(data);
  const activeCount = active.length;
  const activeMask = activeCount >= 31 ? -1 : (1 << activeCount) - 1;
  const activePos = new Map(active.map((period, index) => [period.id, index]));
  const requiredGrades = options.requiredGrades ?? [];
  const gradeRowOf = new Map(requiredGrades.map((grade, index) => [grade, index]));
  const coverageCounts = requiredGrades.map(() => new Int32Array(activeCount));
  const coverageMask = new Int32Array(requiredGrades.length);
  const unitGradeRows: number[][] = units.map((unit) => {
    const rows = new Set<number>();
    for (const course of unit.courses) {
      for (const grade of course.grades) {
        const row = gradeRowOf.get(grade);
        if (row !== undefined) rows.add(row);
      }
    }
    return [...rows];
  });
  const gradeUnits: number[][] = requiredGrades.map(() => []);
  unitGradeRows.forEach((rows, unitIndex) => {
    for (const row of rows) gradeUnits[row].push(unitIndex);
  });
  const coverSection = (index: number, periodId: string): void => {
    const pos = activePos.get(periodId);
    if (pos === undefined) return;
    const rows = new Set<number>();
    for (const grade of sections[index].course.grades) {
      const row = gradeRowOf.get(grade);
      if (row !== undefined) rows.add(row);
    }
    for (const row of rows) {
      if (coverageCounts[row][pos] === 0) coverageMask[row] |= 1 << pos;
      coverageCounts[row][pos] += 1;
    }
  };
  const addUnitCoverage = (unitIndex: number, periodId: string): void => {
    const pos = activePos.get(periodId);
    if (pos === undefined) return;
    for (const row of unitGradeRows[unitIndex]) {
      if (coverageCounts[row][pos] === 0) coverageMask[row] |= 1 << pos;
      coverageCounts[row][pos] += 1;
    }
  };
  const removeUnitCoverage = (unitIndex: number, periodId: string): void => {
    const pos = activePos.get(periodId);
    if (pos === undefined) return;
    for (const row of unitGradeRows[unitIndex]) {
      coverageCounts[row][pos] -= 1;
      if (coverageCounts[row][pos] === 0) coverageMask[row] &= ~(1 << pos);
    }
  };

  /** Unit index -> column. */
  const columns = new Array<string | null>(units.length).fill(null);
  /** Column -> section indexes meeting there. */
  const columnRefs = new Map<string, number[]>();
  /** Column -> course ids meeting there (conflict checks). */
  const columnCourses = new Map<string, Set<string>>();
  /** Column -> section index -> teacher, the current feasible staffing. */
  const columnStaff = new Map<string, Map<number, string>>();
  /** Teacher -> distinct columns taught, the unit of load. */
  const teacherLoad = new Map<string, number>();
  /** Course id -> columns already taken by that course (one meeting per column). */
  const courseColumns = new Map<string, Set<string>>();
  /** Group id -> unit indexes, for symmetry breaking between identical units. */
  const groupUnits = new Map<string, number[]>();

  units.forEach((unit, index) => {
    const list = groupUnits.get(unit.group) ?? [];
    list.push(index);
    groupUnits.set(unit.group, list);
  });

  let nodes = 0;
  let deepest = 0;
  let bestColumns: (string | null)[] = [...columns];
  let bestTeachers: (string | null)[] = new Array<string | null>(totalSections).fill(null);
  let timedOut = false;

  const locked = lockedLayout(data, sections);
  const pinnedFor = (periodId: string): Map<number, string> =>
    new Map(
      (locked.byColumn.get(periodId) ?? [])
        .filter((index) => locked.teacher.has(index))
        .map((index) => [index, locked.teacher.get(index)!] as [number, string]),
    );

  const teachersIn = (periodId: string): Set<string> =>
    new Set(columnStaff.get(periodId)?.values() ?? []);
  const loadOutside = (periodId: string) => {
    const inside = teachersIn(periodId);
    return (teacherId: string) => (teacherLoad.get(teacherId) ?? 0) - (inside.has(teacherId) ? 1 : 0);
  };

  const refreshColumn = (periodId: string): boolean => {
    const matched = matchColumn(
      data,
      periodId,
      columnRefs.get(periodId) ?? [],
      sections,
      loadOutside(periodId),
      limits,
      pinnedFor(periodId),
    );
    if (!matched) return false;
    for (const teacherId of teachersIn(periodId)) {
      teacherLoad.set(teacherId, Math.max(0, (teacherLoad.get(teacherId) ?? 1) - 1));
    }
    for (const teacherId of new Set(matched.values())) {
      teacherLoad.set(teacherId, (teacherLoad.get(teacherId) ?? 0) + 1);
    }
    columnStaff.set(periodId, matched);
    return true;
  };

  /*
   * Seed every locked class into its column. If the locks cannot even be staffed
   * as given, the attempt is over: moving them is exactly what the user forbade.
   */
  for (const [periodId, indexes] of locked.byColumn) {
    columnRefs.set(periodId, [...indexes]);
    const present = columnCourses.get(periodId) ?? new Set<string>();
    for (const index of indexes) {
      const ref = sections[index];
      present.add(ref.course.id);
      const taken = courseColumns.get(ref.course.id) ?? new Set<string>();
      taken.add(periodId);
      courseColumns.set(ref.course.id, taken);
      coverSection(index, periodId);
    }
    columnCourses.set(periodId, present);
    student.seedLocked(periodId, indexes);
    if (!refreshColumn(periodId)) {
      return {
        placements: [...locked.placementBySection.values()].map((placement) => ({ ...placement })),
        columns: new Array(units.length).fill(null),
        placed: locked.placementBySection.size,
        complete: false,
        exhausted: true,
        nodes: 0,
      };
    }
  }
  /*
   * The locked classes may already make the student-level rule impossible (for
   * example every section of two conflicting courses locked into one column).
   * A section that is still free counts with all its allowed columns, so this
   * only stops when no completion could give the cliques their columns.
   */
  if (!student.holds()) {
    return {
      placements: [...locked.placementBySection.values()].map((placement) => ({ ...placement })),
      columns: new Array(units.length).fill(null),
      placed: locked.placementBySection.size,
      complete: false,
      exhausted: true,
      nodes: 0,
    };
  }

  const place = (unitIndex: number, periodId: string): boolean => {
    const unit = units[unitIndex];
    const prepCap = hardPrep ? data.teachers.length - prepBounds.min : Number.POSITIVE_INFINITY;
    columns[unitIndex] = periodId;
    columnRefs.set(periodId, [...(columnRefs.get(periodId) ?? []), ...unit.refs]);
    const present = columnCourses.get(periodId) ?? new Set<string>();
    for (const course of unit.courses) {
      present.add(course.id);
      const taken = courseColumns.get(course.id) ?? new Set<string>();
      taken.add(periodId);
      courseColumns.set(course.id, taken);
    }
    columnCourses.set(periodId, present);
    student.place(unitIndex, periodId);
    addUnitCoverage(unitIndex, periodId);
    if (!refreshColumn(periodId)) {
      unplace(unitIndex, periodId);
      return false;
    }
    if (hardPrep && teachersIn(periodId).size > prepCap) {
      // The hard column range can only get tighter from here: a column that is
      // already over the teaching cap can never come back into range.
      unplace(unitIndex, periodId);
      return false;
    }
    return true;
  };

  const unplace = (unitIndex: number, periodId: string): void => {
    const unit = units[unitIndex];
    removeUnitCoverage(unitIndex, periodId);
    columns[unitIndex] = null;
    columnRefs.set(
      periodId,
      (columnRefs.get(periodId) ?? []).filter((index) => !unit.refs.includes(index)),
    );
    const remaining = columnRefs.get(periodId) ?? [];
    const remainingCourses = new Set(remaining.map((index) => sections[index].course.id));
    const present = columnCourses.get(periodId);
    if (present) {
      for (const course of unit.courses) {
        if (!remainingCourses.has(course.id)) present.delete(course.id);
      }
    }
    for (const course of unit.courses) {
      const inColumn = remaining.some((index) => sections[index].course.id === course.id);
      if (!inColumn) courseColumns.get(course.id)?.delete(periodId);
    }
    student.unplace(unitIndex, periodId);
    refreshColumn(periodId);
  };

  /**
   * Columns the unit may take.
   *
   * A column is out when the unit has a section of that course there already
   * (one meeting per course per column), or when putting the unit there would
   * leave some set of mutually conflicting courses without enough columns for a
   * student to take all of them. Conflicting courses *may* share a column under
   * that rule — a two-section course can sit opposite the course it conflicts
   * with — so the test is the student-level matching, not a pairwise clash.
   * Staffing is verified when branching.
   */
  const domain = (unitIndex: number): string[] => {
    const unit = units[unitIndex];
    const result: string[] = [];
    for (const periodId of unit.periods) {
      if (unit.courses.some((course) => courseColumns.get(course.id)?.has(periodId))) continue;
      if (!student.allows(unitIndex, periodId)) continue;
      result.push(periodId);
    }
    return result;
  };

  /** Break the factorial symmetry between identical units of one group. */
  const symmetryAllows = (unitIndex: number, periodId: string): boolean => {
    const group = groupUnits.get(units[unitIndex].group) ?? [];
    const position = group.indexOf(unitIndex);
    if (position <= 0) return true;
    const earlier = columns[group[position - 1]];
    if (!earlier) return true;
    return (periodOrder.get(periodId) ?? 0) > (periodOrder.get(earlier) ?? 0);
  };

  const valueScore = (unitIndex: number, periodId: string): number => {
    const unit = units[unitIndex];
    const present = columnCourses.get(periodId) ?? new Set<string>();
    const grades = new Set(unit.courses.flatMap((course) => course.grades));
    let newGrades = 0;
    for (const grade of grades) {
      if (![...present].some((id) => courseById.get(id)?.grades.includes(grade))) newGrades += 1;
    }
    const size = columnRefs.get(periodId)?.length ?? 0;
    let score = newGrades * 8 - size * 0.6 + rng() * 2.4;
    if (hardPrep) {
      const teachers = data.teachers.length;
      const leastTeaching = Number.isFinite(prepBounds.max) ? teachers - prepBounds.max : 0;
      const mostTeaching = teachers - prepBounds.min;
      const usedNow = new Set(columnStaff.get(periodId)?.values() ?? []).size;
      const after = Math.min(teachers, usedNow + unit.refs.length);
      if (after > mostTeaching) {
        score -= 40;
      } else if (usedNow < leastTeaching) {
        // Columns short of the minimum teaching load need the classes most.
        score += 6 + (after - usedNow) * 1.5;
      } else {
        score += 2;
      }
      const target = (leastTeaching + mostTeaching) / 2;
      score -= Math.abs(after - target) * 0.5;
    }
    return score;
  };

  /** True when every column's PREP count is inside the configured bounds. */
  const prepColumnsOk = (): boolean => {
    for (const period of activePeriods(data)) {
      const teaching = columnStaff.get(period.id)?.size ?? 0;
      const onPrep = data.teachers.length - teaching;
      if (onPrep < prepBounds.min || onPrep > prepBounds.max) return false;
    }
    return true;
  };

  const snapshot = (): void => {
    bestColumns = [...columns];
    // The search unwinds, so capture staffing now; reading it later would show
    // empty teachers and silently discard the best partial layout.
    bestTeachers = new Array<string | null>(totalSections).fill(null);
    for (const [index, teacherId] of locked.teacher) bestTeachers[index] = teacherId;
    columns.forEach((periodId, unitIndex) => {
      if (!periodId) return;
      const staff = columnStaff.get(periodId);
      for (const refIndex of units[unitIndex].refs) {
        bestTeachers[refIndex] = staff?.get(refIndex) ?? null;
      }
    });
  };

  const dfs = (remaining: number[], depth: number): boolean => {
    nodes += 1;
    if (nodes > options.nodeCap || ((nodes & 511) === 0 && Date.now() > options.deadline)) {
      timedOut = true;
      return false;
    }
    if (depth > deepest) {
      deepest = depth;
      snapshot();
    }
    if (remaining.length === 0) {
      /*
       * The hard PREP rule is a column-wide property, so it can only be judged
       * once every column is final. Checking it only in counting mode let the
       * generator return a finished grid that broke the school's range and call
       * it a success, so a leaf that breaks the range is rejected here and the
       * search keeps looking.
       */
      if (hardPrep && !prepColumnsOk()) return false;
      /*
       * With every section placed the masks are exact, so this is the rule
       * itself. Each placement already tested the cliques it touched; this is
       * the cheap whole-day confirmation.
       */
      if (!student.holds()) return false;
      for (let row = 0; row < requiredGrades.length; row += 1) {
        if (coverageMask[row] !== activeMask) return false;
      }
      if (!options.collect) return true;
      options.collect.solutions += 1;
      if (options.collect.solutions >= options.collect.cap) {
        options.collect.capped = true;
        return true;
      }
      return false;
    }

    let pickIndex = -1;
    let pickDomain: string[] = [];
    let pickSaturation = -1;
    const domains = new Map<number, string[]>();
    for (const index of remaining) {
      const options = domain(index);
      domains.set(index, options);
      if (options.length === 0) return false;
      // DSATUR-ish: on equal domain sizes prefer the unit hemmed in by more
      // distinct already-used columns, which fails later if left to the end.
      const used = new Set<string>();
      for (const course of units[index].courses) {
        const conflicts = graph.get(course.id);
        if (!conflicts) continue;
        for (const otherId of conflicts) {
          const taken = courseColumns.get(otherId);
          if (taken) for (const id of taken) used.add(id);
        }
      }
      if (
        pickIndex < 0 ||
        options.length < pickDomain.length ||
        (options.length === pickDomain.length && used.size > pickSaturation)
      ) {
        pickIndex = index;
        pickDomain = options;
        pickSaturation = used.size;
      }
    }
    if (pickIndex < 0) return false;
    /*
     * Pruning below needs every remaining unit's domain, so the domain loop
     * never stops early: an early break after a forced unit left the map
     * incomplete and made sound prunes reject valid branches.
     */

    /*
     * Hard grade coverage prune. Every uncovered column of a required grade
     * still needs a remaining unit open to that grade which can legally take
     * that column, and one unit can cover only one column. A bipartite matching
     * over the live domains is therefore a sound necessary condition: if it
     * fails, no completion of this branch can cover the grade.
     */
    for (let row = 0; row < requiredGrades.length; row += 1) {
      const uncovered = activeMask & ~coverageMask[row];
      if (uncovered === 0) continue;
      const columns: number[] = [];
      for (let col = 0; col < activeCount; col += 1) {
        if (uncovered & (1 << col)) columns.push(col);
      }
      const candidates: number[] = [];
      for (const index of gradeUnits[row]) {
        if (domains.has(index)) candidates.push(index);
      }
      if (candidates.length < columns.length) return false;
      const assigned = new Map<number, number>();
      const placeColumn = (col: number, seen: Set<number>): boolean => {
        const periodId = active[col].id;
        for (const index of candidates) {
          if (seen.has(index)) continue;
          if (!domains.get(index)!.includes(periodId)) continue;
          seen.add(index);
          const previous = assigned.get(index);
          if (previous === undefined || placeColumn(previous, seen)) {
            assigned.set(index, col);
            return true;
          }
        }
        return false;
      };
      for (const col of columns) {
        if (!placeColumn(col, new Set())) return false;
      }
    }

    /*
     * Hard PREP bounds are teacher counts per column, which gives two sound
     * prunes. Teaching can only grow as classes are added, so a column already
     * past "teachers - min" can never come back into range. And a column short of
     * "teachers - max" must gain enough distinct teachers from the classes still
     * to place; if even every remaining class that could use the column is not
     * enough, this branch cannot finish.
     */
    if (hardPrep) {
      const teacherCount = data.teachers.length;
      const mostTeaching = teacherCount - prepBounds.min;
      const leastTeaching = Number.isFinite(prepBounds.max) ? teacherCount - prepBounds.max : -1;
      for (const period of activePeriods(data)) {
        const used = teachersIn(period.id).size;
        if (used > mostTeaching) return false;
        if (leastTeaching > used) {
          let reachable = used;
          for (const index of remaining) {
            if (domains.get(index)?.includes(period.id)) reachable += 1;
          }
          if (reachable < leastTeaching) return false;
        }
      }
    }

    const rest = remaining.filter((index) => index !== pickIndex);
    const ordered = pickDomain
      .filter((periodId) => symmetryAllows(pickIndex, periodId))
      .map((periodId) => ({ periodId, score: valueScore(pickIndex, periodId) }))
      .sort((a, b) => b.score - a.score);

    for (const { periodId } of ordered) {
      if (!place(pickIndex, periodId)) continue;
      if (dfs(rest, depth + 1)) return true;
      unplace(pickIndex, periodId);
      if (timedOut) return false;
    }
    return false;
  };

  const order = units.map((_, index) => index);
  const solved = dfs(order, 0);

  const chosenColumns = solved ? [...columns] : bestColumns;
  const placements: Placement[] = [];
  if (solved) {
    for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
      const periodId = chosenColumns[unitIndex];
      if (!periodId) continue;
      const staff = columnStaff.get(periodId);
      for (const refIndex of units[unitIndex].refs) {
        const ref = sections[refIndex];
        const teacherId = staff?.get(refIndex);
        if (!teacherId) continue;
        placements.push({
          id: `gen-${ref.course.id}-${ref.section}`,
          courseId: ref.course.id,
          teacherId,
          periodId,
          section: ref.section,
        });
      }
    }
  } else {
    // Best partial: the deepest layout the search reached, with the staffing it
    // had at that point. Never presented as a solution.
    for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
      const periodId = chosenColumns[unitIndex];
      if (!periodId) continue;
      for (const refIndex of units[unitIndex].refs) {
        const teacherId = bestTeachers[refIndex];
        if (!teacherId) continue;
        const ref = sections[refIndex];
        placements.push({
          id: `gen-${ref.course.id}-${ref.section}`,
          courseId: ref.course.id,
          teacherId,
          periodId,
          section: ref.section,
        });
      }
    }
  }

  // Locked classes belong in the answer whether the search finished or not.
  for (const placement of locked.placementBySection.values()) {
    if (placements.some((item) => item.id === placement.id)) continue;
    placements.push({ ...placement, locked: true });
  }

  return {
    placements,
    columns: chosenColumns,
    placed: placements.length,
    complete: solved && placements.length === totalSections,
    exhausted: !solved && !timedOut,
    nodes,
  };
}

/**
 * Last-resort layout when the search found nothing at all: place each unit in
 * the least crowded column it can legally take. Never presented as a solution —
 * only as the starting point of the "best attempt" report.
 */
function greedyPartial(
  data: PlannerData,
  units: UnitRef[],
  sections: SectionRef[],
  rule: StudentRuleContext,
): { placements: Placement[]; columns: (string | null)[] } {
  const columns = new Array<string | null>(units.length).fill(null);
  const student = createStudentTracker(rule, units, sections);
  const limits = new Map(data.teachers.map((teacher) => [teacher.id, teachingLimit(data, teacher.id)]));
  const columnRefs = new Map<string, number[]>();
  const columnCourses = new Map<string, Set<string>>();
  const courseColumns = new Map<string, Set<string>>();
  const columnStaff = new Map<string, Map<number, string>>();
  const teacherLoad = new Map<string, number>();

  const locked = lockedLayout(data, sections);
  const pinnedFor = (periodId: string): Map<number, string> =>
    new Map(
      (locked.byColumn.get(periodId) ?? [])
        .filter((index) => locked.teacher.has(index))
        .map((index) => [index, locked.teacher.get(index)!] as [number, string]),
    );

  const teachersIn = (periodId: string): Set<string> =>
    new Set(columnStaff.get(periodId)?.values() ?? []);
  const loadOutside = (periodId: string) => {
    const inside = teachersIn(periodId);
    return (teacherId: string) => (teacherLoad.get(teacherId) ?? 0) - (inside.has(teacherId) ? 1 : 0);
  };

  // Locked classes take their columns first, before anything is optimised.
  for (const [periodId, indexes] of locked.byColumn) {
    columnRefs.set(periodId, [...indexes]);
    const present = columnCourses.get(periodId) ?? new Set<string>();
    for (const index of indexes) {
      const ref = sections[index];
      present.add(ref.course.id);
      const taken = courseColumns.get(ref.course.id) ?? new Set<string>();
      taken.add(periodId);
      courseColumns.set(ref.course.id, taken);
    }
    columnCourses.set(periodId, present);
    const matched = matchColumn(
      data,
      periodId,
      indexes,
      sections,
      loadOutside(periodId),
      limits,
      pinnedFor(periodId),
    );
    student.seedLocked(periodId, indexes);
    if (!matched) continue;
    for (const teacherId of new Set(matched.values())) {
      teacherLoad.set(teacherId, (teacherLoad.get(teacherId) ?? 0) + 1);
    }
    columnStaff.set(periodId, matched);
  }
  if (!student.holds()) {
    return {
      placements: [...locked.placementBySection.values()].map((placement) => ({ ...placement })),
      columns,
    };
  }

  units.forEach((unit, unitIndex) => {
    let bestColumn: string | null = null;
    let bestStaff: Map<number, string> | null = null;
    let bestSize = Number.POSITIVE_INFINITY;
    for (const periodId of unit.periods) {
      if (unit.courses.some((course) => courseColumns.get(course.id)?.has(periodId))) continue;
      if (!student.allows(unitIndex, periodId)) continue;
      const refs = [...(columnRefs.get(periodId) ?? []), ...unit.refs];
      const matched = matchColumn(
        data,
        periodId,
        refs,
        sections,
        loadOutside(periodId),
        limits,
        pinnedFor(periodId),
      );
      if (!matched) continue;
      const size = refs.length;
      if (size < bestSize) {
        bestSize = size;
        bestColumn = periodId;
        bestStaff = matched;
      }
    }
    if (!bestColumn || !bestStaff) return;

    for (const teacherId of teachersIn(bestColumn)) {
      teacherLoad.set(teacherId, Math.max(0, (teacherLoad.get(teacherId) ?? 1) - 1));
    }
    for (const teacherId of new Set(bestStaff.values())) {
      teacherLoad.set(teacherId, (teacherLoad.get(teacherId) ?? 0) + 1);
    }
    columnStaff.set(bestColumn, bestStaff);
    columnRefs.set(bestColumn, [...(columnRefs.get(bestColumn) ?? []), ...unit.refs]);
    const present = columnCourses.get(bestColumn) ?? new Set<string>();
    for (const course of unit.courses) {
      present.add(course.id);
      const taken = courseColumns.get(course.id) ?? new Set<string>();
      taken.add(bestColumn);
      courseColumns.set(course.id, taken);
    }
    columnCourses.set(bestColumn, present);
    student.place(unitIndex, bestColumn);
    columns[unitIndex] = bestColumn;
  });

  const placements: Placement[] = [];
  columns.forEach((periodId, unitIndex) => {
    if (!periodId) return;
    const staff = columnStaff.get(periodId);
    for (const refIndex of units[unitIndex].refs) {
      const teacherId = staff?.get(refIndex);
      if (!teacherId) continue;
      const ref = sections[refIndex];
      placements.push({
        id: `gen-${ref.course.id}-${ref.section}`,
        courseId: ref.course.id,
        teacherId,
        periodId,
        section: ref.section,
      });
    }
  });
  for (const placement of locked.placementBySection.values()) {
    if (placements.some((item) => item.id === placement.id)) continue;
    placements.push({ ...placement, locked: true });
  }
  return { placements, columns };
}

function explainUnplaced(
  data: PlannerData,
  sections: SectionRef[],
  sectionColumns: Map<number, string>,
  index: number,
): UnplacedReport {
  const ref = sections[index];
  const course = ref.course;
  const graph = conflictGraph(data);
  const courseById = courseIndex(data);
  const placementByColumn = new Map<string, Placement[]>();
  sectionColumns.forEach((periodId, sectionIndex) => {
    const sectionRef = sections[sectionIndex];
    const list = placementByColumn.get(periodId) ?? [];
    list.push({
      id: `partial-${sectionIndex}`,
      courseId: sectionRef.course.id,
      teacherId: "",
      periodId,
      section: sectionRef.section,
    });
    placementByColumn.set(periodId, list);
  });
  const loads = teacherLoads({
    ...data,
    placements: [...sectionColumns.entries()].map(([sectionIndex, periodId]) => ({
      id: `p-${sectionIndex}`,
      courseId: sections[sectionIndex].course.id,
      teacherId: "",
      periodId,
      section: sections[sectionIndex].section,
    })),
  });
  const teachers = new Map(data.teachers.map((teacher) => [teacher.id, teacher]));
  const reasons: string[] = [];
  const blockers = new Set<string>();
  const conflictSet = graph.get(course.id) ?? new Set<string>();

  for (const periodId of ref.periods) {
    const inColumn = placementByColumn.get(periodId) ?? [];
    const conflicting = inColumn.filter((placement) => conflictSet.has(placement.courseId));
    if (conflicting.length) {
      for (const placement of conflicting) {
        blockers.add(placement.courseId);
        reasons.push(
          `${periodLabel(data, periodId)} already holds ${courseLabel(courseById.get(placement.courseId))}, which is a defined conflict.`,
        );
      }
      continue;
    }
    const eligible = ref.staff
      .map((id) => teachers.get(id))
      .filter((teacher): teacher is NonNullable<typeof teacher> => Boolean(teacher))
      .filter((teacher) => !teacher.unavailable.includes(periodId))
      .filter((teacher) => teachingPeriods(data, teacher.id).includes(periodId));
    if (eligible.length === 0) {
      reasons.push(
        `${periodLabel(data, periodId)} has no eligible teacher: every listed teacher is unavailable then.`,
      );
      continue;
    }
    const busy = eligible.filter((teacher) =>
      inColumn.some((placement) => placement.teacherId === teacher.id),
    );
    if (busy.length === eligible.length) {
      for (const teacher of busy) {
        const placement = inColumn.find((item) => item.teacherId === teacher.id);
        if (placement) blockers.add(placement.courseId);
      }
      reasons.push(`${periodLabel(data, periodId)} has every eligible teacher booked already.`);
      continue;
    }
    const atLimit = eligible.filter((teacher) => (loads.get(teacher.id) ?? 0) >= teachingLimit(data, teacher.id));
    if (atLimit.length === eligible.length) {
      reasons.push(
        `Every eligible teacher is at their teaching limit: ${atLimit.map((teacher) => teacher.name).join(", ")}.`,
      );
    }
  }

  if (course.pinnedPeriod && reasons.length > 0) {
    reasons.unshift(
      `${course.name} is fixed to ${periodLabel(data, course.pinnedPeriod)}, so it cannot move to another column.`,
    );
  }

  if (reasons.length === 0) {
    reasons.push(
      "No conflict-free slot was available within the current teacher loads and period rules. Move a nearby class or widen this course's rules.",
    );
  }

  return {
    courseId: course.id,
    section: ref.section,
    reasons: [...new Set(reasons)].slice(0, 4),
    blockerCourseIds: [...blockers],
  };
}

function courseLabel(course: Course | undefined): string {
  return course ? `${course.code} ${course.name}` : "another course";
}

/**
 * Rule problems with the locked classes themselves.
 *
 * Locks are checked against each other, not against the rest of the grid: the
 * grid is about to be rebuilt, so a clash with an unlocked class is not a
 * reason to refuse — that class will move. Two locks that break a rule are a
 * real contradiction, and `generateSchedule` reports them instead of silently
 * moving the very classes the user asked to keep.
 */
export function validateLockedPlacements(data: PlannerData): Issue[] {
  const locked = data.placements.filter((placement) => placement.locked);
  if (locked.length === 0) return [];
  const isolated: PlannerData = { ...data, placements: locked };
  const issues: Issue[] = [];
  for (const placement of locked) {
    const course = data.courses.find((item) => item.id === placement.courseId);
    if (!course || course.sections < placement.section) {
      issues.push({
        key: `locked-orphan:${placement.id}`,
        kind: "Locked class",
        title: `${course?.name ?? "A locked class"} is locked but no longer meets ${placement.section} time${placement.section === 1 ? "" : "s"}`,
        detail: "Raise the course's meetings, or unlock the class and rebuild.",
        courseIds: course ? [course.id] : [],
        placementIds: [placement.id],
      });
      continue;
    }
    const found = checkPlacement(
      isolated,
      {
        courseId: placement.courseId,
        teacherId: placement.teacherId,
        periodId: placement.periodId,
        section: placement.section,
      },
      placement.id,
    );
    for (const issue of found) {
      issues.push({
        ...issue,
        placementIds: [...(issue.placementIds ?? []), placement.id],
      });
    }
  }
  return dedupeIssues(issues);
}

/**
 * Teachers left with fewer free columns than the school requires.
 *
 * This is a separate rule from the column range: it is about one teacher's week,
 * not one period's staffing. Keeping it here means both the normal result and the
 * early locked-lockout result judge it the same way.
 */
export function prepTeacherShortfall(data: PlannerData, placements: Placement[]): string[] {
  const required = Math.max(1, data.settings.minPrepPerTeacher ?? 1);
  const columns = activePeriods(data).length;
  return data.teachers
    .filter((teacher) => {
      const taught = new Set(
        placements.filter((placement) => placement.teacherId === teacher.id).map((placement) => placement.periodId),
      ).size;
      return taught > 0 && columns - taught < required;
    })
    .map((teacher) => teacher.id);
}

export function generateSchedule(
  data: PlannerData,
  seed = 1,
  budget: { budgetMs?: number; nodeCap?: number; attempts?: number } = {},
): SolveResult {
  const started = Date.now();
  const graph = conflictGraph(data);
  const rule = studentRuleContext(data, graph);
  const sections = buildSections(data, graph);
  const units = buildUnits(data, sections, graph);
  const coveragePlan = planGradeCoverage(data, sections, units);
  const structural = structuralIssues(data);
  const lockedPlacements = data.placements.filter((placement) => placement.locked);
  const lockedIssues = validateLockedPlacements(data);

  if (lockedIssues.length > 0) {
    // The user's locks contradict the rules. Say so instead of quietly moving
    // the very classes they asked to keep.
    return {
      placements: lockedPlacements.map((placement) => ({ ...placement })),
      unplaced: [],
      structural: [...structural, ...lockedIssues],
      coverageIssues: coveragePlan.issues,
      coverage: coverageCount(data, lockedPlacements),
      coverageTotal: activePeriods(data).length * data.settings.grades.length,
      totalSections: sections.length,
      complete: false,
      prepRuleMet: prepTeacherShortfall(data, lockedPlacements).length === 0,
      prepColumnsOff: [],
      prepShortTeachers: prepTeacherShortfall(data, lockedPlacements),
      exhausted: true,
      nodes: 0,
      tightSections: units.filter((unit) => unit.periods.length <= 1).length,
      lockedCount: lockedPlacements.length,
      attempts: 0,
      seed,
      elapsedMs: Date.now() - started,
    };
  }
  /**
   * Budget. Most real planners finish in milliseconds; this ceiling only exists
   * so a contradictory rule set cannot hang the tab. The search reports whether
   * it stopped because it ran out of time or because it ran out of options.
   */
  const budgetMs = budget.budgetMs ?? 4000;
  const deadline = started + budgetMs;
  const nodeCap = budget.nodeCap ?? 400000;
  const attempts = budget.attempts ?? 32;
  type Scored = { attempt: AttemptResult; coverage: number; loadRange: number; prepSpread: number };
  let best: Scored | null = null;
  let hardBest: Scored | null = null;
  /**
   * Some rule sets are impossible before any searching starts (the staff cannot
   * cover the classes). Report that immediately instead of burning the budget.
   */
  let provenImpossible = structural.some(
    (issue) =>
      issue.key === "teacher-capacity" ||
      issue.key === "prep-range-impossible" ||
      issue.kind === "Impossible share rule" ||
      issue.kind === "Impossible conflict group",
  );
  let used = 0;
  let nodes = 0;
  const hard = data.settings.prepHardColumnCheck;
  const tightSections = units.filter((unit) => unit.periods.length <= 1).length;

  const better = (current: Scored, incumbent: Scored | null): boolean => {
    if (!incumbent) return true;
    if (current.attempt.placed !== incumbent.attempt.placed) {
      return current.attempt.placed > incumbent.attempt.placed;
    }
    if (current.coverage !== incumbent.coverage) return current.coverage > incumbent.coverage;
    if (current.prepSpread !== incumbent.prepSpread) return current.prepSpread < incumbent.prepSpread;
    return current.loadRange < incumbent.loadRange;
  };

  for (let attempt = 0; attempt < attempts && !provenImpossible; attempt += 1) {
    if (Date.now() > deadline && best) break;
    used += 1;
    const rng = mulberry32(seed * 7919 + attempt * 104729 + 17);
    /*
     * A single unlucky branching order can sink an attempt into a large dead
     * end. Give the first several restarts a short time slice so the search can
     * try other orders quickly; after that, one attempt gets the full remaining
     * budget (including the node cap) so genuinely narrow or impossible rule
     * sets still get an exhaustive answer rather than only timed-out retries.
     */
    const sliceMs = attempt < 8 ? 150 : undefined;
    const attemptDeadline =
      sliceMs === undefined ? deadline : Math.min(deadline, Date.now() + sliceMs);
    const result = runAttempt(data, sections, units, graph, rule, rng, {
      deadline: attemptDeadline,
      nodeCap,
      requiredGrades: coveragePlan.requiredGrades,
    });
    nodes += result.nodes;
    const coverage = coverageCount(data, result.placements);
    const loads = [...teacherLoads(data, result.placements).values()].filter((value) => value > 0);
    const loadRange = loads.length ? Math.max(...loads) - Math.min(...loads) : 0;
    const current: Scored = {
      attempt: result,
      coverage,
      loadRange,
      prepSpread: prepSpread(data, result.placements),
    };
    if (better(current, best)) best = current;
    if (current.prepSpread === 0 && better(current, hardBest)) hardBest = current;
    /*
     * A complete layout only ends the search when it also meets every hard
     * rule. Breaking on placement alone returned a grid that filled every
     * class but broke the school's PREP range, and reported it as a success.
     */
    if (result.complete && (!hard || current.prepSpread === 0)) break;
    // A finished search with no solution is an answer, not a reason to restart.
    if (result.exhausted) {
      provenImpossible = true;
      break;
    }
    if (Date.now() > deadline) break;
  }

  if (hard) best = hardBest ?? best;

  const chosen: AttemptResult = best?.attempt ?? {
    placements: [],
    columns: new Array(units.length).fill(null),
    placed: 0,
    complete: false,
    exhausted: provenImpossible,
    nodes,
  };
  const fallback =
    chosen.placed > lockedPlacements.length ? null : greedyPartial(data, units, sections, rule);
  const placements = fallback ? fallback.placements : chosen.placements;
  const columns = fallback ? fallback.columns : chosen.columns;
  const sectionColumns = new Map<number, string>();
  columns.forEach((periodId, unitIndex) => {
    if (!periodId) return;
    for (const refIndex of units[unitIndex].refs) sectionColumns.set(refIndex, periodId);
  });
  const doneKeys = new Set(placements.map((placement) => `${placement.courseId}#${placement.section}`));
  const unplaced: UnplacedReport[] = [];
  sections.forEach((ref, index) => {
    if (doneKeys.has(`${ref.course.id}#${ref.section}`)) return;
    const report = explainUnplaced(data, sections, sectionColumns, index);
    if (!unplaced.some((item) => item.courseId === report.courseId && item.section === report.section)) {
      unplaced.push(report);
    }
  });

  const coverage = coverageCount(data, placements);
  const chosenSpread = prepSpread(data, placements);
  const allPlaced = unplaced.length === 0 && placements.length === sections.length;
  const coverageGaps = allPlaced ? gradeCoverageGaps(data, placements) : [];
  const gapIssues: Issue[] = [];
  for (const gap of coverageGaps) {
    if (coveragePlan.unsuppliedGrades.includes(gap.grade)) continue;
    const period = data.settings.periods.find((item) => item.id === gap.periodId);
    gapIssues.push({
      key: `coverage:${gap.periodId}:${gap.grade}`,
      kind: "Grade uncovered",
      title: `Grade ${gap.grade} has no class in ${period?.label ?? gap.periodId}`,
      detail: `Every placeable class is on the grid, but no course open to grade ${gap.grade} meets in ${period?.label ?? gap.periodId}. Those students would have nowhere to go. Add a class for that grade in this period, or mark the period closed.`,
      courseIds: [],
      periodId: gap.periodId,
    });
  }
  const coverageIssues = dedupeIssues([...coveragePlan.issues, ...gapIssues]);
  /*
   * A teacher's own minimum free periods is a separate rule from the column
   * range, and it can be broken after the fact — locks plus a raised
   * requirement, or a lowered column count. Reporting only the column range let
   * a run call itself complete while teachers were short of their PREP.
   */
  const prepShortTeachers = prepTeacherShortfall(data, placements);
  return {
    prepRuleMet:
      (!data.settings.prepHardColumnCheck || chosenSpread === 0) && prepShortTeachers.length === 0,
    prepShortTeachers,
    prepColumnsOff: data.settings.prepHardColumnCheck
      ? activePeriods(data)
          .filter((period) => {
            const onPrep = data.teachers.filter(
              (teacher) =>
                !placements.some(
                  (placement) => placement.teacherId === teacher.id && placement.periodId === period.id,
                ),
            ).length;
            const { min, max } = prepColumnBounds(data);
            return onPrep < min || onPrep > max;
          })
          .map((period) => period.id)
      : [],
    placements,
    unplaced,
    structural,
    coverageIssues,
    coverage,
    coverageTotal: activePeriods(data).length * data.settings.grades.length,
    totalSections: sections.length,
    /*
     * "Complete" means every class is placed *and* no rule is known to be
     * broken. A greedy fill can put every class on the grid even when the rule
     * set has been proved impossible, and calling that complete let the run
     * report dress an impossible school up as a finished timetable.
     */
    complete:
      allPlaced &&
      structural.length === 0 &&
      coverageGaps.length === 0 &&
      (!data.settings.prepHardColumnCheck || chosenSpread === 0),
    exhausted: provenImpossible,
    nodes,
    tightSections,
    lockedCount: lockedPlacements.length,
    attempts: used,
    seed,
    elapsedMs: Date.now() - started,
  };
}

/** Turn issues from structural checks into short popup lines. */
export function blockerLines(issues: Issue[]): string[] {
  return dedupeIssues(issues).map((issue) => {
    const names = sortedIds(issue.courseIds);
    void names;
    return issue.detail;
  });
}

/**
 * How many conflict-free timetables the current rules allow.
 *
 * The generator stops at the first timetable it reaches, so it cannot answer
 * this. Counting is a separate, exhaustive walk over the same search tree with
 * the same rules — the only difference is that reaching a full layout tallies it
 * and backtracks instead of returning. It is therefore exact, not an estimate.
 *
 * Two honest caveats, both reported to the caller:
 *
 *   - Counting every timetable is a #P-hard problem. On a real school there may
 *     be more layouts than can be enumerated, so the walk stops at a leaf cap or
 *     a time budget and says "at least this many" rather than inventing a number.
 *   - A layout is a placement of classes into periods. Which of the eligible
 *     teachers takes each class is a staffing match on top, not a different
 *     timetable shape, and is not multiplied in.
 */
export interface LayoutCount {
  /** Exact total, or null when a budget stopped the walk. */
  exact: number | null;
  /** Layouts actually tallied; the true total when `exact` is null. */
  counted: number;
  capped: boolean;
  timedOut: boolean;
  /** Upper limit from allowed columns alone, before conflicts narrow it. */
  upperBound: bigint;
  units: number;
  elapsedMs: number;
}

export function countTimetables(
  data: PlannerData,
  options: { cap?: number; budgetMs?: number; nodeCap?: number } = {},
): LayoutCount {
  const started = Date.now();
  const graph = conflictGraph(data);
  const rule = studentRuleContext(data, graph);
  const sections = buildSections(data, graph);
  const units = buildUnits(data, sections, graph);
  const coveragePlan = planGradeCoverage(data, sections, units);
  /*
   * The walk stops on a leaf count, not a stopwatch, so the same rules always
   * report the same number. The deadline is only a backstop for a pathological
   * graph, and a stop there is reported as partial rather than passed off as
   * exact.
   */
  const cap = options.cap ?? 5_000;
  const budgetMs = options.budgetMs ?? 2_000;
  const nodeCap = options.nodeCap ?? 60_000;

  let upperBound = 1n;
  for (const unit of units) upperBound *= BigInt(unit.periods.length);

  const empty = (): LayoutCount => ({
    exact: 0,
    counted: 0,
    capped: false,
    timedOut: false,
    upperBound,
    units: units.length,
    elapsedMs: Date.now() - started,
  });

  // Rules that make a full timetable impossible before any search: the same
  // tests `generateSchedule` refuses on, so the count agrees with the builder.
  const structural = structuralIssues(data);
  const impossible = structural.some(
    (issue) =>
      issue.key === "teacher-capacity" ||
      issue.key === "prep-range-impossible" ||
      issue.kind === "Impossible share rule" ||
      issue.kind === "Impossible conflict group",
  );
  if (impossible || validateLockedPlacements(data).length > 0) return empty();

  const collect = { cap, solutions: 0, capped: false };
  const attempt = runAttempt(data, sections, units, graph, rule, mulberry32(1), {
    deadline: started + budgetMs,
    nodeCap,
    collect,
    requiredGrades: coveragePlan.requiredGrades,
  });

  // In counting mode the walk never returns "solved", so `exhausted` means the
  // tree really was finished and the tally is exact.
  const finished = attempt.exhausted && !collect.capped;
  return {
    exact: finished ? collect.solutions : null,
    counted: collect.solutions,
    capped: collect.capped,
    timedOut: !finished && !collect.capped,
    upperBound,
    units: units.length,
    elapsedMs: Date.now() - started,
  };
}

/**
 * A stable fingerprint of everything that changes which layouts are possible.
 * The UI uses it to know when a stored count is stale; editing a name or colour
 * must not trigger a recount.
 */
export function scheduleKey(data: PlannerData): string {
  const ids = (list: string[]): string => [...list].sort((a, b) => a.localeCompare(b)).join("+");
  const parts: string[] = [
    `grades:${[...data.settings.grades].sort((a, b) => a - b).join(",")}`,
    `prep:${data.settings.minPrepPerColumn}-${data.settings.maxPrepPerColumn}-${data.settings.prepHardColumnCheck ? "hard" : "soft"}`,
  ];
  for (const period of data.settings.periods) parts.push(`p:${period.id}:${period.enabled ? 1 : 0}`);
  for (const teacher of data.teachers) {
    parts.push(
      `t:${teacher.id}:${teachingLimit(data, teacher.id)}:${ids(teacher.unavailable)}:${ids(teacher.prepPins)}:${ids(teachingPeriods(data, teacher.id))}`,
    );
  }
  for (const course of data.courses) {
    parts.push(
      `c:${course.id}:${course.sections}:${course.term}:${ids(course.periods)}:${ids(course.staff)}:${ids(course.conflicts)}:${ids(course.shareWith)}:${course.pinnedPeriod ?? ""}:${[...course.grades].sort((a, b) => a - b).join("+")}`,
    );
  }
  for (const placement of data.placements) {
    if (placement.locked) parts.push(`l:${placement.courseId}#${placement.section}@${placement.teacherId}/${placement.periodId}`);
  }
  return parts.join(";");
}
