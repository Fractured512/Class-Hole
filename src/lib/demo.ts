import type { Course, Period, PlannerData, Snapshot, Teacher } from "./types";
import { COLOR_KEYS, DEPARTMENT_COLORS, type ColorKey } from "./types";
import { generateSchedule } from "./solver";
import { CATALOG_VERSION, createCatalogCourses } from "./catalog";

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
  label: `Period ${index}`,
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
 * The planner a new install starts with: the school's real course catalog, no
 * staff and no placements yet. Teachers and rooms are school-specific, so the
 * first visit is "add your staff", not a pre-built timetable.
 *
 * `createDemoData()` stays available as the small worked example behind
 * "Load the demo school".
 */
export function createSchoolData(): PlannerData {
  const periodIds = periods.filter((period) => period.enabled).map((period) => period.id);
  return {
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
    teachers: [],
    courses: createCatalogCourses(periodIds),
    placements: [],
    snapshots: [],
    meta: { updatedAt: new Date().toISOString(), nextRun: 1, catalogVersion: CATALOG_VERSION },
  };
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
