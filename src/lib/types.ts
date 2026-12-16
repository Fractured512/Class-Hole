export interface Period {
  id: string;
  label: string;
  start: string;
  end: string;
  /** Only enabled periods become grid columns. */
  enabled: boolean;
}

export interface Teacher {
  id: string;
  name: string;
  department: string;
  /** Optional cap; the day length also limits load. */
  maxLoad: number;
  /** Period ids the teacher is not available. */
  unavailable: string[];
  /** Period ids locked as this teacher's PREP. No class may be placed there. */
  prepPins: string[];
}

/**
 * When a course runs. A year course occupies its cell for the whole year; a
 * semester course frees that cell in the other semester, which is why two
 * semester courses with different terms may share one teacher's cell.
 */
export type Term = "Y" | "F" | "S";

export const TERMS: Term[] = ["Y", "F", "S"];
export const TERM_LABEL: Record<Term, string> = { Y: "Year", F: "Fall", S: "Spring" };
export const TERM_SHORT: Record<Term, string> = { Y: "Y", F: "F", S: "S" };

/** True when the two terms are ever running at the same time. */
export function termsOverlap(a: Term, b: Term): boolean {
  return a === "Y" || b === "Y" || a === b;
}

/**
 * True when the two courses run in different semesters, so one teacher's cell
 * can hold both. This is the only case where two classes share a cell, and the
 * only case where a course conflict rule between them can be overridden.
 */
export function oppositeTerms(a: Term, b: Term): boolean {
  return (a === "F" && b === "S") || (a === "S" && b === "F");
}

export interface Course {
  id: string;
  code: string;
  name: string;
  department: string;
  /** Palette key, see COLOR_KEYS. */
  color: string;
  /** Period ids in which this course may be scheduled. */
  periods: string[];
  /** Teacher ids who can teach this course. */
  staff: string[];
  /** Course ids that must not run in the same period (column). */
  conflicts: string[];
  /**
   * Conflicts that are deliberately allowed to share a column anyway, e.g. a
   * pairing that works because two sections run opposite each other. The pair
   * stays in `conflicts` so the rule is still visible; this list is the
   * exception. Mirrored on both courses, and only valid for a real conflict.
   */
  allowedWith?: string[];
  /** Whole year, or one semester. Defaults to "Y" for older saves. */
  term: Term;
  /**
   * Course ids that must be scheduled in the same column as this one, e.g. a
   * support class that has to line up with its core class. Optional, and capped
   * at `MAX_SHARE_WITH` so the editor stays usable.
   */
  shareWith: string[];
  /** Grade levels that may enrol. */
  grades: number[];
  /** Meetings per week. Each meeting occupies its own cell. */
  sections: number;
  /**
   * Estimated students per grade who will take this course, keyed by grade
   * ("9", "10", …). Used for enrolment planning, never for scheduling rules.
   */
  estimates: Record<string, number>;
  /** When set, the course must meet in this period. */
  pinnedPeriod: string | null;
  notes: string;
}

export interface Placement {
  id: string;
  courseId: string;
  teacherId: string;
  periodId: string;
  /** 1-based meeting number for multi-section courses. */
  section: number;
  /**
   * A locked placement is part of the furniture: the generator keeps this exact
   * class, teacher and column and rearranges everything else around it.
   */
  locked?: boolean;
}

export interface Snapshot {
  id: string;
  name: string;
  createdAt: string;
  origin: "generated" | "manual";
  placements: Placement[];
}

export interface Settings {
  schoolName: string;
  schoolYear: string;
  /** Period 0–9 records; disabled ones are not columns. */
  periods: Period[];
  grades: number[];
  /** Free periods each teacher must keep. */
  minPrepPerTeacher: number;
  /** Fewest teachers who may be on PREP in a column. 0 means no minimum. */
  minPrepPerColumn: number;
  /** Most teachers who may be on PREP in a column. 0 means no upper bound. */
  maxPrepPerColumn: number;
  /** Students enrolled per grade, keyed by grade ("9", "10", …). */
  enrollment: Record<string, number>;
  /** Show the per-column estimate summary under the grid. */
  showEnrollmentTotals: boolean;
  /** When true, the column PREP range is enforced as a hard rule. */
  prepHardColumnCheck: boolean;
}

export interface PlannerData {
  version: 2;
  settings: Settings;
  teachers: Teacher[];
  courses: Course[];
  placements: Placement[];
  snapshots: Snapshot[];
  meta: {
    updatedAt: string;
    nextRun: number;
    /**
     * Which shipped course catalog the save was built against. Saves made before
     * the school catalog existed have no value here, which is how an old demo is
     * told apart from real work.
     */
    catalogVersion?: number;
    /**
     * True when someone deliberately cleared the shipped courses. Without this
     * the grid would keep insisting the planner is a stale save that is missing
     * the catalog, and the next catalog upgrade would quietly put the rows back.
     */
    defaultsCleared?: boolean;
    /**
     * True once the setup wizard was finished or dismissed. First-run installs
     * open the wizard once; existing saves are left alone.
     */
    setupComplete?: boolean;
    /**
     * True when someone deliberately cleared every conflict. Catalog upgrades
     * then leave the empty list alone instead of putting the shipped preset back.
     */
    conflictsCleared?: boolean;
    /**
     * Conflict-list exceptions added in the app, stored by course code so they
     * survive a catalog reload. Each pair has its conflict edge removed on both
     * courses and stays listed here so "Remove allowance" can restore it. The
     * school's own shipped exceptions live in ALLOWED_PAIRS instead.
     */
    allowedPairs?: [string, string][];
  };
}

export const COLOR_KEYS = [
  "brick",
  "navy",
  "forest",
  "ochre",
  "plum",
  "teal",
  "rose",
  "olive",
  "slate",
  "gold",
  "umber",
  "stone",
  "maroon",
  "sage",
  "clay",
  "steel",
  "violet",
  "coral",
  "lime",
  "lilac",
] as const;

export type ColorKey = (typeof COLOR_KEYS)[number];

export const COLOR_LABELS: Record<ColorKey, string> = {
  brick: "Brick",
  navy: "Navy",
  forest: "Forest",
  ochre: "Ochre",
  plum: "Plum",
  teal: "Teal",
  rose: "Rose",
  olive: "Olive",
  slate: "Slate",
  gold: "Gold",
  umber: "Umber",
  stone: "Stone",
  maroon: "Maroon",
  sage: "Sage",
  clay: "Clay",
  steel: "Steel",
  violet: "Violet",
  coral: "Coral",
  lime: "Lime",
  lilac: "Lilac",
};

export const DEPARTMENTS = [
  "English",
  "World Languages",
  "Art",
  "Music",
  "PE",
  "Math",
  "History",
  "Science",
  "Agriculture",
  "High School Elective",
  "Junior High Elective",
  "Junior High Core",
  "Other (non-student course)",
] as const;

/**
 * Duty blocks (TOSA roles, dean, testing support) are staff time, not classes.
 * They carry no grades on purpose: nobody "takes" them, so the grade-coverage
 * rule — which exists to make sure every student has a class every period —
 * does not apply to them.
 */
export const NON_STUDENT_DEPARTMENT = "Other (non-student course)";

export const DEPARTMENT_COLORS: Record<string, ColorKey> = {
  English: "brick",
  "World Languages": "rose",
  Art: "plum",
  Music: "gold",
  PE: "teal",
  Math: "navy",
  History: "ochre",
  Science: "forest",
  Agriculture: "olive",
  "High School Elective": "slate",
  "Junior High Elective": "slate",
  "Junior High Core": "steel",
  "Other (non-student course)": "stone",
};

export const ALL_GRADES = [7, 8, 9, 10, 11, 12];

export function cellKey(periodId: string, teacherId: string): string {
  return `${periodId}::${teacherId}`;
}

export function sectionKey(courseId: string, section: number): string {
  return `${courseId}#${section}`;
}

export function activePeriods(data: { settings: Settings }): Period[] {
  return data.settings.periods.filter((period) => period.enabled);
}

/**
 * Longest a teacher may teach. The day length minus their required PREP count
 * is the ceiling; locked PREP periods already count toward that requirement.
 */
export function teachingLimit(data: PlannerData, teacherId: string): number {
  const teacher = data.teachers.find((item) => item.id === teacherId);
  const columnCount = activePeriods(data).length;
  const pinned = teacher?.prepPins.filter((id) =>
    data.settings.periods.some((period) => period.id === id && period.enabled),
  ).length ?? 0;
  const requiredPrep = Math.max(1, data.settings.minPrepPerTeacher ?? 1, pinned);
  const ceiling = Math.max(1, columnCount - requiredPrep);
  return teacher?.maxLoad ? Math.min(teacher.maxLoad, ceiling) : ceiling;
}

/** Periods a teacher may be scheduled into: enabled, not pinned as PREP. */
export function teachingPeriods(data: PlannerData, teacherId: string): string[] {
  const teacher = data.teachers.find((item) => item.id === teacherId);
  const pinned = new Set(teacher?.prepPins ?? []);
  return activePeriods(data)
    .filter((period) => !pinned.has(period.id))
    .map((period) => period.id);
}

/** Students entered for a grade, 0 when the school has not filled it in. */
export function enrolledIn(data: PlannerData, grade: number): number {
  return Math.max(0, Number(data.settings.enrollment?.[String(grade)] ?? 0) || 0);
}

/** Estimated students a course pulls from one grade. */
export function estimateFor(course: Course, grade: number): number {
  return Math.max(0, Number(course.estimates?.[String(grade)] ?? 0) || 0);
}

/**
 * PREP counts allowed in one column. A zero bound means "no limit" on that
 * side, which is why the minimum is clamped to 0 rather than 1.
 */
export function prepColumnBounds(data: PlannerData): { min: number; max: number } {
  const min = Math.max(0, data.settings.minPrepPerColumn ?? 0);
  const rawMax = data.settings.maxPrepPerColumn ?? 0;
  const max = rawMax <= 0 ? Number.POSITIVE_INFINITY : Math.max(min, rawMax);
  return { min, max };
}

/** Do the bounds actually constrain anything? Used to hide pointless rules. */
export function prepColumnBounded(data: PlannerData): boolean {
  const { min, max } = prepColumnBounds(data);
  return min > 0 || Number.isFinite(max);
}
