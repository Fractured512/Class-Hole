import type { Course, Period, Placement, PlannerData, Snapshot, Teacher } from "./types";
import { COLOR_KEYS, DEPARTMENT_COLORS, type ColorKey } from "./types";
import { generateSchedule } from "./solver";
import { CATALOG_VERSION, applyDefaultExclusions, createCatalogCourses, shippedCourseCodes } from "./catalog";

const TIMES: [string, string][] = [
  ["7:45", "8:30"],
  ["8:35", "9:20"],
  ["9:25", "10:10"],
  ["10:15", "11:00"],
  ["11:05", "11:50"],
  ["12:35", "13:20"],
  ["13:25", "14:10"],
  ["14:15", "15:00"],
  ["15:05", "15:50"],
  ["15:55", "16:40"],
];

const periods: Period[] = TIMES.map(([start, end], index) => ({
  id: `p${index}`,
  label: `Period ${index + 1}`,
  start,
  end,
  enabled: index <= 6,
}));

const teachers: Teacher[] = [
  { id: "t-hollis", name: "R. Hollis", department: "English", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-mbeki", name: "A. Mbeki", department: "Math", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-sato", name: "K. Sato", department: "Science", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-ribeiro", name: "M. Ribeiro", department: "History", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-lindqvist", name: "E. Lindqvist", department: "World Languages", maxLoad: 6, unavailable: ["p0"], prepPins: [] },
  { id: "t-nakamura", name: "J. Nakamura", department: "PE", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-adeyemi", name: "T. Adeyemi", department: "Art", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-calloway", name: "S. Calloway", department: "Music", maxLoad: 6, unavailable: [], prepPins: ["p6"] },
  { id: "t-ward", name: "D. Ward", department: "Agriculture", maxLoad: 6, unavailable: ["p6"], prepPins: ["p0"] },
];

type Seed = {
  id: string;
  code: string;
  name: string;
  department: string;
  periods: string[];
  staff: string[];
  grades: number[];
  sections?: number;
  pinnedPeriod?: string | null;
  notes?: string;
};

const ALL = ["p0", "p1", "p2", "p3", "p4", "p5", "p6"];
const LATE = ["p2", "p3", "p4", "p5", "p6"];
const EARLY = ["p0", "p1", "p2", "p3", "p4"];

/** Students per grade in the demo school. */
const DEMO_ENROLLMENT: Record<string, number> = { "7": 118, "8": 124, "9": 131, "10": 106, "11": 98, "12": 92 };

const seeds: Seed[] = [
  // English — grades 7 through 12, one teacher
  { id: "c-eng7", code: "ENG7", name: "English 7", department: "English", periods: ALL, staff: ["t-hollis"], grades: [7] },
  { id: "c-eng8", code: "ENG8", name: "English 8", department: "English", periods: ALL, staff: ["t-hollis"], grades: [8] },
  { id: "c-eng9", code: "ENG9", name: "English 9", department: "English", periods: ALL, staff: ["t-hollis"], grades: [9] },
  { id: "c-eng10", code: "ENG10", name: "English 10", department: "English", periods: ALL, staff: ["t-hollis"], grades: [10] },
  { id: "c-eng11", code: "ENG11", name: "English 11", department: "English", periods: ALL, staff: ["t-hollis"], grades: [11] },
  { id: "c-eng12", code: "ENG12", name: "English 12", department: "English", periods: ALL, staff: ["t-hollis"], grades: [12] },
  // Math
  { id: "c-math7", code: "MATH7", name: "Math 7", department: "Math", periods: ALL, staff: ["t-mbeki"], grades: [7] },
  { id: "c-math8", code: "MATH8", name: "Pre-Algebra", department: "Math", periods: ALL, staff: ["t-mbeki"], grades: [8] },
  { id: "c-alg1", code: "ALG1", name: "Algebra I", department: "Math", periods: ALL, staff: ["t-mbeki"], grades: [9] },
  { id: "c-geo", code: "GEO", name: "Geometry", department: "Math", periods: ALL, staff: ["t-mbeki"], grades: [10] },
  { id: "c-alg2", code: "ALG2", name: "Algebra II", department: "Math", periods: ALL, staff: ["t-mbeki"], grades: [11] },
  { id: "c-fin", code: "FIN", name: "Consumer Math", department: "Math", periods: LATE, staff: ["t-mbeki"], grades: [12] },
  // Science
  { id: "c-sci7", code: "SCI7", name: "Science 7", department: "Science", periods: ALL, staff: ["t-sato"], grades: [7] },
  { id: "c-sci8", code: "SCI8", name: "Science 8", department: "Science", periods: ALL, staff: ["t-sato"], grades: [8] },
  { id: "c-bio", code: "BIO", name: "Biology", department: "Science", periods: ALL, staff: ["t-sato"], grades: [9] },
  { id: "c-chem", code: "CHEM", name: "Chemistry", department: "Science", periods: ALL, staff: ["t-sato"], grades: [10, 11] },
  { id: "c-phys", code: "PHYS", name: "Physics", department: "Science", periods: LATE, staff: ["t-sato"], grades: [11, 12] },
  // History
  { id: "c-hist7", code: "HIST7", name: "World Geography", department: "History", periods: ALL, staff: ["t-ribeiro"], grades: [7] },
  { id: "c-hist8", code: "HIST8", name: "US History 8", department: "History", periods: ALL, staff: ["t-ribeiro"], grades: [8] },
  { id: "c-wh", code: "WH", name: "World History", department: "History", periods: ALL, staff: ["t-ribeiro"], grades: [9] },
  { id: "c-ush", code: "USH", name: "U.S. History", department: "History", periods: ALL, staff: ["t-ribeiro"], grades: [10] },
  { id: "c-gov", code: "GOV", name: "Government", department: "History", periods: LATE, staff: ["t-ribeiro"], grades: [11, 12] },
  // World Languages
  { id: "c-span1", code: "SPAN1", name: "Spanish I", department: "World Languages", periods: ALL, staff: ["t-lindqvist"], grades: [7, 8] },
  { id: "c-span2", code: "SPAN2", name: "Spanish II", department: "World Languages", periods: ALL, staff: ["t-lindqvist"], grades: [9, 10], sections: 2 },
  { id: "c-fren1", code: "FREN1", name: "French I", department: "World Languages", periods: EARLY, staff: ["t-lindqvist"], grades: [11, 12] },
  // PE
  { id: "c-pe7", code: "PE7", name: "PE 7", department: "PE", periods: ALL, staff: ["t-nakamura"], grades: [7] },
  { id: "c-pe8", code: "PE8", name: "PE 8", department: "PE", periods: ALL, staff: ["t-nakamura"], grades: [8] },
  { id: "c-pe9", code: "PE9", name: "PE 9", department: "PE", periods: ALL, staff: ["t-nakamura"], grades: [9] },
  // Art
  { id: "c-art", code: "ART", name: "Studio Art", department: "Art", periods: ALL, staff: ["t-adeyemi"], grades: [7, 8, 9, 10] },
  { id: "c-cer", code: "CER", name: "Ceramics", department: "Art", periods: LATE, staff: ["t-adeyemi"], grades: [10, 11, 12], pinnedPeriod: "p4" },
  // Music
  { id: "c-band", code: "BAND", name: "Concert Band", department: "Music", periods: ALL, staff: ["t-calloway"], grades: [7, 8, 9, 10, 11, 12] },
  { id: "c-choir", code: "CHOIR", name: "Choir", department: "Music", periods: LATE, staff: ["t-calloway"], grades: [9, 10, 11, 12] },
  // Agriculture
  { id: "c-agri1", code: "AGRI1", name: "Intro to Agriculture", department: "Agriculture", periods: ALL, staff: ["t-ward"], grades: [9, 10] },
  { id: "c-agri2", code: "AGRI2", name: "Animal Science", department: "Agriculture", periods: LATE, staff: ["t-ward"], grades: [11, 12] },
  // Electives
  { id: "c-jhelec", code: "JHEL", name: "Junior High Elective", department: "Junior High Elective", periods: ALL, staff: ["t-ward"], grades: [7, 8] },
  { id: "c-hselec", code: "HSEL", name: "High School Elective", department: "High School Elective", periods: ALL, staff: ["t-calloway"], grades: [11, 12] },
];

const conflictGroups: string[][] = [
  // Core courses for one grade meet in different columns.
  ["c-eng7", "c-math7", "c-sci7", "c-hist7", "c-pe7", "c-jhelec"],
  ["c-eng8", "c-math8", "c-sci8", "c-hist8", "c-pe8", "c-jhelec"],
  ["c-eng9", "c-alg1", "c-bio", "c-wh", "c-pe9", "c-art"],
  ["c-eng10", "c-geo", "c-chem", "c-ush", "c-art", "c-agri1"],
  ["c-eng11", "c-alg2", "c-chem", "c-phys", "c-gov", "c-agri2"],
  ["c-eng12", "c-fin", "c-phys", "c-gov", "c-hselec"],
  // Students pick one art and one language track at a time.
  ["c-art", "c-cer", "c-band", "c-choir"],
  ["c-agri1", "c-agri2"],
];

function colorFor(department: string, index: number): ColorKey {
  const mapped = DEPARTMENT_COLORS[department];
  if (mapped) return mapped;
  return COLOR_KEYS[index % COLOR_KEYS.length];
}

const conflictMap = new Map<string, Set<string>>();
for (const group of conflictGroups) {
  for (const a of group) {
    for (const b of group) {
      if (a === b) continue;
      if (!conflictMap.has(a)) conflictMap.set(a, new Set());
      conflictMap.get(a)!.add(b);
    }
  }
}

const courses: Course[] = seeds.map((seed, index) => ({
  sections: 1,
  pinnedPeriod: null,
  // In the demo every student in a listed grade takes the course, which is what
  // makes the per-column totals land on the grade's enrolment.
  estimates: Object.fromEntries(seed.grades.map((grade) => [String(grade), DEMO_ENROLLMENT[grade] ?? 0])),
  notes: "",
  term: "Y",
  shareWith: [],
  color: colorFor(seed.department, index),
  ...seed,
  conflicts: [...(conflictMap.get(seed.id) ?? [])].filter((id) => seeds.some((item) => item.id === id)),
}));

export function createDemoData(): PlannerData {
  const base: PlannerData = {
    version: 2,
    settings: {
      schoolName: "Ridgeview School",
      schoolYear: "2026–27",
      periods,
      grades: [7, 8, 9, 10, 11, 12],
      minPrepPerTeacher: 1,
      minPrepPerColumn: 1,
      maxPrepPerColumn: 5,
      // Left blank on purpose: the demo estimates are illustrative, and several
      // grade courses meet in the same column, so column sums are not meant to
      // equal a headcount. Blank enrolment keeps the red deviation flag off
      // until a school enters its own totals.
      enrollment: {},
      showEnrollmentTotals: true,
      prepHardColumnCheck: false,
    },
    teachers,
    courses,
    placements: [],
    snapshots: [],
    meta: { updatedAt: new Date().toISOString(), nextRun: 3, catalogVersion: CATALOG_VERSION },
  };
  const runOne = generateSchedule(base, 1);
  const runTwo = generateSchedule(base, 4);
  const snapshots: Snapshot[] = [
    {
      id: "snap-demo-2",
      name: "Run 2",
      createdAt: new Date(Date.now() - 1000 * 60 * 18).toISOString(),
      origin: "generated",
      placements: runTwo.placements,
    },
    {
      id: "snap-demo-1",
      name: "Run 1",
      createdAt: new Date(Date.now() - 1000 * 60 * 64).toISOString(),
      origin: "generated",
      placements: runOne.placements,
    },
  ];
  return { ...base, placements: runTwo.placements, snapshots };
}

export function createEmptyData(): PlannerData {
  const demo = createDemoData();
  return {
    ...demo,
    settings: { ...demo.settings, schoolName: "New School" },
    teachers: [],
    courses: [],
    placements: [],
    snapshots: [],
    meta: { updatedAt: new Date().toISOString(), nextRun: 1, catalogVersion: CATALOG_VERSION },
  };
}

/**
 * The school's default staff roster.
 *
 * Names are placeholders on purpose: the school renames them on the Staff tab.
 * What matters here is the shape of the timetable — fourteen people, each with
 * a subject, and the courses they are expected to teach.
 */
const DEFAULT_TEACHERS: Teacher[] = [
  { id: "t-shop", name: "Shop Teacher", department: "Shop", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-art", name: "Art Teacher", department: "Art", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-history", name: "History Teacher", department: "History", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-spanish", name: "Spanish Teacher", department: "World Languages", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-english", name: "English Teacher", department: "English", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-english2", name: "English Teacher 2", department: "English", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-jhhistory", name: "JH History Teacher", department: "History", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-science", name: "Science Teacher", department: "Science", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-ag", name: "Ag. Teacher", department: "Agriculture", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-jhmath", name: "JH Math Teacher", department: "Math", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-math", name: "Math Teacher", department: "Math", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-math2", name: "Math Teacher 2", department: "Math", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-pe", name: "PE Teacher", department: "PE", maxLoad: 6, unavailable: [], prepPins: [] },
  { id: "t-sped", name: "SpEd Teacher", department: "Special Education", maxLoad: 6, unavailable: [], prepPins: [] },
];

/** A fresh copy of the shipped default staff roster. */
export function createDefaultTeachers(): Teacher[] {
  return DEFAULT_TEACHERS.map((teacher) => ({
    ...teacher,
    unavailable: [...teacher.unavailable],
    prepPins: [...teacher.prepPins],
  }));
}

/** Ids of the placeholder roster the shipped school opens with. */
export function shippedTeacherIds(): Set<string> {
  return new Set(DEFAULT_TEACHERS.map((teacher) => teacher.id));
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

/**
 * True when every shipped teacher id is on this roster, whatever the people
 * have been renamed to. The shipped course chart refers to teachers by id, so
 * this — not the names — decides whether the chart can be applied to the roster.
 */
export function hasShippedStaffIds(teachers: Teacher[]): boolean {
  const ids = new Set(teachers.map((teacher) => teacher.id));
  return DEFAULT_TEACHERS.every((teacher) => ids.has(teacher.id));
}

/** True when the planner's staff is exactly the shipped placeholder roster. */
export function isShippedStaffRoster(teachers: Teacher[]): boolean {
  const expected = createDefaultTeachers();
  if (teachers.length !== expected.length) return false;
  const byId = new Map(teachers.map((teacher) => [teacher.id, teacher]));
  return expected.every((wanted) => {
    const actual = byId.get(wanted.id);
    return (
      actual !== undefined &&
      actual.name === wanted.name &&
      actual.department === wanted.department &&
      actual.maxLoad === wanted.maxLoad &&
      sameStringSet(actual.unavailable, wanted.unavailable) &&
      sameStringSet(actual.prepPins, wanted.prepPins)
    );
  });
}

/**
 * Replace the saved roster with the shipped default staff, without touching
 * conflicts or the school's settings. Course eligibility keeps only teachers
 * that still exist, and classes tied to removed staff are dropped rather than
 * left pointing at ghosts.
 */
export function applyDefaultStaffData(data: PlannerData): PlannerData {
  const teachers = createDefaultTeachers();
  const rosterIds = new Set(teachers.map((teacher) => teacher.id));
  const courses = data.courses.map((course) => ({
    ...course,
    staff: course.staff.filter((id) => rosterIds.has(id)),
  }));
  const byCourse = new Map(courses.map((course) => [course.id, course]));
  const valid = (placement: Placement) => {
    const course = byCourse.get(placement.courseId);
    return Boolean(
      course &&
        rosterIds.has(placement.teacherId) &&
        course.staff.includes(placement.teacherId),
    );
  };
  return {
    ...data,
    teachers,
    courses,
    placements: data.placements.filter(valid),
    snapshots: data.snapshots.map((snapshot) => ({
      ...snapshot,
      placements: snapshot.placements.filter(valid),
    })),
    meta: { ...data.meta, updatedAt: new Date().toISOString() },
  };
}

/** True when catalog courses carry the shipped staff chart and meeting counts. */
export function hasShippedCourseAssignments(data: PlannerData): boolean {
  const byCode = new Map(data.courses.map((course) => [course.code.trim().toUpperCase(), course]));
  const periodIds = data.settings.periods.filter((period) => period.enabled).map((period) => period.id);
  return createCatalogCourses(periodIds).every((shipped) => {
    const code = shipped.code.trim().toUpperCase();
    const actual = byCode.get(code);
    if (!actual) return false;
    const expectedStaff = DEFAULT_STAFFING[code] ?? [];
    return (
      sameStringSet(actual.staff, expectedStaff) &&
      actual.sections === defaultSections(code, expectedStaff)
    );
  });
}

/**
 * Put the shipped course chart back on the catalog courses: each course gets
 * the school's teachers and meeting count. Custom courses stay, but any staff
 * id that is not on the roster is removed, along with classes that no longer
 * match the course's staff or meeting count.
 */
export function applyDefaultCourseAssignmentsData(data: PlannerData): PlannerData {
  const rosterIds = new Set(data.teachers.map((teacher) => teacher.id));
  const catalogCodes = shippedCourseCodes();
  const courses = data.courses.map((course) => {
    const code = course.code.trim().toUpperCase();
    // A catalog course with nobody on the chart still belongs to the catalog:
    // it gets the shipped "runs zero meetings" state rather than keeping
    // whatever sections or staff it was given. Only courses the school added
    // (codes not in the shipped catalog) are left alone apart from their staff.
    if (!catalogCodes.has(code)) {
      return { ...course, staff: course.staff.filter((id) => rosterIds.has(id)) };
    }
    const staff = (DEFAULT_STAFFING[code] ?? []).filter((id) => rosterIds.has(id));
    return { ...course, staff, sections: defaultSections(code, staff) };
  });
  const byCourse = new Map(courses.map((course) => [course.id, course]));
  const valid = (placement: Placement) => {
    const course = byCourse.get(placement.courseId);
    return Boolean(
      course &&
        rosterIds.has(placement.teacherId) &&
        course.sections > 0 &&
        course.staff.includes(placement.teacherId) &&
        placement.section >= 1 &&
        placement.section <= course.sections,
    );
  };
  return {
    ...data,
    courses,
    placements: data.placements.filter(valid),
    snapshots: data.snapshots.map((snapshot) => ({
      ...snapshot,
      placements: snapshot.placements.filter(valid),
    })),
    meta: { ...data.meta, updatedAt: new Date().toISOString() },
  };
}

/**
 * Who can teach what, by catalog code. A course listed for two teachers is
 * listed twice here; the number of sections it actually runs is in
 * `DEFAULT_SECTIONS`, so co-listed courses become two meetings rather than one
 * meeting with two names on it.
 */
const DEFAULT_STAFFING: Record<string, string[]> = {
  WOOD: ["t-shop"],
  SHOP: ["t-shop"],
  JHDES: ["t-shop"],
  EARTH: ["t-art"],
  ARTS: ["t-art"],
  SCI7: ["t-art"],
  CERAM: ["t-art"],
  ISTEST: ["t-history"],
  USHIST: ["t-history"],
  WHIST: ["t-history"],
  GVFIN: ["t-history", "t-sped"],
  DEAN: ["t-history"],
  ELDDE: ["t-history"],
  SPAN1: ["t-spanish"],
  SPAN2: ["t-spanish"],
  SPANNAT: ["t-spanish"],
  ENG9: ["t-english"],
  ENG10: ["t-english"],
  ENG11: ["t-english"],
  ENG12: ["t-english"],
  DRIVER: ["t-english"],
  CCS100: ["t-english"],
  ENGL85: ["t-english2"],
  ENGL1000: ["t-english2"],
  ENG7: ["t-english2"],
  ENG8: ["t-english2"],
  SEM: ["t-english2"],
  WLAB: ["t-english2"],
  HIST7: ["t-jhhistory"],
  HIST8: ["t-jhhistory"],
  JHELDL: ["t-jhhistory"],
  JHELDH: ["t-jhhistory"],
  HSELDL: ["t-jhhistory"],
  ETHNIC: ["t-jhhistory"],
  BIO: ["t-science"],
  CHEM: ["t-science"],
  HEALTH: ["t-science"],
  WLECO: ["t-science"],
  SCI8: ["t-science"],
  AGSCI1: ["t-ag"],
  AGBIO: ["t-ag"],
  AGCHEM: ["t-ag"],
  ADVAG: ["t-ag"],
  HSLEAD: ["t-ag"],
  JHLEAD: ["t-ag"],
  MATH7: ["t-jhmath"],
  MATH8: ["t-jhmath"],
  MSUP7: ["t-jhmath"],
  BEYOND: ["t-jhmath"],
  HSELDH: ["t-jhhistory", "t-jhmath"],
  HSMATH: ["t-jhmath", "t-math", "t-math2"],
  STATS: ["t-math"],
  GEOM: ["t-math"],
  GEOSUP: ["t-math"],
  ALG2: ["t-math2"],
  ALG1: ["t-math2"],
  ALGSUP: ["t-math2"],
  MSUP8: ["t-math2"],
  PE: ["t-pe"],
  ADTOSA: ["t-pe"],
  JHPE: ["t-pe"],
  IEP: ["t-sped"],
  HSSKILL: ["t-sped"],
  JHSKILL: ["t-sped"],
  PREALG: ["t-sped"],
  HSENG: ["t-sped"],
};

/** Meetings per course in the default timetable. Anything absent runs once. */
const DEFAULT_SECTIONS: Record<string, number> = {
  // Exactly the meetings the school's chart lists. "x N" means N meetings; a
  // course named under two teachers is one course they are both eligible to
  // teach, not two meetings — the same rule for HS Math Support, which is named
  // under three. No extra classes are added or removed to make the numbers fit.
  WOOD: 4,
  ARTS: 3,
  PE: 3,
  JHPE: 2,
  GEOM: 2,
  GEOSUP: 2,
  // Duty blocks (TOSA, dean, testing support) meet once as nominal blocks. They
  // carry no grades on purpose — nobody takes them — and `structuralIssues`
  // exempts the non-student department from the grade rule rather than inventing
  // a grade that would inflate some column's coverage.
  ISTEST: 1,
  DEAN: 1,
  ELDDE: 1,
  ADTOSA: 1,
  IEP: 1,
};

/**
 * The default timetable, frozen at the moment it was generated and audited.
 *
 * It is stored rather than solved on first run: a new install should open on a
 * working grid instantly, not after a search. Regenerate it with
 * `bun run scripts/default-grid.ts` after changing the roster or staffing.
 */
const DEFAULT_PLACEMENTS: Array<Omit<Placement, "id">> = [
  { courseId: "c-agsci1", teacherId: "t-ag", periodId: "p0", section: 1 },
  { courseId: "c-earth", teacherId: "t-art", periodId: "p0", section: 1 },
  { courseId: "c-driver", teacherId: "t-english", periodId: "p0", section: 1 },
  { courseId: "c-sem", teacherId: "t-english2", periodId: "p0", section: 1 },
  { courseId: "c-istest", teacherId: "t-history", periodId: "p0", section: 1 },
  { courseId: "c-hseldl", teacherId: "t-jhhistory", periodId: "p0", section: 1 },
  { courseId: "c-msup7", teacherId: "t-jhmath", periodId: "p0", section: 1 },
  { courseId: "c-msup8", teacherId: "t-math2", periodId: "p0", section: 1 },
  { courseId: "c-pe", teacherId: "t-pe", periodId: "p0", section: 1 },
  { courseId: "c-hsskill", teacherId: "t-sped", periodId: "p0", section: 1 },
  { courseId: "c-sci7", teacherId: "t-art", periodId: "p1", section: 1 },
  { courseId: "c-eng12", teacherId: "t-english", periodId: "p1", section: 1 },
  { courseId: "c-eng8", teacherId: "t-english2", periodId: "p1", section: 1 },
  { courseId: "c-eldde", teacherId: "t-history", periodId: "p1", section: 1 },
  { courseId: "c-jheldl", teacherId: "t-jhhistory", periodId: "p1", section: 1 },
  { courseId: "c-hsmath", teacherId: "t-jhmath", periodId: "p1", section: 1 },
  { courseId: "c-geosup", teacherId: "t-math", periodId: "p1", section: 1 },
  { courseId: "c-alg1", teacherId: "t-math2", periodId: "p1", section: 1 },
  { courseId: "c-wood", teacherId: "t-shop", periodId: "p1", section: 1 },
  { courseId: "c-spannat", teacherId: "t-spanish", periodId: "p1", section: 1 },
  { courseId: "c-iep", teacherId: "t-sped", periodId: "p1", section: 1 },
  { courseId: "c-advag", teacherId: "t-ag", periodId: "p2", section: 1 },
  { courseId: "c-ceram", teacherId: "t-art", periodId: "p2", section: 1 },
  { courseId: "c-eng9", teacherId: "t-english", periodId: "p2", section: 1 },
  { courseId: "c-wlab", teacherId: "t-english2", periodId: "p2", section: 1 },
  { courseId: "c-whist", teacherId: "t-history", periodId: "p2", section: 1 },
  { courseId: "c-hist7", teacherId: "t-jhhistory", periodId: "p2", section: 1 },
  { courseId: "c-math8", teacherId: "t-jhmath", periodId: "p2", section: 1 },
  { courseId: "c-alg2", teacherId: "t-math2", periodId: "p2", section: 1 },
  { courseId: "c-pe", teacherId: "t-pe", periodId: "p2", section: 2 },
  { courseId: "c-wleco", teacherId: "t-science", periodId: "p2", section: 1 },
  { courseId: "c-wood", teacherId: "t-shop", periodId: "p2", section: 2 },
  { courseId: "c-agchem", teacherId: "t-ag", periodId: "p3", section: 1 },
  { courseId: "c-arts", teacherId: "t-art", periodId: "p3", section: 1 },
  { courseId: "c-gvfin", teacherId: "t-history", periodId: "p3", section: 1 },
  { courseId: "c-hist8", teacherId: "t-jhhistory", periodId: "p3", section: 1 },
  { courseId: "c-geosup", teacherId: "t-math", periodId: "p3", section: 2 },
  { courseId: "c-jhpe", teacherId: "t-pe", periodId: "p3", section: 1 },
  { courseId: "c-chem", teacherId: "t-science", periodId: "p3", section: 1 },
  { courseId: "c-wood", teacherId: "t-shop", periodId: "p3", section: 3 },
  { courseId: "c-span2", teacherId: "t-spanish", periodId: "p3", section: 1 },
  { courseId: "c-prealg", teacherId: "t-sped", periodId: "p3", section: 1 },
  { courseId: "c-jhlead", teacherId: "t-ag", periodId: "p4", section: 1 },
  { courseId: "c-eng10", teacherId: "t-english", periodId: "p4", section: 1 },
  { courseId: "c-ushist", teacherId: "t-history", periodId: "p4", section: 1 },
  { courseId: "c-math7", teacherId: "t-jhmath", periodId: "p4", section: 1 },
  { courseId: "c-stats", teacherId: "t-math", periodId: "p4", section: 1 },
  { courseId: "c-algsup", teacherId: "t-math2", periodId: "p4", section: 1 },
  { courseId: "c-jhpe", teacherId: "t-pe", periodId: "p4", section: 2 },
  { courseId: "c-sci8", teacherId: "t-science", periodId: "p4", section: 1 },
  { courseId: "c-wood", teacherId: "t-shop", periodId: "p4", section: 4 },
  { courseId: "c-span1", teacherId: "t-spanish", periodId: "p4", section: 1 },
  { courseId: "c-hseng", teacherId: "t-sped", periodId: "p4", section: 1 },
  { courseId: "c-hslead", teacherId: "t-ag", periodId: "p5", section: 1 },
  { courseId: "c-arts", teacherId: "t-art", periodId: "p5", section: 2 },
  { courseId: "c-eng11", teacherId: "t-english", periodId: "p5", section: 1 },
  { courseId: "c-eng7", teacherId: "t-english2", periodId: "p5", section: 1 },
  { courseId: "c-dean", teacherId: "t-history", periodId: "p5", section: 1 },
  { courseId: "c-ethnic", teacherId: "t-jhhistory", periodId: "p5", section: 1 },
  { courseId: "c-beyond", teacherId: "t-jhmath", periodId: "p5", section: 1 },
  { courseId: "c-geom", teacherId: "t-math", periodId: "p5", section: 1 },
  { courseId: "c-pe", teacherId: "t-pe", periodId: "p5", section: 3 },
  { courseId: "c-bio", teacherId: "t-science", periodId: "p5", section: 1 },
  { courseId: "c-shop", teacherId: "t-shop", periodId: "p5", section: 1 },
  { courseId: "c-jhskill", teacherId: "t-sped", periodId: "p5", section: 1 },
  { courseId: "c-agbio", teacherId: "t-ag", periodId: "p6", section: 1 },
  { courseId: "c-arts", teacherId: "t-art", periodId: "p6", section: 3 },
  { courseId: "c-ccs100", teacherId: "t-english", periodId: "p6", section: 1 },
  { courseId: "c-engl1000", teacherId: "t-english2", periodId: "p6", section: 1 },
  { courseId: "c-engl85", teacherId: "t-english2", periodId: "p6", section: 1 },
  { courseId: "c-jheldh", teacherId: "t-jhhistory", periodId: "p6", section: 1 },
  { courseId: "c-hseldh", teacherId: "t-jhmath", periodId: "p6", section: 1 },
  { courseId: "c-geom", teacherId: "t-math", periodId: "p6", section: 2 },
  { courseId: "c-adtosa", teacherId: "t-pe", periodId: "p6", section: 1 },
  { courseId: "c-health", teacherId: "t-science", periodId: "p6", section: 1 },
  { courseId: "c-jhdes", teacherId: "t-shop", periodId: "p6", section: 1 },
];

function defaultPlacements(periodIds: string[]): Placement[] {
  const allowed = new Set(periodIds);
  return DEFAULT_PLACEMENTS.filter((placement) => allowed.has(placement.periodId)).map(
    (placement, index) => ({ ...placement, id: `pl-default-${index}` }),
  );
}

/**
 * Catalogue courses the default school does not run. They stay in the catalogue
 * so they can be scheduled later, but starting with nine classes nobody can
 * teach would greet a new install with a wall of rule breaks.
 */
function defaultSections(code: string, staff: string[]): number {
  if (staff.length === 0) return 0;
  return DEFAULT_SECTIONS[code] ?? 1;
}

/**
 * The planner a new install starts with: the school's catalog, the default
 * fourteen-teacher roster with their courses, and a working timetable frozen at
 * `DEFAULT_PLACEMENTS`. Names are placeholders to rename on the Staff tab.
 *
 * `createDemoData()` stays available as the small worked example behind
 * "Load the demo school".
 */
export function createSchoolData(): PlannerData {
  const periodIds = periods.filter((period) => period.enabled).map((period) => period.id);
  const school: PlannerData = {
    version: 2,
    settings: {
      schoolName: "Ridgeview School",
      schoolYear: "2026–27",
      periods,
      grades: [7, 8, 9, 10, 11, 12],
      minPrepPerTeacher: 1,
      minPrepPerColumn: 1,
      maxPrepPerColumn: 5,
      prepHardColumnCheck: false,
      enrollment: {},
      showEnrollmentTotals: false,
    },
    teachers: createDefaultTeachers(),
    courses: createCatalogCourses(periodIds).map((course) => {
      const staff = DEFAULT_STAFFING[course.code] ?? [];
      return {
        ...course,
        staff,
        sections: defaultSections(course.code, staff),
        // The chart runs Careers in spring and Driver Education in fall, so the
        // two share one teacher's cell for the year.
        term: course.code === "CCS100" ? "S" : course.term,
      };
    }),
    placements: defaultPlacements(periodIds),
    snapshots: [],
    meta: { updatedAt: new Date().toISOString(), nextRun: 1, catalogVersion: CATALOG_VERSION },
  };
  const courses = school.courses;
  applyDefaultExclusions(courses);
  return school;
}

/** Course ids of the 36-course demo, used to recognise an untouched old save. */
const DEMO_COURSE_IDS = seeds.map((seed) => seed.id).sort();

/**
 * True when a saved planner is still the untouched example school.
 *
 * Such a save carries no real work — it is what the app used to open with — so
 * it can be replaced by the school catalog. Any added, deleted, or renamed-row
 * change to the id list means a person edited it, and it is left alone.
 */
export function isUntouchedDemo(data: PlannerData): boolean {
  const ids = data.courses.map((course) => course.id).sort();
  return ids.length === DEMO_COURSE_IDS.length && ids.every((id, index) => id === DEMO_COURSE_IDS[index]);
}
