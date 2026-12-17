import type { Course, PlannerData } from "./types";
import { sanitizeCourses } from "./conflicts";
import { COLOR_KEYS, DEPARTMENT_COLORS } from "./types";
import { DEFAULT_EXCLUSION_PAIRS } from "./default-exclusions";

/**
 * The school's shipped course catalog.
 *
 * Each entry is [code, name, department, default eligible grades]. The four
 * "JH/HS" rows that were ambiguous in the source list follow the school's
 * naming convention, confirmed with them: JH = grades 7–8, HS = grades 9–12.
 *
 * Non-student courses (TOSA roles, DEAN, testing support) carry no grades, so
 * they never appear on the grid or in enrolment totals.
 */
type Entry = [code: string, name: string, department: string, grades: number[]];

const ENTRIES: Entry[] = [
  ["SHOP", "Shop Projects", "High School Elective", [9, 10, 11, 12]],
  ["WOOD", "Wood Shop", "High School Elective", [9, 10, 11, 12]],
  ["JHDES", "JH Design", "Junior High Elective", [7, 8]],
  ["EARTH", "Earth Science", "Science", [9]],
  ["SCI7", "Science 7", "Junior High Core", [7]],
  ["SCI8", "Science 8", "Junior High Core", [8]],
  ["ARTS", "Studio Arts", "Art", [9, 10, 11, 12]],
  ["ADVARTS", "Advanced Arts", "Art", [10, 11, 12]],
  ["CERAM", "Ceramics", "Art", [9, 10, 11, 12]],
  ["JHART", "JH Art", "Junior High Elective", [7, 8]],
  ["SPAN1", "Spanish 1", "World Languages", [9]],
  ["SPAN2", "Spanish 2", "World Languages", [10]],
  ["SPANNAT", "Span. Nat. Spk.", "World Languages", [10]],
  ["ENG8", "English 8", "Junior High Core", [8]],
  ["ENG7", "English 7", "Junior High Core", [7]],
  ["HENG910", "Honors Eng. 9/10", "English", [9, 10]],
  ["HENG1112", "Honors Eng. 11/12", "English", [11, 12]],
  ["ENGL85", "ENGL 85", "English", [11, 12]],
  ["ENGL1000", "ENGL C1000", "English", [11, 12]],
  ["SEM", "Senior Seminar", "English", [12]],
  ["WLAB", "Writing Lab", "High School Elective", [9, 10, 11, 12]],
  ["JHREAD", "JH Reading Sup.", "Junior High Elective", [7, 8]],
  ["ENG9", "English 9", "English", [9]],
  ["ENG10", "English 10", "English", [10]],
  ["ENG11", "English 11", "English", [11]],
  ["ENG12", "English 12", "English", [12]],
  ["DRIVER", "Driver Education", "High School Elective", [10]],
  ["CCS100", "CCS100 Careers", "High School Elective", [10]],
  ["HIST7", "History 7", "Junior High Core", [7]],
  ["HIST8", "History 8", "Junior High Core", [8]],
  ["JHELDL", "JH ELD L", "English", [7, 8]],
  ["JHELDH", "JH ELD H", "English", [7, 8]],
  ["HSELDL", "HS ELD L", "English", [9, 10, 11, 12]],
  ["HSELDH", "HS ELD H", "English", [9, 10, 11, 12]],
  ["ETHNIC", "Ethnic Studies", "High School Elective", [9]],
  ["WLECO", "Wildlife Ecology", "High School Elective", [9, 10, 11, 12]],
  ["BIO", "Biology", "Science", [10]],
  ["CHEM", "Chemistry", "Science", [11]],
  ["PHYS", "Physics", "Science", [12]],
  ["HEALTH", "Health", "High School Elective", [9]],
  ["AGMECH", "Ag. Mechanics", "High School Elective", [9, 10, 11, 12]],
  ["AGSCI1", "Ag. Sci. 1", "Science", [9]],
  ["JHAG", "JH Agriculture", "Junior High Elective", [7, 8]],
  ["HSLEAD", "HS Leadership", "High School Elective", [9, 10, 11, 12]],
  ["JHLEAD", "JH Leadership", "Junior High Elective", [7, 8]],
  ["HSMATH", "HS Math Support", "High School Elective", [9, 10, 11, 12]],
  ["ALGSUP", "Algebra Support", "High School Elective", [9]],
  ["GEOSUP", "Geometry Support", "High School Elective", [10]],
  ["MATH7", "Math 7", "Junior High Core", [7]],
  ["MATH8", "Math 8", "Junior High Core", [8]],
  ["BEYOND", "Beyond Numbers", "Junior High Elective", [7, 8]],
  ["MSUP7", "Math Support 7", "Junior High Elective", [7]],
  ["MSUP8", "Math Support 8", "Junior High Elective", [8]],
  ["STATS", "Statistics", "Math", [12]],
  ["GEOM", "Geometry", "Math", [10]],
  ["ALG2", "Algebra 2", "Math", [11]],
  ["ALG1", "Algebra 1", "Math", [9]],
  ["PREALG", "Pre-Algebra", "Math", [9]],
  ["PLANT", "Plant & Animal Sci.", "Science", [12]],
  ["AGBIO", "Ag. Biology", "Science", [10]],
  ["ADVAG", "Adv. Sust. Ag.", "Science", [12]],
  ["AGCHEM", "Ag. Chemistry", "Science", [11]],
  ["AGECON", "Ag. Economics", "High School Elective", [9, 10, 11, 12]],
  ["FFA", "FFA TOSA", "Other (non-student course)", []],
  ["FLOR", "Floriculture", "Art", [9, 10, 11, 12]],
  ["FARM", "Farm to Table", "High School Elective", [9, 10, 11, 12]],
  ["HSENG", "HS English", "English", [9, 10, 11, 12]],
  ["IEP", "IEP TOSA", "Other (non-student course)", []],
  ["HSSKILL", "HS Study Skills", "High School Elective", [9, 10, 11, 12]],
  ["JHSKILL", "JH Study Skills", "Junior High Elective", [7, 8]],
  ["TUTOR", "Tutorial", "High School Elective", [9, 10, 11, 12]],
  ["JHADV", "JH Advisory", "Junior High Elective", [7, 8]],
  ["HSADV", "HS Advisory", "High School Elective", [9, 10, 11, 12]],
  ["ISTEST", "IS/TEST Sup.", "Other (non-student course)", []],
  ["USHIST", "US History", "History", [11]],
  ["WHIST", "World History", "History", [10]],
  ["GOVTECON", "Govt./Econ.", "History", [12]],
  ["GVFIN", "Govt./Finance", "History", [12]],
  ["ELDDE", "ELD/DE TOSA", "Other (non-student course)", []],
  ["DEAN", "DEAN", "Other (non-student course)", []],
  ["PE", "PE", "High School Elective", [9, 10, 11, 12]],
  ["ADTOSA", "AD TOSA", "Other (non-student course)", []],
  ["JHPE", "JH PE", "Junior High Core", [7, 8]],
  // Added after the first release, so PE is split by junior-high year and the
  // JH elective block has a named slot for each grade. Shipped unstaffed and
  // with no classes, like every other row nobody has been assigned yet.
  ["PE7", "PE 7", "Junior High Core", [7]],
  ["PE8", "PE 8", "Junior High Core", [8]],
  ["JHEL7", "JH Elective 7", "Junior High Elective", [7]],
  ["JHEL8", "JH Elective 8", "Junior High Elective", [8]],
  ["TECHENG", "Tech. & Eng.", "High School Elective", [9, 10, 11, 12]],
];

function colorFor(department: string, index: number): string {
  return DEPARTMENT_COLORS[department] ?? COLOR_KEYS[index % COLOR_KEYS.length];
}

/**
 * Build the shipped courses. Period ids come from the planner settings so the
 * catalog only offers columns that actually exist.
 */
/**
 * Ids of the rows the shipped catalog creates.
 *
 * Used to tell an app-supplied course from one a school added, so "clear the
 * defaults" can leave real work alone. The id rule is `c-<lowercased code>`,
 * which `createCatalogCourses` has always used.
 */
export function shippedCourseIds(): Set<string> {
  return new Set(ENTRIES.map(([code]) => `c-${code.toLowerCase()}`));
}

/** Upper-case codes of every course in the shipped catalog. */
export function shippedCourseCodes(): Set<string> {
  return new Set(ENTRIES.map(([code]) => code.trim().toUpperCase()));
}

export function createCatalogCourses(periodIds: string[]): Course[] {
  const courses: Course[] = ENTRIES.map(([code, name, department, grades], index) => ({
    id: `c-${code.toLowerCase()}`,
    code,
    name,
    department,
    color: colorFor(department, index),
    periods: [...periodIds],
    staff: [],
    conflicts: [],
    grades: [...grades],
    // Non-student roles (TOSA, IEP, dean) are not classes. Shipping them with a
    // section would demand staff and periods for something that cannot be
    // scheduled, so they start at zero; raise it if one really runs as a class.
    sections: department === "Other (non-student course)" ? 0 : 1,
    estimates: {},
    pinnedPeriod: null,
    term: "Y",
    shareWith: [],
    notes: "",
  }));

  // No conflict matrix is applied here. The shipped baseline in
  // `default-exclusions.ts` is the school's own preset, not this catalogue's:
  // `applyDefaultExclusions()` adds it only when someone asks for it. A catalog
  // load or upgrade must never quietly constrain a school that is still
  // supplying its conflicts.
  markSemesterCourses(courses);
  return courses;
}

/**
 * The courses the school runs for one semester rather than the whole year, and
 * which semester each sits in.
 *
 * The school named these explicitly during the conflict review: ENGL 85 is fall
 * and ENGL C1000 is spring, so the two occupy one schedule grid between them.
 * A fall and a spring course may share a cell, so an F/S pair can be timetabled
 * into one teacher's column where two year courses could not.
 */
const SEMESTER_CODES: Record<string, "F" | "S"> = {
  GOVTECON: "F",
  GVFIN: "F",
  HEALTH: "F",
  ETHNIC: "F",
  DRIVER: "F",
  CCS100: "F",
  ENGL85: "F",
  ENGL1000: "S",
};

export function markSemesterCourses(courses: Course[]): void {
  for (const course of courses) {
    const term = SEMESTER_CODES[course.code.trim().toUpperCase()];
    if (term) course.term = term;
  }
}

/**
 * Union the shipped exclusion pairs into a course list, by code.
 *
 * Only adds — never removes a conflict someone set themselves — so it is safe
 * to run on an existing planner. Unknown codes are ignored, which keeps a stale
 * pair from breaking a renamed course.
 */
export function applyDefaultExclusions(courses: Course[]): number {
  if (DEFAULT_EXCLUSION_PAIRS.length === 0) return 0;
  const byCode = new Map(courses.map((course) => [course.code.trim().toUpperCase(), course]));
  let added = 0;

  for (const [a, b] of DEFAULT_EXCLUSION_PAIRS) {
    const first = byCode.get(a);
    const second = byCode.get(b);
    if (!first || !second || first.id === second.id) continue;
    if (!first.conflicts.includes(second.id)) {
      first.conflicts.push(second.id);
      added += 1;
    }
    if (!second.conflicts.includes(first.id)) {
      second.conflicts.push(first.id);
      added += 1;
    }
  }
  return added;
}

/**
 * Bring a save up to the shipped catalog: add the courses it is missing, keep
 * everything it already has, and stamp the new version.
 *
 * Matching is by code, so a course the school added by hand under the same code
 * is left alone rather than duplicated. Conflicts on the new rows are wired to
 * existing courses by id, so the grade English blocks connect to the real rows.
 */
export function upgradeCatalogCourses(data: PlannerData): { data: PlannerData; added: Course[] } {
  const periodIds = data.settings.periods.filter((period) => period.enabled).map((period) => period.id);
  const present = new Set(data.courses.map((course) => course.code.trim().toUpperCase()));
  const added = createCatalogCourses(periodIds)
    .filter((course) => !present.has(course.code.trim().toUpperCase()))
    // An upgrade must not impose the shipped baseline matrix on a school that
    // keeps its own, and must not demand a column for a course nobody teaches
    // yet. Both stay at zero until someone assigns staff or adds conflicts.
    .map((course) => ({ ...course, conflicts: [], sections: 0 }));
  return {
    data: {
      ...data,
      courses: added.length ? sanitizeCourses([...data.courses, ...added]) : data.courses,
      meta: { ...data.meta, catalogVersion: CATALOG_VERSION },
    },
    added,
  };
}

/** Bump when the shipped catalog or its default rules change, so old saves can upgrade. */
export const CATALOG_VERSION = 4;

/** Number of courses in the shipped catalog, handy for the UI and tests. */
export const CATALOG_SIZE = ENTRIES.length;

/**
 * How many shipped courses are missing from a planner, matched by code.
 *
 * Used to warn when the open planner is not the shipped school — typically an
 * old 36-course save made by a build that stamped the current catalog version.
 */
export function missingCatalogCount(courses: Course[]): number {
  const present = new Set(courses.map((course) => course.code.trim().toUpperCase()));
  return ENTRIES.reduce((missing, [code]) => (present.has(code.toUpperCase()) ? missing : missing + 1), 0);
}
