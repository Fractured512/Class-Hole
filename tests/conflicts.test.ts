import { describe, expect, test } from "bun:test";
import { CATALOG_SIZE, CATALOG_VERSION, createCatalogCourses, upgradeCatalogCourses } from "../src/lib/catalog";
import { createSchoolData } from "../src/lib/demo";
import { applyDefaultExclusions } from "../src/lib/catalog";
import {
  ALLOWED_PAIRS,
  CONFLICT_GROUPS,
  CONFIRMED_CONFLICT_PAIRS,
  STATED_CONFLICTS,
  SUPPORT_COURSES,
  conflictCandidates,
  derivedConflictPairs,
  groupDemand,
  pairIsAllowed,
  pairsInGroup,
  supportPairs,
  unknownGroupCodes,
  wholeListDemand,
} from "../src/lib/default-exclusions";
import {
  allowedPairs,
  conflictDefects,
  conflictPairs,
  coursesConflict,
  dropLooseOverrides,
  pairAllowed,
  sanitizeCourses,
} from "../src/lib/conflicts";
import { addConflictPairsData } from "../src/lib/allowed-pairs";
import { auditSchedule, checkPlacement, prepShortfall, structuralIssues, totalSections } from "../src/lib/rules";
import { conflictGraph, countTimetables, generateSchedule, prepSpread } from "../src/lib/solver";
import { buildStudentRuleModel, cliqueMatchable } from "../src/lib/student-rule";
import { normalizePlannerData } from "../src/lib/storage";
import { NON_STUDENT_DEPARTMENT, oppositeTerms, teachingLimit, termsOverlap } from "../src/lib/types";
import type { Course, PlannerData, Teacher } from "../src/lib/types";

const PERIODS = ["p0", "p1", "p2", "p3", "p4", "p5", "p6"];

function makeCourse(id: string, overrides: Partial<Course> = {}): Course {
  return {
    id,
    code: id.toUpperCase(),
    name: `Course ${id}`,
    department: "Mixed",
    color: "amber",
    periods: [...PERIODS],
    staff: [],
    conflicts: [],
    grades: [7],
    sections: 1,
    estimates: {},
    pinnedPeriod: null,
    term: "Y",
    shareWith: [],
    notes: "",
    ...overrides,
  };
}

function makePlanner(courses: Course[], teachers: Teacher[] = []): PlannerData {
  return {
    version: 2,
    settings: {
      schoolName: "Test",
      schoolYear: "2026–27",
      periods: PERIODS.map((id, index) => ({
        id,
        label: `P${index + 1}`,
        start: "08:00",
        end: "09:00",
        enabled: true,
      })),
      // Solver fixtures focus on conflicts/staff; tests about grade coverage
      // set the grade roster explicitly.
      grades: [],
      minPrepPerTeacher: 0,
      minPrepPerColumn: 0,
      maxPrepPerColumn: 99,
      enrollment: {},
      showEnrollmentTotals: false,
      prepHardColumnCheck: false,
    },
    meta: {
      updatedAt: "2026-01-01T00:00:00.000Z",
      nextRun: 1,
      catalogVersion: 1,
    },
    teachers,
    courses,
    placements: [],
    snapshots: [],
  };
}

/**
 * Independent audit. Deliberately does not reuse the app's rule engine: if both
 * used the same helper, a bug in that helper would look like agreement.
 *
 * The conflict check is the school's student-level rule, written out here from
 * the definition rather than shared with `student-rule.ts`:
 *
 *   for every set of courses that all conflict with one another (a clique of
 *   the conflict graph, opposite terms excepted), a student must be able to
 *   give each course a different column, chosen from the columns where that
 *   course has a section.
 *
 * Maximal cliques are enumerated with Bron–Kerbosch and each clique is tested
 * with its own augmenting-path matching.
 */
function independentAudit(data: PlannerData) {
  const problems: string[] = [];
  const result = generateSchedule(data, 1);
  const courseById = new Map(data.courses.map((course) => [course.id, course]));
  const teacherById = new Map(data.teachers.map((teacher) => [teacher.id, teacher]));
  const limit = new Map(data.teachers.map((teacher) => [teacher.id, teachingLimit(data, teacher.id)]));

  const teacherColumn = new Map<string, string>();
  const courseColumn = new Set<string>();

  for (const placement of result.placements) {
    const course = courseById.get(placement.courseId);
    const teacher = teacherById.get(placement.teacherId);
    if (!course) { problems.push(`placement for unknown course ${placement.courseId}`); continue; }
    if (!teacher) { problems.push(`placement for unknown teacher ${placement.teacherId}`); continue; }

    const allowed = course.pinnedPeriod ? [course.pinnedPeriod] : course.periods;
    if (!allowed.includes(placement.periodId)) problems.push(`${course.code} in disallowed column`);
    if (!course.staff.includes(teacher.id)) problems.push(`${course.code} staffed by ineligible teacher`);
    if (teacher.unavailable.includes(placement.periodId)) problems.push(`${course.code} in unavailable column`);

    const teacherKey = `${teacher.id}@${placement.periodId}`;
    const termHere = teacherColumn.get(teacherKey);
    if (
      termHere &&
      (termHere === "paired" || termHere === "Y" || course.term === "Y" || termHere === course.term)
    ) {
      problems.push(`${teacher.name} double-booked in ${placement.periodId}`);
    }
    teacherColumn.set(teacherKey, termHere === "F" || termHere === "S" ? "paired" : course.term);

    const courseKey = `${course.id}@${placement.periodId}`;
    if (courseColumn.has(courseKey)) problems.push(`${course.code} meets twice in ${placement.periodId}`);
    courseColumn.add(courseKey);
  }

  // Every column a course actually has a section in.
  const columnsOfCourse = new Map<string, Set<string>>();
  for (const placement of result.placements) {
    const set = columnsOfCourse.get(placement.courseId) ?? new Set<string>();
    set.add(placement.periodId);
    columnsOfCourse.set(placement.courseId, set);
  }
  // Active conflict edge: a stated conflict that is not between opposite terms.
  const clash = (a: Course, b: Course) =>
    coursesConflict(a, b) && !oppositeTerms(a.term, b.term);
  const running = data.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0);

  // Maximal cliques of the active conflict graph (Bron–Kerbosch with a pivot).
  const maximalCliques: Course[][] = [];
  const expandClique = (chosen: Course[], options: Course[], excluded: Course[]): void => {
    if (options.length === 0 && excluded.length === 0) {
      if (chosen.length >= 2) maximalCliques.push(chosen);
      return;
    }
    let pivot: Course | null = null;
    let mostNeighbours = -1;
    for (const candidate of [...options, ...excluded]) {
      const count = options.filter((other) => clash(candidate, other)).length;
      if (count > mostNeighbours) {
        mostNeighbours = count;
        pivot = candidate;
      }
    }
    const branch = options.filter((other) => !pivot || !clash(pivot, other));
    let rest = [...options];
    let out = [...excluded];
    for (const node of branch) {
      expandClique(
        [...chosen, node],
        rest.filter((other) => other.id !== node.id && clash(node, other)),
        out.filter((other) => clash(node, other)),
      );
      rest = rest.filter((other) => other.id !== node.id);
      out = [...out, node];
    }
  };
  expandClique([], running, []);

  /** Can the clique's courses be given distinct columns, one each from its own set? */
  const separable = (clique: Course[]): boolean => {
    const holder = new Map<string, number>();
    const columns = clique.map((course) => [...(columnsOfCourse.get(course.id) ?? [])]);
    const assign = (position: number, seen: Set<string>): boolean => {
      for (const column of columns[position]) {
        if (seen.has(column)) continue;
        seen.add(column);
        const other = holder.get(column);
        if (other === undefined || assign(other, seen)) {
          holder.set(column, position);
          return true;
        }
      }
      return false;
    };
    for (let position = 0; position < clique.length; position += 1) {
      if (!assign(position, new Set())) return false;
    }
    return true;
  };
  for (const clique of maximalCliques) {
    if (!separable(clique)) {
      problems.push(`${clique.map((course) => course.code).sort().join(", ")} cannot each get a different column`);
    }
  }

  for (const teacher of data.teachers) {
    const load = result.placements.filter((placement) => placement.teacherId === teacher.id).length;
    if (load > (limit.get(teacher.id) ?? 0)) problems.push(`${teacher.name} over teaching limit`);
  }

  return { result, problems };
}

describe("conflict data is canonical", () => {
  test("one-sided pairs become symmetric", () => {
    const [a, b, c] = sanitizeCourses([makeCourse("a"), makeCourse("b"), makeCourse("c")]);
    const courses = sanitizeCourses([
      makeCourse("a", { conflicts: ["b"] }),
      makeCourse("b"),
      makeCourse("c"),
    ]);
    expect(courses[0].conflicts).toEqual(["b"]);
    expect(courses[1].conflicts).toEqual(["a"]);
    expect(courses[2].conflicts).toEqual([]);
    expect(a.conflicts).toEqual([]);
    expect(b.conflicts).toEqual([]);
    expect(c.conflicts).toEqual([]);
  });

  test("self-conflicts, duplicates and dangling ids are removed", () => {
    const courses = sanitizeCourses([
      makeCourse("a", { conflicts: ["a", "b", "b", "gone"] }),
      makeCourse("b", { conflicts: ["a"] }),
    ]);
    expect(courses[0].conflicts).toEqual(["b"]);
    expect(courses[1].conflicts).toEqual(["a"]);
  });

  test("sanitising is idempotent", () => {
    const once = sanitizeCourses([
      makeCourse("a", { conflicts: ["b", "a", "gone"] }),
      makeCourse("b"),
    ]);
    const twice = sanitizeCourses(once);
    expect(twice.map((course) => course.conflicts)).toEqual(once.map((course) => course.conflicts));
  });

  test("loading a planner repairs a one-way conflict from an old file", () => {
    const base = makePlanner([makeCourse("a", { conflicts: ["b"] }), makeCourse("b")]);
    const loaded = normalizePlannerData(JSON.parse(JSON.stringify(base)) as PlannerData);
    expect(loaded.courses[0].conflicts).toEqual(["b"]);
    expect(loaded.courses[1].conflicts).toEqual(["a"]);
  });

  test("defects are reported for duplicate and blank codes", () => {
    const defects = conflictDefects([
      makeCourse("a", { code: "ENG9" }),
      makeCourse("b", { code: "eng9" }),
      makeCourse("c", { code: "  " }),
    ]);
    const keys = defects.map((defect) => defect.key);
    expect(keys).toContain("dup-code:ENG9");
    expect(keys).toContain("blank-code");
  });
});

describe("the shipped catalog carries no rules on its own", () => {
  const catalog = createCatalogCourses(PERIODS);

  test("every course id and code is unique", () => {
    expect(new Set(catalog.map((course) => course.id)).size).toBe(catalog.length);
    expect(new Set(catalog.map((course) => course.code)).size).toBe(catalog.length);
    expect(conflictDefects(catalog)).toEqual([]);
  });

  test("the catalog rows have no conflicts until the school's list is applied", () => {
    expect(catalog.every((course) => course.conflicts.length === 0)).toBe(true);
    expect(CONFIRMED_CONFLICT_PAIRS.length).toBeGreaterThan(0);
    const applied = catalog.map((course) => ({ ...course, conflicts: [] }));
    // Both sides of every pair are written, hence two increments per pair.
    expect(applyDefaultExclusions(applied)).toBe(CONFIRMED_CONFLICT_PAIRS.length * 2);
    expect(applyDefaultExclusions(applied)).toBe(0);
  });

  test("no course is forced to conflict with itself", () => {
    for (const group of CONFLICT_GROUPS) {
      const codes = group.codes.map((code) => code.trim().toUpperCase());
      // A repeated code would become a self-conflict; the source listed Span.
      // Nat. Spk. twice in one group, so this guards that fix.
      expect(new Set(codes).size).toBe(codes.length);
    }
  });
});

describe("the generator never violates a conflict", () => {
  let seed = 12345;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  function densify(courseCount: number, density: number, teacherCount: number, sections = 1): PlannerData {
    const teachers: Teacher[] = Array.from({ length: teacherCount }, (_, index) => ({
      id: `t${index}`,
      name: `Teacher ${index}`,
      department: "Mixed",
      maxLoad: 40,
      unavailable: random() < 0.2 ? [PERIODS[Math.floor(random() * PERIODS.length)]] : [],
      prepPins: [],
    }));
    const courses = Array.from({ length: courseCount }, (_, index) =>
      makeCourse(`c${index}`, {
        code: `C${index}`,
        staff: teachers.map((teacher) => teacher.id),
        sections,
      }),
    );
    // Planted colouring, so a solution provably exists.
    const colour = courses.map((_, index) => index % PERIODS.length);
    for (let i = 0; i < courses.length; i += 1) {
      for (let j = i + 1; j < courses.length; j += 1) {
        if (colour[i] === colour[j]) continue;
        if (random() < density) {
          courses[i].conflicts.push(courses[j].id);
          courses[j].conflicts.push(courses[i].id);
        }
      }
    }
    return makePlanner(courses, teachers);
  }

  test("dense graphs that are solvable are solved with zero violations", () => {
    for (const density of [0.3, 0.5, 0.7, 0.85]) {
      for (const start of [3, 11]) {
        seed = start;
        const data = densify(35, density, 10);
        const { result, problems } = independentAudit(data);
        expect(problems).toEqual([]);
        expect(result.complete).toBe(true);
        expect(result.placements.length).toBe(35);
      }
    }
  });

  test("multiple sections keep every meeting in its own column", () => {
    // 14 courses across 7 planted column groups = 2 courses x 2 sections = 4
    // meetings per group, inside a 7-column day, so a solution exists.
    seed = 7;
    const { result, problems } = independentAudit(densify(14, 0.25, 20, 2));
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
    expect(result.placements.length).toBe(28);
  });

  test("an over-packed conflict group is reported as impossible, not as a timeout", () => {
    // Eight courses that all conflict with one another, two sections each, in a
    // seven-column day. The second-section rule lets a course's second section
    // sit opposite another course, but a student still needs one distinct
    // column for each course: eight courses cannot share seven columns, and the
    // app must say so rather than imply that searching longer would help. (The
    // old test used four courses x 2 sections in 7 columns; under the school's
    // student-level rule that layout is valid — see Example A below.)
    const courses = Array.from({ length: 8 }, (_, index) =>
      makeCourse(`c${index}`, { staff: [`t${index}`], sections: 2 }),
    );
    for (const course of courses) {
      course.conflicts = courses.filter((other) => other.id !== course.id).map((other) => other.id);
    }
    const teachers: Teacher[] = Array.from({ length: 8 }, (_, index) => ({
      id: `t${index}`,
      name: `T${index}`,
      department: "Mixed",
      maxLoad: 7,
      unavailable: [],
      prepPins: [],
    }));
    const data = makePlanner(courses, teachers);
    expect(structuralIssues(data).some((issue) => issue.kind === "Impossible conflict group")).toBe(true);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
    expect(result.elapsedMs).toBeLessThan(2000);
  });

  test("the shipped catalog schedules cleanly with staff", () => {
    const data = createSchoolData();
    const teacherIds = Array.from({ length: 14 }, (_, index) => `t${index}`);
    data.teachers = teacherIds.map((id) => ({
      id,
      name: id,
      department: "Mixed",
      maxLoad: 7,
      unavailable: [],
      prepPins: [],
    }));
    data.courses = data.courses.map((course) =>
      course.sections > 0 ? { ...course, staff: teacherIds } : course,
    );
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
  });

  test("a hand-made violation is caught, so the audit is not vacuous", () => {
    const data = makePlanner(
      [
        makeCourse("a", { staff: ["t0"], conflicts: ["b"] }),
        makeCourse("b", { staff: ["t1"], conflicts: ["a"] }),
      ],
      [
        { id: "t0", name: "T0", department: "Mixed", maxLoad: 5, unavailable: [], prepPins: [] },
        { id: "t1", name: "T1", department: "Mixed", maxLoad: 5, unavailable: [], prepPins: [] },
      ],
    );
    const placements = [
      { id: "x", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "y", courseId: "b", teacherId: "t1", periodId: "p0", section: 1 },
    ];
    const issues = auditSchedule({ ...data, placements });
    expect(issues.some((issue) => issue.kind === "Column conflict")).toBe(true);
  });

  test("the same course twice in one column is a violation", () => {
    const data = makePlanner(
      [makeCourse("a", { staff: ["t0", "t1"], sections: 2 })],
      [
        { id: "t0", name: "T0", department: "Mixed", maxLoad: 5, unavailable: [], prepPins: [] },
        { id: "t1", name: "T1", department: "Mixed", maxLoad: 5, unavailable: [], prepPins: [] },
      ],
    );
    const placements = [
      { id: "x", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "y", courseId: "a", teacherId: "t1", periodId: "p0", section: 2 },
    ];
    const issues = auditSchedule({ ...data, placements });
    expect(issues.some((issue) => issue.kind === "Course double-booked")).toBe(true);
  });
});

describe("impossible rule sets are proved, not guessed", () => {
  test("a conflict clique larger than the day is reported", () => {
    const courses = Array.from({ length: 9 }, (_, index) => makeCourse(`c${index}`, { staff: ["t0"] }));
    for (const course of courses) {
      course.conflicts = courses.filter((other) => other.id !== course.id).map((other) => other.id);
    }
    const data = makePlanner(courses, [
      { id: "t0", name: "T0", department: "Mixed", maxLoad: 40, unavailable: [], prepPins: [] },
    ]);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(false);
    expect(result.structural.some((issue) => issue.kind === "Impossible conflict group")).toBe(true);
  });

  test("a one-way conflict still counts toward an impossible group", () => {
    const courses = Array.from({ length: 8 }, (_, index) => makeCourse(`c${index}`, { staff: ["t0"] }));
    // Deliberately one-sided, as a hand-edited export might be.
    for (let i = 0; i < courses.length; i += 1) {
      for (let j = i + 1; j < courses.length; j += 1) courses[i].conflicts.push(courses[j].id);
    }
    const data = makePlanner(courses, [
      { id: "t0", name: "T0", department: "Mixed", maxLoad: 40, unavailable: [], prepPins: [] },
    ]);
    expect(structuralIssues(data).some((issue) => issue.kind === "Impossible conflict group")).toBe(true);
  });

  test("more classes than teaching slots is stated immediately", () => {
    const courses = Array.from({ length: 30 }, (_, index) => makeCourse(`c${index}`, { staff: ["t0"] }));
    const data = makePlanner(courses, [
      { id: "t0", name: "T0", department: "Mixed", maxLoad: 6, unavailable: [], prepPins: [] },
    ]);
    const result = generateSchedule(data, 1);
    expect(result.exhausted).toBe(true);
    expect(result.elapsedMs).toBeLessThan(1000);
    const capacity = result.structural.find((issue) => issue.key === "teacher-capacity");
    expect(capacity).toBeDefined();
    expect(capacity!.detail).toContain("6");
  });
});

describe("semester terms and shared columns", () => {
  test("term overlap is exactly what the timetable allows", () => {
    expect(termsOverlap("F", "S")).toBe(false);
    expect(termsOverlap("S", "F")).toBe(false);
    expect(termsOverlap("F", "F")).toBe(true);
    expect(termsOverlap("S", "S")).toBe(true);
    expect(termsOverlap("Y", "F")).toBe(true);
    expect(termsOverlap("Y", "S")).toBe(true);
    expect(termsOverlap("Y", "Y")).toBe(true);
  });

  function staffTeacher(id = "t0", maxLoad = 7): Teacher {
    return { id, name: id.toUpperCase(), department: "Mixed", maxLoad, unavailable: [], prepPins: [] };
  }

  test("a fall and a spring class may share one teacher cell, but not two of the same term", () => {
    const fall = makeCourse("fall", { term: "F", staff: ["t0"] });
    const spring = makeCourse("spring", { term: "S", staff: ["t0"] });
    const year = makeCourse("year", { term: "Y", staff: ["t0"] });
    const data = makePlanner([fall, spring, year], [staffTeacher()]);
    const at = (courseId: string, section = 1) => ({
      id: `p-${courseId}-${section}`,
      courseId,
      teacherId: "t0",
      periodId: "p0",
      section,
    });

    const paired = auditSchedule({ ...data, placements: [at("fall"), at("spring")] });
    expect(paired.filter((issue) => issue.kind === "Teacher double-booked")).toEqual([]);

    const sameTerm = auditSchedule({ ...data, placements: [at("fall")] });
    sameTerm.push(...auditSchedule({ ...data, placements: [at("spring")] }));
    const twoFalls = auditSchedule({
      ...data,
      placements: [at("fall"), { ...at("spring"), id: "p2", courseId: "fall", section: 2 }],
    });
    expect(twoFalls.some((issue) => issue.kind === "Teacher double-booked")).toBe(true);

    const withYear = auditSchedule({ ...data, placements: [at("fall"), at("year")] });
    expect(withYear.some((issue) => issue.kind === "Teacher double-booked")).toBe(true);
  });

  test("the generator pairs fall with spring when a column needs it", () => {
    const year = makeCourse("year", { term: "Y", periods: ["p1"], staff: ["t0"] });
    const fall = makeCourse("fall", { term: "F", periods: ["p0"], staff: ["t0"] });
    const spring = makeCourse("spring", { term: "S", periods: ["p0"], staff: ["t0"] });
    const data = makePlanner([year, fall, spring], [staffTeacher()]);
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
    const shared = result.placements.filter((placement) => placement.periodId === "p0");
    expect(shared).toHaveLength(2);
    expect(new Set(shared.map((placement) => placement.teacherId))).toEqual(new Set(["t0"]));
    expect(new Set(shared.map((placement) => placement.courseId))).toEqual(new Set(["fall", "spring"]));
  });

  test("a year class still cannot share a cell with a semester class", () => {
    const year = makeCourse("year", { term: "Y", periods: ["p0"], staff: ["t0"] });
    const fall = makeCourse("fall", { term: "F", periods: ["p0"], staff: ["t0"] });
    const data = makePlanner([year, fall], [staffTeacher()]);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
  });

  test("courses that must share a column are generated in the same column", () => {
    // Different teachers, because one teacher cannot teach two year courses at once.
    const core = makeCourse("core", { staff: ["t0"], shareWith: ["support"] });
    const support = makeCourse("support", { staff: ["t1"] });
    const data = makePlanner([core, support], [staffTeacher("t0"), staffTeacher("t1")]);
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
    expect(new Set(result.placements.map((placement) => placement.periodId)).size).toBe(1);
  });

  test("the audit reports a scheduled course that is in the wrong column for its partner", () => {
    const core = makeCourse("core", { staff: ["t0"], shareWith: ["support"] });
    const support = makeCourse("support", { staff: ["t0"] });
    const data = makePlanner([core, support], [staffTeacher()]);
    const placements = [
      { id: "a", courseId: "core", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "b", courseId: "support", teacherId: "t0", periodId: "p1", section: 1 },
    ];
    const issues = auditSchedule({ ...data, placements });
    expect(issues.some((issue) => issue.kind === "Shared column")).toBe(true);
  });

  test("two sections opposite two sections let every student take both courses", () => {
    // Biology x2 and Geometry x2 share their two columns rather than excluding
    // each other: section 1 meets in one column, section 2 in the other. Each
    // student takes Biology from one column and Geometry from the other.
    const biology = makeCourse("bio", { sections: 2, staff: ["t0"], shareWith: ["geo"] });
    const geometry = makeCourse("geo", { sections: 2, staff: ["t1"] });
    const data = makePlanner([biology, geometry], [staffTeacher("t0"), staffTeacher("t1")]);
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);

    const columns = (id: string) =>
      result.placements.filter((placement) => placement.courseId === id).map((placement) => placement.periodId);
    const bio = columns("bio");
    const geo = columns("geo");
    expect(bio).toHaveLength(2);
    expect(new Set(bio).size).toBe(2);
    // Same two columns: that is what makes the pairing work.
    expect([...bio].sort()).toEqual([...geo].sort());
    // A derangement exists, so every Biology student has a Geometry section in
    // another column. Two or more sections always admit one.
    expect(bio[0] !== geo[1] && bio[1] !== geo[0]).toBe(true);
  });

  test("sharing a column with one teacher eligible for both is called out, not searched", () => {
    const biology = makeCourse("bio", { sections: 2, staff: ["t0"], shareWith: ["geo"] });
    const geometry = makeCourse("geo", { sections: 2, staff: ["t0"] });
    const issues = structuralIssues(makePlanner([biology, geometry], [staffTeacher("t0")]));
    expect(issues.some((issue) => issue.key.startsWith("share-teacher:"))).toBe(true);

    // An alternative teacher on either course makes it solvable, so no issue.
    const flexible = makeCourse("geo", { sections: 2, staff: ["t0", "t1"] });
    expect(
      structuralIssues(makePlanner([biology, flexible], [staffTeacher("t0"), staffTeacher("t1")])).some((issue) =>
        issue.key.startsWith("share-teacher:"),
      ),
    ).toBe(false);
  });

  test("impossible share rules are stated before any search", () => {
    const repeated = makeCourse("repeated", { sections: 2, staff: ["t0"], shareWith: ["once"] });
    const once = makeCourse("once", { staff: ["t0"] });
    const conflict = makeCourse("conflict", { staff: ["t0"], shareWith: ["other"], conflicts: ["other"] });
    const other = makeCourse("other", { staff: ["t0"], conflicts: ["conflict"] });
    const issues = structuralIssues(
      makePlanner([repeated, once, conflict, other], [staffTeacher()]),
    );
    expect(issues.some((issue) => issue.key.startsWith("share-count:"))).toBe(true);
    expect(issues.some((issue) => issue.key.startsWith("share-conflict:"))).toBe(true);
  });

  test("shared-column links are directional, deduplicated, capped and free of dangling ids", () => {
    const many = Array.from({ length: 12 }, (_, index) => makeCourse(`c${index}`));
    many[0] = { ...many[0], shareWith: ["c1", "c1", "missing", "c0", ...many.slice(1).map((course) => course.id)] };
    const clean = sanitizeCourses(many);
    const first = clean.find((course) => course.id === "c0");
    expect(first?.shareWith).toHaveLength(10);
    expect(first?.shareWith).not.toContain("c0");
    expect(first?.shareWith).not.toContain("missing");
    expect(clean.find((course) => course.id === "c1")?.shareWith).toEqual([]);
    expect(conflictDefects(clean).some((defect) => defect.key.startsWith("share-"))).toBe(false);
  });

  test("a conflicting pair may share a column when the terms are opposite, for one teacher or two", () => {
    const careers = makeCourse("careers", {
      code: "CCS100",
      term: "F",
      staff: ["t0", "t1"],
      conflicts: ["driver"],
    });
    const driver = makeCourse("driver", {
      code: "DRIVER",
      term: "S",
      staff: ["t0", "t1"],
      conflicts: ["careers"],
    });
    const linked = sanitizeCourses([careers, driver]);
    // Conflict is a real, symmetrical rule; the override is about placement.
    expect(coursesConflict(linked[0], linked[1])).toBe(true);

    const data = makePlanner(linked, [staffTeacher("t0"), staffTeacher("t1")]);
    const at = (id: string, teacherId: string, periodId: string) => ({
      id,
      courseId: id,
      teacherId,
      periodId,
      section: 1,
    });

    // One teacher's cell: a fall and a spring class do not meet at the same time.
    const sameCell = auditSchedule({ ...data, placements: [at("careers", "t0", "p0"), at("driver", "t0", "p0")] });
    expect(sameCell.filter((issue) => issue.kind === "Column conflict")).toEqual([]);

    // Two teachers in one column: the school allows opposite terms to share a
    // column when different staff teach them, because the classes never overlap.
    const otherCell = auditSchedule({ ...data, placements: [at("careers", "t0", "p0"), at("driver", "t1", "p0")] });
    expect(otherCell.filter((issue) => issue.kind === "Column conflict")).toEqual([]);

    // Different columns is the ordinary way to satisfy a conflict, no override needed.
    const otherColumn = auditSchedule({ ...data, placements: [at("careers", "t0", "p0"), at("driver", "t0", "p1")] });
    expect(otherColumn.filter((issue) => issue.kind === "Column conflict")).toEqual([]);

    // Matching terms still conflict, even with different staff and different cells.
    const fallA = makeCourse("fa", { term: "F", staff: ["t0"], conflicts: ["fb"] });
    const fallB = makeCourse("fb", { term: "F", staff: ["t1"], conflicts: ["fa"] });
    const falls = auditSchedule({
      ...makePlanner(sanitizeCourses([fallA, fallB]), [staffTeacher("t0"), staffTeacher("t1")]),
      placements: [
        { id: "fa", courseId: "fa", teacherId: "t0", periodId: "p0", section: 1 },
        { id: "fb", courseId: "fb", teacherId: "t1", periodId: "p0", section: 1 },
      ],
    });
    expect(falls.some((issue) => issue.kind === "Column conflict")).toBe(true);
  });

  test("the same terms do not earn the override", () => {
    const fallA = makeCourse("a", { term: "F", staff: ["t0"], conflicts: ["b"] });
    const fallB = makeCourse("b", { term: "F", staff: ["t0"], conflicts: ["a"] });
    const linked = sanitizeCourses([fallA, fallB]);
    const data = makePlanner(linked, [staffTeacher("t0")]);
    const issues = auditSchedule({
      ...data,
      placements: [
        { id: "a", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 },
        { id: "b", courseId: "b", teacherId: "t0", periodId: "p0", section: 1 },
      ],
    });
    expect(issues.some((issue) => issue.kind === "Column conflict")).toBe(true);
    expect(issues.some((issue) => issue.kind === "Teacher double-booked")).toBe(true);
  });

  test("the generator squeezes a conflicting fall/spring pair into one cell when that is the only timetable", () => {
    const careers = makeCourse("careers", { code: "CCS100", term: "F", periods: ["p0"], staff: ["t0"] });
    const driver = makeCourse("driver", { code: "DRIVER", term: "S", periods: ["p0"], staff: ["t0"] });
    const data = makePlanner(sanitizeCourses([careers, driver]), [staffTeacher("t0")]);
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
    expect(result.placements).toHaveLength(2);
    expect(new Set(result.placements.map((placement) => placement.teacherId))).toEqual(new Set(["t0"]));
    expect(new Set(result.placements.map((placement) => placement.periodId))).toEqual(new Set(["p0"]));
  });

  test("the generator lets an opposite-term conflicting pair share a column across two teachers", () => {
    const careers = makeCourse("careers", { term: "F", periods: ["p0"], staff: ["t0"], conflicts: ["driver"] });
    const driver = makeCourse("driver", { term: "S", periods: ["p0"], staff: ["t1"], conflicts: ["careers"] });
    const data = makePlanner(sanitizeCourses([careers, driver]), [staffTeacher("t0"), staffTeacher("t1")]);
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
    expect(new Set(result.placements.map((placement) => placement.periodId))).toEqual(new Set(["p0"]));
    expect(new Set(result.placements.map((placement) => placement.teacherId))).toEqual(new Set(["t0", "t1"]));
  });

  test("two same-term conflicting classes from different teachers cannot share the only column", () => {
    const a = makeCourse("a", { term: "F", periods: ["p0"], staff: ["t0"], conflicts: ["b"] });
    const b = makeCourse("b", { term: "F", periods: ["p0"], staff: ["t1"], conflicts: ["a"] });
    const data = makePlanner(sanitizeCourses([a, b]), [staffTeacher("t0"), staffTeacher("t1")]);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
  });

  test("old saves pick up year terms and empty share lists", () => {
    const legacy = makePlanner([makeCourse("a")], [staffTeacher()]);
    const raw = JSON.parse(JSON.stringify(legacy));
    delete raw.courses[0].term;
    delete raw.courses[0].shareWith;
    const restored = normalizePlannerData(raw);
    expect(restored?.courses[0]?.term).toBe("Y");
    expect(restored?.courses[0]?.shareWith).toEqual([]);
  });
});

describe("grid locks", () => {
  function staffTeacher(id = "t0", maxLoad = 7): Teacher {
    return { id, name: id.toUpperCase(), department: "Mixed", maxLoad, unavailable: [], prepPins: [] };
  }

  test("a locked class keeps its teacher and column through a rebuild", () => {
    const a = makeCourse("a", { staff: ["t0"], periods: ["p0", "p1", "p2"] });
    const b = makeCourse("b", { staff: ["t0"], periods: ["p0", "p1", "p2"] });
    const data = makePlanner([a, b], [staffTeacher()]);
    const locked = { id: "kept", courseId: "a", teacherId: "t0", periodId: "p2", section: 1, locked: true };
    const result = generateSchedule({ ...data, placements: [locked] }, 3);
    expect(result.complete).toBe(true);
    expect(result.lockedCount).toBe(1);
    const kept = result.placements.find((placement) => placement.courseId === "a");
    expect(kept?.periodId).toBe("p2");
    expect(kept?.teacherId).toBe("t0");
    expect(kept?.id).toBe("kept");
    expect(result.placements.find((placement) => placement.courseId === "b")?.periodId).not.toBe("p2");
  });

  test("unlocked placements move freely, so the same school rebuilds differently", () => {
    const a = makeCourse("a", { staff: ["t0"], periods: ["p0", "p1"] });
    const data = makePlanner([a], [staffTeacher()]);
    const unlocked = { id: "free", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 };
    const result = generateSchedule({ ...data, placements: [unlocked] }, 1);
    expect(result.lockedCount).toBe(0);
    expect(result.placements[0]?.id).not.toBe("free");
  });

  test("a locked class is never handed to an ineligible teacher", () => {
    const a = makeCourse("a", { staff: ["t0"], periods: ["p0"] });
    const data = makePlanner([a], [staffTeacher("t0"), staffTeacher("t1")]);
    const wrong = { id: "bad", courseId: "a", teacherId: "t1", periodId: "p0", section: 1, locked: true };
    const result = generateSchedule({ ...data, placements: [wrong] }, 1);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
    expect(result.structural.some((issue) => issue.kind === "Staff rule")).toBe(true);
    // The lock is reported, not silently repaired.
    expect(result.placements[0]?.teacherId).toBe("t1");
  });

  test("two locked classes that cannot share a cell are reported, not moved", () => {
    const a = makeCourse("a", { term: "F", staff: ["t0"], periods: ["p0"] });
    const b = makeCourse("b", { term: "F", staff: ["t0"], periods: ["p0"] });
    const data = makePlanner([a, b], [staffTeacher()]);
    const placements = [
      { id: "l1", courseId: "a", teacherId: "t0", periodId: "p0", section: 1, locked: true },
      { id: "l2", courseId: "b", teacherId: "t0", periodId: "p0", section: 1, locked: true },
    ];
    const result = generateSchedule({ ...data, placements }, 1);
    expect(result.complete).toBe(false);
    expect(result.structural.some((issue) => issue.kind === "Teacher double-booked")).toBe(true);
    expect(result.placements).toHaveLength(2);
  });

  test("a locked fall class and a locked spring class may share one cell", () => {
    const fall = makeCourse("fall", { term: "F", staff: ["t0"], periods: ["p0"] });
    const spring = makeCourse("spring", { term: "S", staff: ["t0"], periods: ["p0"] });
    const data = makePlanner([fall, spring], [staffTeacher()]);
    const placements = [
      { id: "f", courseId: "fall", teacherId: "t0", periodId: "p0", section: 1, locked: true },
      { id: "s", courseId: "spring", teacherId: "t0", periodId: "p0", section: 1, locked: true },
    ];
    const result = generateSchedule({ ...data, placements }, 1);
    expect(result.complete).toBe(true);
    expect(result.lockedCount).toBe(2);
    expect(result.structural).toEqual([]);
  });

  test("old saves gain unlocked placements", () => {
    const legacy = makePlanner([makeCourse("a")], [staffTeacher()]);
    const raw = JSON.parse(JSON.stringify(legacy));
    raw.placements = [{ id: "p", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 }];
    const restored = normalizePlannerData(raw);
    expect(restored?.placements[0]?.locked).toBe(false);
  });
});

describe("HS ELD in the shipped catalog", () => {
  const catalog = createCatalogCourses(PERIODS);
  // These assertions describe the school's conflict list, so apply it first.
  applyDefaultExclusions(catalog);
  const byCode = (code: string) => catalog.find((course) => course.code === code)!;

  test("both levels exist as English courses for grades 9 to 12", () => {
    for (const [code, name] of [
      ["HSELDL", "HS ELD L"],
      ["HSELDH", "HS ELD H"],
    ]) {
      const course = byCode(code);
      expect(course).toBeDefined();
      expect(course.name).toBe(name);
      expect(course.department).toBe("English");
      expect(course.grades).toEqual([9, 10, 11, 12]);
      expect(course.sections).toBe(1);
      expect(course.term).toBe("Y");
    }
    expect(CATALOG_SIZE).toBe(catalog.length);
  });

  /*
   * Groups 8 and 11 put each ELD level beside every grade's English, maths and
   * history, so under "these courses may not share a column" each of those is a
   * conflict in both directions.
   */
  test("ELD conflicts with every English class on its group, and the pair is reciprocal", () => {
    for (const [eld, group] of [
      ["HSELDL", "Group 8"],
      ["HSELDH", "Group 11"],
    ] as const) {
      const codes = CONFLICT_GROUPS.find((item) => item.label === group)!.codes;
      for (const english of ["ENG9", "ENG10", "ENG11", "ENG12"]) {
        expect(codes).toContain(english);
        expect(coursesConflict(byCode(eld), byCode(english))).toBe(true);
      }
      for (const other of ["ALG1", "GEOM", "WHIST", "USHIST", "GVFIN"]) {
        expect(coursesConflict(byCode(eld), byCode(other))).toBe(true);
      }
    }
  });

  test("the two ELD levels are alternatives, not a clash", () => {
    expect(coursesConflict(byCode("HSELDL"), byCode("HSELDH"))).toBe(false);
    // Junior-high ELD is a different programme and may run alongside high-school ELD.
    expect(coursesConflict(byCode("HSELDL"), byCode("JHELDL"))).toBe(false);
  });

  test("a save made before this catalog gains exactly the two rows, edits intact", () => {
    const before = createSchoolData();
    const legacy = {
      ...before,
      // A pre-catalog save had no conflict matrix yet.
      courses: before.courses
        .filter((course) => course.code !== "HSELDL" && course.code !== "HSELDH")
        .map((course) =>
          course.code === "ENG9"
            ? { ...course, name: "English 9 (room 4)", conflicts: [] }
            : { ...course, conflicts: [] },
        ),
      meta: { ...before.meta, catalogVersion: 1 },
    };
    const upgraded = upgradeCatalogCourses(legacy);
    expect(upgraded.added.map((course) => course.code).sort()).toEqual(["HSELDH", "HSELDL"]);
    expect(upgraded.data.meta.catalogVersion).toBe(CATALOG_VERSION);
    expect(upgraded.data.courses.find((course) => course.code === "ENG9")?.name).toBe("English 9 (room 4)");
    // An upgrade adds the rows without imposing a conflict matrix or a class.
    const eld = upgraded.data.courses.find((course) => course.code === "HSELDL")!;
    const alg1 = upgraded.data.courses.find((course) => course.code === "ALG1")!;
    expect(eld.conflicts).toEqual([]);
    expect(eld.sections).toBe(0);
    expect(alg1.conflicts.some((id) => id === eld.id)).toBe(false);

    // Running it again is a no-op.
    const again = upgradeCatalogCourses(upgraded.data);
    expect(again.added).toEqual([]);
    expect(again.data.courses).toHaveLength(upgraded.data.courses.length);
  });

  test("a hand-written course with the same code is not duplicated", () => {
    const before = createSchoolData();
    const legacy = {
      ...before,
      courses: before.courses
        .filter((course) => course.code !== "HSELDH")
        .map((course) =>
          course.code === "HSELDL" ? { ...course, name: "Our own ELD L" } : course,
        ),
      meta: { ...before.meta, catalogVersion: 1 },
    };
    const upgraded = upgradeCatalogCourses(legacy);
    expect(upgraded.added.map((course) => course.code)).toEqual(["HSELDH"]);
    expect(upgraded.data.courses.filter((course) => course.code === "HSELDL")).toHaveLength(1);
    expect(upgraded.data.courses.find((course) => course.code === "HSELDL")?.name).toBe("Our own ELD L");
  });
});

describe("counting possible layouts", () => {
  const teacher = (id = "t0"): Teacher => ({
    id,
    name: id.toUpperCase(),
    department: "Mixed",
    maxLoad: 30,
    unavailable: [],
    prepPins: [],
  });
  const threeColumnCourse = (id: string, overrides: Partial<Course> = {}) =>
    makeCourse(id, { periods: ["p0", "p1", "p2"], staff: ["t0"], ...overrides });

  test("one class in three allowed columns is three layouts", () => {
    const data = makePlanner([threeColumnCourse("a")], [teacher()]);
    const count = countTimetables(data);
    expect(count.exact).toBe(3);
    expect(count.capped).toBe(false);
    expect(count.timedOut).toBe(false);
    expect(count.upperBound).toBe(3n);
  });

  test("two conflicting classes double the count, because they may swap", () => {
    const a = threeColumnCourse("a");
    const b = threeColumnCourse("b", { conflicts: [a.id] });
    a.conflicts = [b.id];
    const data = makePlanner([a, b], [teacher()]);
    const count = countTimetables(data);
    expect(count.exact).toBe(6);
    expect(generateSchedule(data, 1).complete).toBe(true);
  });

  test("a second meeting of one course never repeats a column", () => {
    const course = threeColumnCourse("a", { sections: 2 });
    const data = makePlanner([course], [teacher()]);
    const count = countTimetables(data);
    // Three choices for the first meeting, two for the second, order irrelevant.
    expect(count.exact).toBe(3);
  });

  test("a locked class multiplies the count down to the remaining choices", () => {
    const a = threeColumnCourse("a");
    const b = threeColumnCourse("b");
    const data = makePlanner([a, b], [teacher()]);
    expect(countTimetables(data).exact).toBe(6);
    const locked = {
      ...data,
      placements: [{ id: "keep", courseId: "a", teacherId: "t0", periodId: "p2", section: 1, locked: true }],
    };
    expect(countTimetables(locked).exact).toBe(2);
  });

  test("the count stops at the cap instead of pretending to be exact", () => {
    const a = threeColumnCourse("a");
    const b = threeColumnCourse("b");
    const data = makePlanner([a, b], [teacher()]);
    const count = countTimetables(data, { cap: 2 });
    expect(count.capped).toBe(true);
    expect(count.exact).toBeNull();
    expect(count.counted).toBe(2);
    expect(count.upperBound).toBe(9n);
  });

  test("nothing can fit, so the count is a proven zero", () => {
    const a = makeCourse("a", { term: "F", periods: ["p0"], staff: ["t0"] });
    const b = makeCourse("b", { term: "F", periods: ["p0"], staff: ["t0"] });
    const data = makePlanner([a, b], [teacher()]);
    const count = countTimetables(data);
    expect(count.exact).toBe(0);
    expect(generateSchedule(data, 1).complete).toBe(false);
  });

  test("counting does not depend on the random seed the builder used", () => {
    const a = threeColumnCourse("a");
    const b = threeColumnCourse("b");
    const c = threeColumnCourse("c");
    c.conflicts = [a.id];
    a.conflicts = [c.id];
    const data = makePlanner([a, b, c], [teacher()]);
    const first = countTimetables(data).exact;
    const second = countTimetables(data).exact;
    expect(first).toBe(second);
    expect(first).toBeGreaterThan(0);
  });

  test("two year-long classes cannot share the only column, so the count is zero", () => {
    // Two classes, one teacher, one column: nothing may share a cell.
    const a = makeCourse("a", { periods: ["p0"], staff: ["t0"] });
    const b = makeCourse("b", { periods: ["p0"], staff: ["t0"] });
    const data = makePlanner([a, b], [teacher()]);
    const count = countTimetables(data);
    expect(count.exact).toBe(0);
    expect(count.elapsedMs).toBeLessThan(100);
  });
});

describe("conflict overrides", () => {
  /** Real Teacher records, re-keyed to t0/t1/t2 so the fixtures stay short. */
  const staff = (index: number): Teacher => {
    const base = createSchoolData().teachers[index];
    return { ...base, id: `t${index}`, maxLoad: 7, unavailable: [], prepPins: [] };
  };
  const threeStaff = () => [staff(0), staff(1), staff(2)];

  test("an overridden pair may share a column; the conflict is still recorded", () => {
    const bio = makeCourse("bio", { staff: ["t0"], conflicts: ["geo"] });
    const geo = makeCourse("geo", { staff: ["t1"], conflicts: ["bio"] });
    const open = makePlanner([bio, geo], threeStaff());
    const pair = [
      { id: "a", courseId: "bio", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "b", courseId: "geo", teacherId: "t1", periodId: "p0", section: 1 },
    ];
    expect(auditSchedule({ ...open, placements: pair }).some((i) => i.kind === "Column conflict")).toBe(true);

    // Setting one side is enough; `sanitizeCourses` mirrors the exception.
    const allowed = {
      ...open,
      courses: sanitizeCourses([{ ...bio, allowedWith: ["geo"] }, geo]),
    };
    expect(allowed.courses[0].allowedWith).toEqual(["geo"]);
    expect(auditSchedule({ ...allowed, placements: pair }).some((i) => i.kind === "Column conflict")).toBe(false);
    // Still a conflict, so the exception stays visible and reversible.
    expect(allowed.courses[0].conflicts).toContain("geo");
    expect(pairAllowed(allowed.courses[0], allowed.courses[1])).toBe(true);
  });

  /**
   * The search must never spend an exception on its own initiative: a school's
   * reasons for wanting two courses side by side are not in this program. A
   * person pins that decision by locking a class on each side.
   */
  test("a loose override is not capacity for the search", () => {
    const a = makeCourse("a", { staff: ["t0"], conflicts: ["b", "c"] });
    const b = makeCourse("b", { staff: ["t1"], conflicts: ["a", "c"] });
    const c = makeCourse("c", { staff: ["t2"], conflicts: ["a", "b"] });
    const base = makePlanner([a, b, c], threeStaff());
    const twoColumns = {
      ...base,
      settings: {
        ...base.settings,
        periods: base.settings.periods.map((period, index) => ({ ...period, enabled: index < 2 })),
      },
    };
    const eased = {
      ...twoColumns,
      courses: sanitizeCourses(
        twoColumns.courses.map((course) => (course.id === "a" ? { ...course, allowedWith: ["b"] } : course)),
      ),
    };

    // The graph still carries the edge, so the count and the build agree.
    expect(conflictGraph(eased).get("a")?.has("b")).toBe(true);
    expect(structuralIssues(eased).some((i) => i.kind === "Impossible conflict group")).toBe(true);
    expect(generateSchedule(eased, 1).complete).toBe(false);
  });

  test("locking both sides is what lets the search use the override", () => {
    const a = makeCourse("a", { staff: ["t0"], conflicts: ["b", "c"] });
    const b = makeCourse("b", { staff: ["t1"], conflicts: ["a", "c"] });
    const c = makeCourse("c", { staff: ["t2"], conflicts: ["a", "b"] });
    const base = makePlanner([a, b, c], threeStaff());
    const twoColumns = {
      ...base,
      settings: {
        ...base.settings,
        periods: base.settings.periods.map((period, index) => ({ ...period, enabled: index < 2 })),
      },
    };
    const pinned = {
      ...twoColumns,
      courses: sanitizeCourses(
        twoColumns.courses.map((course) =>
          course.id === "a" ? { ...course, allowedWith: ["b"] } : course.id === "b" ? { ...course, allowedWith: ["a"] } : course,
        ),
      ),
      placements: [
        { id: "pa", courseId: "a", teacherId: "t0", periodId: "p0", section: 1, locked: true },
        { id: "pb", courseId: "b", teacherId: "t1", periodId: "p0", section: 1, locked: true },
      ],
    };

    expect(conflictGraph(pinned).get("a")?.has("b")).toBe(false);
    expect(structuralIssues(pinned).some((i) => i.kind === "Impossible conflict group")).toBe(false);
    const result = generateSchedule(pinned, 1);
    expect(result.complete).toBe(true);
    expect(result.placements.find((p) => p.courseId === "c")?.periodId).toBe("p1");
  });

  test("an override lasts one build unless both courses are locked", () => {
    const bio = makeCourse("bio", { staff: ["t0"], conflicts: ["geo"], allowedWith: ["geo"] });
    const geo = makeCourse("geo", { staff: ["t1"], conflicts: ["bio"], allowedWith: ["bio"] });
    const open = makePlanner([bio, geo], threeStaff());
    expect(open.courses[0].allowedWith).toEqual(["geo"]);

    // No locks: the next build starts without the exception.
    const loose = dropLooseOverrides(open);
    expect(loose.courses[0].allowedWith).toEqual([]);
    expect(loose.courses[1].allowedWith).toEqual([]);

    // A lock on one side is not enough: the other class can still move away.
    const halfLocked = {
      ...open,
      placements: [{ id: "a", courseId: "bio", teacherId: "t0", periodId: "p0", section: 1, locked: true }],
    };
    expect(dropLooseOverrides(halfLocked).courses[0].allowedWith).toEqual([]);

    // Both locked: the arrangement is pinned, so the override survives.
    const bothLocked = {
      ...open,
      placements: [
        { id: "a", courseId: "bio", teacherId: "t0", periodId: "p0", section: 1, locked: true },
        { id: "b", courseId: "geo", teacherId: "t1", periodId: "p0", section: 1, locked: true },
      ],
    };
    expect(dropLooseOverrides(bothLocked).courses[0].allowedWith).toEqual(["geo"]);
    expect(dropLooseOverrides(bothLocked).courses[1].allowedWith).toEqual(["bio"]);
  });

  test("an override never puts two classes in one teacher's cell", () => {
    const bio = makeCourse("bio", { staff: ["t0"], conflicts: ["geo"], allowedWith: ["geo"] });
    const geo = makeCourse("geo", { staff: ["t0"], conflicts: ["bio"], allowedWith: ["bio"] });
    const open = makePlanner([bio, geo], threeStaff());
    const placed = {
      ...open,
      placements: [{ id: "a", courseId: "bio", teacherId: "t0", periodId: "p0", section: 1 }],
    };

    // Same column, same teacher, both year courses: still a double booking.
    const issues = checkPlacement(placed, { courseId: "geo", teacherId: "t0", periodId: "p0", section: 1 });
    const busy = issues.find((issue) => issue.kind === "Teacher double-booked");
    expect(busy).toBeDefined();
    // The message must not read as if the override permits it.
    expect(busy?.detail).toContain("share a column, not one teacher's cell");

    // A different teacher in the same column is exactly what the override allows.
    expect(
      checkPlacement(placed, { courseId: "geo", teacherId: "t1", periodId: "p0", section: 1 }).some(
        (issue) => issue.kind === "Column conflict",
      ),
    ).toBe(false);
  });

  test("a column conflict message points at the override", () => {
    const bio = makeCourse("bio", { staff: ["t0"], conflicts: ["geo"] });
    const geo = makeCourse("geo", { staff: ["t1"], conflicts: ["bio"] });
    const open = makePlanner([bio, geo], threeStaff());
    const placed = {
      ...open,
      placements: [{ id: "a", courseId: "bio", teacherId: "t0", periodId: "p0", section: 1 }],
    };
    const conflict = checkPlacement(placed, {
      courseId: "geo",
      teacherId: "t1",
      periodId: "p0",
      section: 1,
    }).find((issue) => issue.kind === "Column conflict");
    expect(conflict?.detail).toContain("override");
  });

  test("an allow for a pair that is not a conflict is discarded", () => {
    const a = makeCourse("a", { staff: ["t0"] });
    const b = makeCourse("b", { staff: ["t0"] });
    const [first] = sanitizeCourses([{ ...a, allowedWith: ["b", "missing", "a"] }, b]);
    expect(first.allowedWith).toEqual([]);
    expect(allowedPairs([first, b])).toEqual([]);
  });
});

describe("the student-level conflict rule", () => {
  const staffFor = (count: number): Teacher[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `t${index}`,
      name: `T${index}`,
      department: "Mixed",
      maxLoad: 7,
      unavailable: [],
      prepPins: [],
    }));
  const onlyColumns = (data: PlannerData, count: number): PlannerData => ({
    ...data,
    settings: {
      ...data.settings,
      periods: data.settings.periods.map((period, index) => ({ ...period, enabled: index < count })),
    },
  });
  const cliqueOf = (names: string[], sections: Record<string, number>, staff: string[]): Course[] => {
    const courses = names.map((name) => makeCourse(name, { staff, sections: sections[name] ?? 1 }));
    for (const course of courses) {
      course.conflicts = courses.filter((other) => other.id !== course.id).map((other) => other.id);
    }
    return courses;
  };

  test("Example B passes the old pairwise test but fails the student-level rule", () => {
    /*
     * GEOM and GEOSUP run two sections each; BIO and ENG10 run one. Put GEOM §1,
     * GEOSUP §1 and BIO in P1 and GEOM §2, GEOSUP §2 and ENG10 in P2. Every
     * conflicting pair is split across the two columns (pairwise passes), yet a
     * student taking all four has only two columns for four classes.
     */
    const teachers = staffFor(6);
    const courses = cliqueOf(
      ["geom", "geosup", "bio", "eng10"],
      { geom: 2, geosup: 2 },
      teachers.map((teacher) => teacher.id),
    );
    const twoColumns = onlyColumns(makePlanner(courses, teachers), 2);

    // Room for everyone: the conflict rule is the only obstacle.
    const issues = structuralIssues(twoColumns);
    expect(issues.some((issue) => issue.key === "teacher-capacity")).toBe(false);
    expect(issues.some((issue) => issue.kind === "Impossible conflict group")).toBe(true);
    const result = generateSchedule(twoColumns, 1);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);

    // The audit rejects the crammed layout itself.
    const crowded = [
      { id: "g1", courseId: "geom", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "s1", courseId: "geosup", teacherId: "t1", periodId: "p0", section: 1 },
      { id: "b1", courseId: "bio", teacherId: "t2", periodId: "p0", section: 1 },
      { id: "g2", courseId: "geom", teacherId: "t0", periodId: "p1", section: 2 },
      { id: "s2", courseId: "geosup", teacherId: "t1", periodId: "p1", section: 2 },
      { id: "e1", courseId: "eng10", teacherId: "t3", periodId: "p1", section: 1 },
    ];
    const audited = auditSchedule({ ...twoColumns, placements: crowded });
    expect(audited.some((issue) => issue.kind === "Column conflict")).toBe(true);
  });

  test("Example A: seven columns let the whole clique each keep a column of its own", () => {
    /*
     * Seven mutually conflicting courses in seven columns, two of them running
     * two sections: Geometry and Geometry Support. Under the old rule "no
     * section of A in a column with any section of B" nine meetings in seven
     * columns was impossible. Under the school's rule each course keeps one
     * column a student can take it in, and the second section of a two-section
     * course sits opposite another course. This is Group 3's shape.
     */
    const teachers = staffFor(7);
    const courses = cliqueOf(
      ["geom", "geosup", "span2", "bio", "eng10", "whist", "driver"],
      { geom: 2, geosup: 2 },
      teachers.map((teacher) => teacher.id),
    );
    const data = makePlanner(courses, teachers);
    const { result, problems } = independentAudit(data);
    expect(problems).toEqual([]);
    expect(result.complete).toBe(true);
    expect(result.placements).toHaveLength(9);
    // A course's own sections still never share a column.
    for (const course of courses) {
      const columns = result.placements
        .filter((placement) => placement.courseId === course.id)
        .map((placement) => placement.periodId);
      expect(columns).toHaveLength(Math.floor(course.sections));
      expect(new Set(columns).size).toBe(columns.length);
    }
  });

  test("conflicting courses with enough columns may share a column, and the audit accepts it", () => {
    // Two conflicting two-section courses may run opposite each other: section 1
    // of each in P1, section 2 of each in P2. A student takes A in P1 and B in
    // P2, or the reverse.
    const teachers = staffFor(2);
    const courses = cliqueOf(["a", "b"], { a: 2, b: 2 }, teachers.map((teacher) => teacher.id));
    const data = onlyColumns(makePlanner(courses, teachers), 2);
    const placements = [
      { id: "a1", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "b1", courseId: "b", teacherId: "t1", periodId: "p0", section: 1 },
      { id: "a2", courseId: "a", teacherId: "t0", periodId: "p1", section: 2 },
      { id: "b2", courseId: "b", teacherId: "t1", periodId: "p1", section: 2 },
    ];
    expect(auditSchedule({ ...data, placements }).some((issue) => issue.kind === "Column conflict")).toBe(false);
    // But with one section each they may not: there is no second section to sit
    // opposite, so a student could not take both.
    const single = onlyColumns(makePlanner(cliqueOf(["a", "b"], {}, teachers.map((teacher) => teacher.id)), teachers), 2);
    const crowded = [
      { id: "a1", courseId: "a", teacherId: "t0", periodId: "p0", section: 1 },
      { id: "b1", courseId: "b", teacherId: "t1", periodId: "p0", section: 1 },
    ];
    expect(auditSchedule({ ...single, placements: crowded }).some((issue) => issue.kind === "Column conflict")).toBe(true);
  });

  test("the matching helper agrees with the examples", () => {
    // GEOM {1,2}, GEOSUP {1,2}, BIO {1}, ENG10 {2}: pairwise split, no matching.
    const model = buildStudentRuleModel(["geom", "geosup", "bio", "eng10"], () => true);
    expect(model.cliques).toHaveLength(1);
    const exampleB = [0b11, 0b11, 0b01, 0b10];
    expect(cliqueMatchable([0, 1, 2, 3], exampleB)).toBe(false);
    // Seven columns, each course given two: a matching exists.
    expect(cliqueMatchable([0, 1, 2, 3], [0b11, 0b110, 0b1100, 0b1000])).toBe(true);
    // One course with no column at all fails even a pair.
    expect(cliqueMatchable([0, 1], [0b1, 0b0])).toBe(false);
  });
});

describe("the default school's timetable", () => {
  const data = createSchoolData();
  const byId = new Map(data.courses.map((course) => [course.id, course]));

  test("every teacher carries at most six classes", () => {
    for (const teacher of data.teachers) {
      const mine = data.placements.filter((placement) => placement.teacherId === teacher.id);
      expect(mine.length).toBeLessThanOrEqual(6);
    }
  });

  test("the charted section counts are shipped as written", () => {
    const code = (id: string) => byId.get(id)?.code;
    const sections: Record<string, number> = {};
    for (const placement of data.placements) {
      const key = code(placement.courseId) ?? placement.courseId;
      sections[key] = (sections[key] ?? 0) + 1;
    }
    expect(sections.WOOD).toBe(4);
    expect(sections.ARTS).toBe(3);
    expect(sections.PE).toBe(3);
    expect(sections.JHPE).toBe(2);
    expect(sections.GEOM).toBe(2);
    expect(sections.GEOSUP).toBe(2);
    // One course named under several teachers is still one meeting.
    expect(sections.HSMATH).toBe(1);
    expect(sections.HSELDH).toBe(1);
  });

  test("ships with the 181 default conflicts and no rule breaks", () => {
    expect(conflictPairs(data.courses)).toHaveLength(CONFIRMED_CONFLICT_PAIRS.length);
    expect(data.courses.some((course) => course.conflicts.length > 0)).toBe(true);
    expect(structuralIssues(data)).toEqual([]);
    expect(auditSchedule(data)).toEqual([]);
    expect(data.placements.length).toBe(
      data.courses.reduce((sum, course) => sum + course.sections, 0),
    );
  });

  test("each duty role holds one nominal meeting with no grade attached", () => {
    for (const code of ["ISTEST", "DEAN", "ELDDE", "ADTOSA", "IEP"]) {
      const course = data.courses.find((item) => item.code === code)!;
      expect(course.department).toBe(NON_STUDENT_DEPARTMENT);
      expect(course.sections).toBe(1);
      // No grade is invented for a duty block: it is staff time, not a class.
      expect(course.grades).toEqual([]);
      expect(data.placements.filter((placement) => placement.courseId === course.id).length).toBe(1);
    }
  });

  test("PREP tiles are presentational and never a placement", () => {
    expect(data.courses.some((course) => course.code === "PREP" || course.name.trim().toUpperCase() === "PREP")).toBe(false);
    // Every placement points at a real catalog course, so an empty cell is the
    // only thing the grid can draw a PREP tile from.
    expect(data.placements.every((placement) => byId.has(placement.courseId))).toBe(true);
    expect(data.placements.length).toBe(data.courses.reduce((sum, course) => sum + course.sections, 0));
  });

  test("rebuilding the default keeps a complete timetable", () => {
    const result = generateSchedule({ ...data, placements: [] }, 5);
    expect(result.complete).toBe(true);
    expect(result.structural).toEqual([]);
    expect(result.placements.every((placement) => placement.teacherId !== "")).toBe(true);
  });
});

/**
 * The audit is what the green badge reads. These are the ways a grid can be
 * wrong while every single cell looks legal, so each one must be reported.
 */
describe("whole-grid audit", () => {
  test("a class pointing at a deleted course is reported", () => {
    const data = createSchoolData();
    const issues = auditSchedule({
      ...data,
      placements: [
        ...data.placements,
        { id: "ghost", courseId: "c-gone", teacherId: "t-shop", periodId: "p4", section: 1 },
      ],
    });
    expect(issues.some((issue) => issue.kind === "Unknown reference")).toBe(true);
  });

  test("a class pointing at a deleted teacher or period is reported", () => {
    const data = createSchoolData();
    const ghostTeacher = auditSchedule({
      ...data,
      placements: [
        ...data.placements,
        { id: "g1", courseId: "c-shop", teacherId: "t-gone", periodId: "p4", section: 1 },
      ],
    });
    expect(ghostTeacher.some((issue) => issue.kind === "Unknown reference")).toBe(true);

    const ghostPeriod = auditSchedule({
      ...data,
      placements: [
        ...data.placements,
        { id: "g2", courseId: "c-shop", teacherId: "t-shop", periodId: "p99", section: 1 },
      ],
    });
    expect(ghostPeriod.some((issue) => issue.kind === "Unknown reference")).toBe(true);
  });

  test("lowering a teacher's max load flags the existing grid", () => {
    const data = createSchoolData();
    expect(auditSchedule(data)).toHaveLength(0);
    const lowered = {
      ...data,
      teachers: data.teachers.map((teacher) => (teacher.id === "t-shop" ? { ...teacher, maxLoad: 3 } : teacher)),
    };
    const issues = auditSchedule(lowered);
    expect(issues.some((issue) => issue.kind === "Teacher overloaded")).toBe(true);
  });

  test("more classes placed than the course meets is reported", () => {
    const data = createSchoolData();
    const trimmed = {
      ...data,
      courses: data.courses.map((course) => (course.id === "c-wood" ? { ...course, sections: 1 } : course)),
    };
    const issues = auditSchedule(trimmed);
    expect(issues.some((issue) => issue.kind === "Extra meetings")).toBe(true);
  });

  test("a complete grid with an uncovered grade is reported", () => {
    const staff = [createSchoolData().teachers[0], createSchoolData().teachers[1]];
    const seven = makeCourse("seven", { grades: [7], staff: [staff[0].id] });
    const eight = makeCourse("eight", { grades: [8], staff: [staff[1].id] });
    const base = makePlanner([seven, eight], staff);
    const two = {
      ...base,
      settings: {
        ...base.settings,
        grades: [7, 8],
        periods: base.settings.periods.map((period, index) => ({ ...period, enabled: index < 2 })),
      },
      // Grade 7 meets in both columns; grade 8 only in the second.
      courses: [seven, { ...eight, sections: 1 }],
      placements: [
        { id: "a", courseId: "seven", teacherId: staff[0].id, periodId: "p0", section: 1 },
        { id: "b", courseId: "seven", teacherId: staff[0].id, periodId: "p1", section: 2 },
        { id: "c", courseId: "eight", teacherId: staff[1].id, periodId: "p1", section: 1 },
      ],
    };
    const complete = {
      ...two,
      courses: two.courses.map((course) =>
        course.id === "seven" ? { ...course, sections: 2 } : course,
      ),
    };
    expect(totalSections(complete)).toBe(3);
    const issues = auditSchedule(complete);
    expect(issues.some((issue) => issue.kind === "Grade uncovered" && issue.periodId === "p0")).toBe(true);
    expect(issues.some((issue) => issue.kind === "Grade uncovered" && issue.periodId === "p1")).toBe(false);
  });

  test("a half-built grid does not report coverage gaps", () => {
    const data = createSchoolData();
    const partial = auditSchedule({ ...data, placements: data.placements.slice(0, 20) });
    expect(partial.some((issue) => issue.kind === "Grade uncovered")).toBe(false);
  });

  test("the shipped school reports no whole-grid problems", () => {
    expect(auditSchedule(createSchoolData())).toHaveLength(0);
  });
});

describe("grade coverage is judged on placeable work, not raw counts", () => {
  const staff = () => [createSchoolData().teachers[0], createSchoolData().teachers[1]];

  /** Grade 7 in both columns, grade 8 only in the second: a real coverage gap. */
  function gapPlanner() {
    const two = staff();
    const seven = makeCourse("seven", { grades: [7], staff: [two[0].id], sections: 2 });
    const eight = makeCourse("eight", { grades: [8], staff: [two[1].id], sections: 1 });
    const base = makePlanner([seven, eight], two);
    return {
      ...base,
      settings: {
        ...base.settings,
        grades: [7, 8],
        periods: base.settings.periods.map((period, index) => ({ ...period, enabled: index < 2 })),
      },
      placements: [
        { id: "a", courseId: "seven", teacherId: two[0].id, periodId: "p0", section: 1 },
        { id: "b", courseId: "seven", teacherId: two[0].id, periodId: "p1", section: 2 },
        { id: "c", courseId: "eight", teacherId: two[1].id, periodId: "p1", section: 1 },
      ],
    };
  }

  test("the gap is reported when every placeable class is placed", () => {
    const issues = auditSchedule(gapPlanner());
    expect(issues.some((issue) => issue.kind === "Grade uncovered" && issue.periodId === "p0")).toBe(true);
  });

  test("adding an unstaffed course does not switch the check off", () => {
    const data = gapPlanner();
    const catalog = makeCourse("newcourse", { staff: [], sections: 1, grades: [7] });
    const issues = auditSchedule({ ...data, courses: [...data.courses, catalog] });
    expect(issues.some((issue) => issue.kind === "Grade uncovered")).toBe(true);
  });

  test("a genuinely half-built grid still reports no coverage gap", () => {
    const data = gapPlanner();
    const missing = { ...data, placements: data.placements.slice(0, 2) };
    const issues = auditSchedule(missing);
    expect(issues.some((issue) => issue.kind === "Grade uncovered")).toBe(false);
    // It reports the unplaced class instead.
    expect(issues.some((issue) => issue.kind === "Extra meetings")).toBe(false);
  });
});

describe("grade coverage is a hard builder rule", () => {
  const staff = () => [createSchoolData().teachers[0], createSchoolData().teachers[1]];

  const threeColumns = (base: PlannerData): PlannerData => ({
    ...base,
    settings: {
      ...base.settings,
      grades: [7],
      periods: base.settings.periods.map((period, index) => ({ ...period, enabled: index < 3 })),
    },
  });

  test("the builder spreads a grade across every column instead of stopping with a gap", () => {
    const [first, second] = staff();
    const courses = [
      makeCourse("a", { grades: [7], staff: [first.id], periods: ["p0", "p1", "p2"] }),
      makeCourse("b", { grades: [7], staff: [second.id], periods: ["p0", "p1", "p2"] }),
      makeCourse("c", { grades: [7], staff: [first.id], periods: ["p0", "p1", "p2"] }),
    ];
    const data = threeColumns(makePlanner(courses, [first, second]));
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(true);
    expect(result.coverage).toBe(3);
    expect(result.coverageTotal).toBe(3);
    expect(new Set(result.placements.map((placement) => placement.periodId)).size).toBe(3);
    expect(result.coverageIssues).toEqual([]);
    expect(auditSchedule({ ...data, placements: result.placements }).some((issue) => issue.kind === "Grade uncovered")).toBe(false);
  });

  test("an under-supplied grade is warned about up front, not called impossible or complete", () => {
    const [first] = staff();
    const only = makeCourse("only", { grades: [7], staff: [first.id], periods: ["p0", "p1", "p2"], sections: 1 });
    const data = threeColumns(makePlanner([only], [first]));
    const result = generateSchedule(data, 1);
    expect(result.exhausted).toBe(false);
    expect(result.structural.some((issue) => issue.kind === "Impossible conflict group")).toBe(false);
    expect(result.placements).toHaveLength(1);
    expect(result.unplaced).toHaveLength(0);
    expect(result.complete).toBe(false);
    expect(result.coverageIssues.some((issue) => issue.kind === "Grade coverage warning" && issue.title.includes("Grade 7 can cover at most 1 of 3"))).toBe(true);
    const audit = auditSchedule({ ...data, placements: result.placements });
    expect(audit.some((issue) => issue.kind === "Grade uncovered")).toBe(true);
  });

  test("a grade with no course allowed in a column is warned about that column", () => {
    const [first] = staff();
    const two = makeCourse("two", { grades: [7], staff: [first.id], periods: ["p0", "p1"], sections: 2 });
    const data = threeColumns(makePlanner([two], [first]));
    const result = generateSchedule(data, 1);
    expect(result.exhausted).toBe(false);
    expect(result.complete).toBe(false);
    expect(result.placements).toHaveLength(2);
    expect(result.coverageIssues.some((issue) => issue.key === "grade-unavailable:7:p2")).toBe(true);
    const audit = auditSchedule({ ...data, placements: result.placements });
    expect(audit.some((issue) => issue.kind === "Grade uncovered" && issue.periodId === "p2")).toBe(true);
  });

  test("counting timetables also requires grade coverage", () => {
    const [first, second] = staff();
    const a = makeCourse("a", { grades: [7], staff: [first.id], periods: ["p0", "p1"] });
    const b = makeCourse("b", { grades: [7], staff: [second.id], periods: ["p0", "p1"] });
    const base = makePlanner([a, b], [first, second]);
    const data = {
      ...base,
      settings: {
        ...base.settings,
        grades: [7],
        periods: base.settings.periods.map((period, index) => ({ ...period, enabled: index < 2 })),
      },
    };
    expect(countTimetables(data).exact).toBe(2);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(true);
    expect(result.coverage).toBe(2);
    expect(result.coverageTotal).toBe(2);
  });

  test("the 181-pair school builds with full grade coverage on every run number tested", () => {
    const data = addConflictPairsData(createSchoolData(), CONFIRMED_CONFLICT_PAIRS).data;
    for (const seed of [1, 2, 3, 4, 5]) {
      const result = generateSchedule(data, seed);
      expect(result.complete).toBe(true);
      expect(result.coverage).toBe(result.coverageTotal);
      const audit = auditSchedule({ ...data, placements: result.placements });
      expect(audit.some((issue) => issue.kind === "Grade uncovered")).toBe(false);
    }
  });
});

describe("damaged data is never green", () => {
  test("duplicate class ids are reported", () => {
    const data = createSchoolData();
    const doubled = { ...data, placements: [...data.placements, { ...data.placements[0] }] };
    expect(auditSchedule(doubled).some((issue) => issue.kind === "Duplicate class entry")).toBe(true);
  });
});


describe("the hard PREP range is a constraint, not a preference", () => {
  const withPrep = (min: number, max: number) => {
    const base = createSchoolData();
    return {
      ...base,
      settings: {
        ...base.settings,
        prepHardColumnCheck: true,
        minPrepPerColumn: min,
        maxPrepPerColumn: max,
      },
    };
  };

  test("a range the arithmetic rules out is stated as impossible", () => {
    // 14 teachers × 7 periods with 76 classes leaves 22 free slots, but three
    // per column only holds 21.
    const data = withPrep(3, 3);
    expect(structuralIssues(data).some((issue) => issue.key === "prep-range-impossible")).toBe(true);
    const result = generateSchedule(data, 4);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
    expect(result.prepRuleMet).toBe(false);
  });

  test("a narrow but workable range is searched for and obeyed", () => {
    const data = withPrep(2, 4);
    const result = generateSchedule(data, 4);
    expect(result.complete).toBe(true);
    expect(result.prepRuleMet).toBe(true);
    expect(prepSpread(data, result.placements)).toBe(0);
  });

  test("a run never calls itself complete while the hard range is broken", () => {
    for (const [min, max] of [
      [1, 2],
      [2, 3],
      [3, 3],
    ] as const) {
      const result = generateSchedule(withPrep(min, max), 4);
      expect(result.prepRuleMet).toBe(false);
      expect(result.complete).toBe(false);
    }
  });
});

describe("a shared-column link with nothing to share", () => {
  test("a partner that meets zero times is reported, not dropped", () => {
    const base = createSchoolData();
    const duty = base.courses.find((course) => course.sections === 0)!;
    const data = {
      ...base,
      courses: base.courses.map((course) =>
        course.id === "c-math7" ? { ...course, shareWith: [duty.id] } : course,
      ),
    };
    const issues = structuralIssues(data);
    expect(issues.some((issue) => issue.key === `share-empty:c-math7:${duty.id}`)).toBe(true);
    const result = generateSchedule(data, 3);
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
  });

  test("a link to a deleted course is reported", () => {
    const base = createSchoolData();
    const data = {
      ...base,
      courses: base.courses.map((course) =>
        course.id === "c-math7" ? { ...course, shareWith: ["c-gone"] } : course,
      ),
    };
    expect(structuralIssues(data).some((issue) => issue.key === "share-missing:c-math7:c-gone")).toBe(true);
  });
});


describe("a teacher's own PREP minimum is part of the run result", () => {
  test("a locked grid plus a raised PREP requirement is reported, not called complete", () => {
    const base = createSchoolData();
    const locked = { ...base, placements: base.placements.map((placement) => ({ ...placement, locked: true })) };
    const data = { ...locked, settings: { ...locked.settings, minPrepPerTeacher: 2 } };
    const result = generateSchedule(data, 3);
    expect(result.complete).toBe(false);
    expect(result.prepRuleMet).toBe(false);
    expect(result.prepShortTeachers.length).toBeGreaterThan(0);
    // The run report and the grid review must agree on who is short.
    expect(result.prepShortTeachers.sort()).toEqual(prepShortfall(data, result.placements).sort());
  });

  test("the shipped school meets it without being asked", () => {
    const result = generateSchedule(createSchoolData(), 3);
    expect(result.complete).toBe(true);
    expect(result.prepRuleMet).toBe(true);
    expect(result.prepShortTeachers).toHaveLength(0);
  });
});

describe("the four later junior-high rows", () => {
  const byCode = (code: string) => createCatalogCourses(["p0"]).find((course) => course.code === code);

  test("ship with the departments and grades the school listed", () => {
    expect(byCode("PE7")).toMatchObject({ name: "PE 7", department: "Junior High Core", grades: [7] });
    expect(byCode("PE8")).toMatchObject({ name: "PE 8", department: "Junior High Core", grades: [8] });
    expect(byCode("JHEL7")).toMatchObject({ name: "JH Elective 7", department: "Junior High Elective", grades: [7] });
    expect(byCode("JHEL8")).toMatchObject({ name: "JH Elective 8", department: "Junior High Elective", grades: [8] });
  });

  test("arrive with no staff and no conflicts of their own", () => {
    for (const code of ["PE7", "PE8", "JHEL7", "JHEL8"]) {
      const course = byCode(code)!;
      expect(course.staff).toEqual([]);
      expect(course.conflicts).toEqual([]);
      expect(course.term).toBe("Y");
      expect(CATALOG_SIZE).toBe(createCatalogCourses(["p0"]).length);
    }
  });

  test("the shipped school leaves them unstaffed, so its timetable is unchanged", () => {
    const school = createSchoolData();
    for (const code of ["PE7", "PE8", "JHEL7", "JHEL8"]) {
      const course = school.courses.find((item) => item.code === code)!;
      expect(course.staff).toEqual([]);
      // No staff means no classes to place, which is why the 76-class default
      // timetable still passes.
      expect(course.sections).toBe(0);
    }
    expect(school.placements).toHaveLength(76);
    expect(auditSchedule(school)).toHaveLength(0);
  });

  test("a save from the previous catalog gains exactly these four rows", () => {
    const base = createSchoolData();
    const previous = {
      ...base,
      courses: base.courses.filter((course) => !["PE7", "PE8", "JHEL7", "JHEL8"].includes(course.code)),
      meta: { ...base.meta, catalogVersion: 2 },
    };
    const upgraded = upgradeCatalogCourses(previous);
    expect(upgraded.added.map((course) => course.code).sort()).toEqual(["JHEL7", "JHEL8", "PE7", "PE8"]);
    // Add-only: nothing new is staffed, given classes, or forced into conflict.
    for (const course of upgraded.added) {
      expect(course.sections).toBe(0);
      expect(course.staff).toEqual([]);
      expect(course.conflicts).toEqual([]);
    }
    expect(upgraded.data.placements).toHaveLength(base.placements.length);
    expect(upgradeCatalogCourses(upgraded.data).added).toEqual([]);
  });
});

describe("the school's conflict groups say: these courses may not share a column", () => {
  const catalog = createCatalogCourses(PERIODS);
  applyDefaultExclusions(catalog);
  const byCode = (code: string) => catalog.find((course) => course.code === code)!;
  const conflict = (a: string, b: string) => coursesConflict(byCode(a), byCode(b));
  const HSMATH_SUBJECTS = SUPPORT_COURSES.find((item) => item.code === "HSMATH")!.subjects;

  const school = createSchoolData();
  const applied = school.courses.map((course) => ({ ...course, conflicts: [...course.conflicts] }));
  applyDefaultExclusions(applied);
  const row = (label: string) => groupDemand(applied, 7).find((item) => item.label === label)!;

  test("English 9 conflicts with each course on Group 1, except the allowed pair", () => {
    for (const other of ["SPAN1", "ETHNIC", "HEALTH", "AGSCI1", "EARTH", "ALG1", "PREALG"]) {
      expect({ other, linked: conflict("ENG9", other) }).toEqual({ other, linked: true });
      // Reciprocal: the rule reads the same from either side.
      expect({ other, back: conflict(other, "ENG9") }).toEqual({ other, back: true });
    }
  });

  test("Algebra 1 and Pre-Algebra may share a column, as the school changed in Group 1", () => {
    expect(conflict("ALG1", "PREALG")).toBe(false);
    expect(pairIsAllowed("ALG1", "PREALG")).toBe(true);
    // The rest of their Group 1 rows are untouched: they still clear English 9,
    // Spanish 1, Ethnic Studies, Health and the two sciences.
    for (const other of ["ENG9", "SPAN1", "ETHNIC", "HEALTH", "AGSCI1", "EARTH"]) {
      expect(conflict("ALG1", other)).toBe(true);
      expect(conflict("PREALG", other)).toBe(true);
    }
  });

  test("the corrections already given are the only pairs allowed together", () => {
    const allowed = ALLOWED_PAIRS.map(({ pair }) => [...pair].sort().join("|")).sort();
    expect(allowed).toEqual(
      [
        "ETHNIC|HEALTH",
        "ALG1|PREALG",
        "SPAN1|SPAN2",
        "SPAN1|SPANNAT",
        "SPAN2|SPANNAT",
        "AGSCI1|EARTH",
        "AGBIO|BIO",
        "AGCHEM|CHEM",
        "ADVAG|PHYS",
        "ENG10|HENG910",
        "ENG11|HENG1112",
        "ENG12|HENG1112",
        "ALG2|STATS",
        "GOVTECON|GVFIN",
      ].sort(),
    );
    for (const [a, b] of ALLOWED_PAIRS.map(({ pair }) => pair)) {
      expect(conflict(a, b)).toBe(false);
    }
    // Every other pair inside a group conflicts.
    for (const [a, b] of derivedConflictPairs()) {
      expect(conflict(a, b)).toBe(true);
      expect(conflict(b, a)).toBe(true);
      expect(a).not.toBe(b);
    }
  });

  test("the groups and support courses expand to 181 pairs and every code resolves", () => {
    const codes = catalog.map((course) => course.code);
    expect(ALLOWED_PAIRS).toHaveLength(14);
    expect(STATED_CONFLICTS).toHaveLength(0);
    expect(derivedConflictPairs()).toHaveLength(181);
    expect(CONFIRMED_CONFLICT_PAIRS).toEqual(derivedConflictPairs());
    expect(unknownGroupCodes(codes)).toEqual([]);
    expect(unknownGroupCodes(codes.filter((code) => code !== "ALG1"))).toEqual(["ALG1"]);
  });

  test("Groups 8, 10 and 11 only stop the first course sharing a column with each course after it", () => {
    for (const [label, lead] of [
      ["Group 8", "HSELDL"],
      ["Group 10", "HSLEAD"],
      ["Group 11", "HSELDH"],
    ] as const) {
      const group = CONFLICT_GROUPS.find((item) => item.label === label)!;
      expect(group.rule).toBe("first");
      expect(group.codes[0]).toBe(lead);
      for (const other of group.codes.slice(1)) {
        expect({ label, other, linked: conflict(lead, other) }).toEqual({ label, other, linked: true });
        expect({ label, other, back: conflict(other, lead) }).toEqual({ label, other, back: true });
      }
    }
    // The courses after the first may share columns with each other: English 9
    // and English 10, World History and US History, Algebra 1 and Algebra 2.
    expect(conflict("ENG9", "ENG10")).toBe(false);
    expect(conflict("ENG11", "ENG12")).toBe(false);
    expect(conflict("WHIST", "USHIST")).toBe(false);
    expect(conflict("ALG1", "ALG2")).toBe(false);
    expect(conflict("GOVTECON", "GVFIN")).toBe(false);
    // The hub courses are not hubs for one another, and a Leadership hub only
    // reaches the courses on its own groups.
    expect(conflict("HSELDL", "HSELDH")).toBe(false);
    expect(conflict("HSLEAD", "ENG12")).toBe(true);
    expect(conflict("HSLEAD", "ENG9")).toBe(false);
  });

  test("a support course conflicts with the subject it accompanies", () => {
    /*
     * The school's definition: a "Support" suffix is an additional course for
     * students who also take the subject named before it, so the student must
     * attend both and they may not share a column.
     */
    expect(SUPPORT_COURSES.map((item) => item.code)).toEqual(["GEOSUP", "ALGSUP", "MSUP7", "MSUP8", "HSMATH"]);
    expect(supportPairs()).toHaveLength(7);
    for (const [support, subject] of [
      ["GEOSUP", "GEOM"],
      ["ALGSUP", "ALG1"],
      ["ALGSUP", "PREALG"],
      ["MSUP7", "MATH7"],
      ["MSUP8", "MATH8"],
      ["HSMATH", "ALG2"],
      ["HSMATH", "STATS"],
    ] as const) {
      expect({ support, subject, linked: conflict(support, subject) }).toEqual({ support, subject, linked: true });
      expect({ support, subject, back: conflict(subject, support) }).toEqual({ support, subject, back: true });
    }
    // Every support link is part of the derived list, and GEOM + GEOSUP — which
    // is also a Group 3 pair — is listed once.
    const derived = derivedConflictPairs().map(([a, b]) => a + "|" + b);
    for (const [a, b] of supportPairs()) expect(derived).toContain(a + "|" + b);
    expect(derived.filter((key) => key === "GEOM|GEOSUP")).toHaveLength(1);
    // Algebra Support belongs to Algebra 1 and Pre-Algebra, not to Algebra 2.
    expect(conflict("ALGSUP", "ALG2")).toBe(false);
    /*
     * HS Math Support is an elective. The school first named Algebra 1,
     * Algebra 2, Geometry and Statistics, then removed the lower courses
     * because Algebra 1 and Geometry have dedicated support (Algebra Support,
     * Geometry Support): "maintain them for Algebra 2 and statistics."
     */
    expect(HSMATH_SUBJECTS).toEqual(["ALG2", "STATS"]);
    for (const other of ["ALG1", "GEOM", "PREALG", "ALGSUP", "GEOSUP", "MSUP7", "MSUP8", "HSMATH"]) {
      expect({ other, linked: conflict("HSMATH", other) }).toEqual({ other, linked: false });
    }
    // The trimmed pair list is exactly these two for HS Math Support.
    expect(derived.filter((key) => key.includes("HSMATH"))).toEqual(["ALG2|HSMATH", "HSMATH|STATS"]);
    // Support does not make its subjects conflict with each other: Algebra 1,
    // Algebra 2, Geometry and Statistics share no group.
    expect(conflict("ALG1", "ALG2")).toBe(false);
    expect(conflict("ALG1", "STATS")).toBe(false);
    expect(conflict("GEOM", "STATS")).toBe(false);
  });

  test("two courses on no shared group do not conflict through a group inference", () => {
    // English 9 and English 10 are both listed on Groups 8 and 11, but those
    // are hub groups: they do not conflict. The app must not infer a clash just
    // from appearing on one list.
    const paired = (a: string, b: string) =>
      CONFLICT_GROUPS.some((group) => pairsInGroup(group).some(([x, y]) => (x === a && y === b) || (x === b && y === a)));
    expect(paired("ENG9", "ENG10")).toBe(false);
    expect(conflict("ENG9", "ENG10")).toBe(false);
    expect(conflict("HSELDL", "HSELDH")).toBe(false);
    // English 9 and Honors English 9/10 share no group and no stated conflict.
    expect(paired("ENG9", "HENG910")).toBe(false);
    expect(conflict("ENG9", "HENG910")).toBe(false);
  });

  test("English 9 and Honors English 9/10 may share a column, but Earth Science still conflicts with both", () => {
    /*
     * The school withdrew the one stated conflict: "Let's actually remove the
     * conflict between Honors English 9/10 and English 9; I can see those being
     * placed in the same column depending on staffing." Earth Science still
     * conflicts with each of them through Groups 1 and 2.
     */
    expect(conflict("ENG9", "HENG910")).toBe(false);
    expect(conflict("HENG910", "ENG9")).toBe(false);
    expect(pairIsAllowed("ENG9", "HENG910")).toBe(false);
    expect(conflict("ENG9", "EARTH")).toBe(true);
    expect(conflict("EARTH", "ENG9")).toBe(true);
    expect(conflict("HENG910", "EARTH")).toBe(true);
    expect(conflict("EARTH", "HENG910")).toBe(true);
    // Neither appears in the other's shortlist, and both list Earth Science.
    expect(conflictCandidates("ENG9")).not.toContain("HENG910");
    expect(conflictCandidates("HENG910")).not.toContain("ENG9");
    expect(conflictCandidates("EARTH")).toEqual(expect.arrayContaining(["ENG9", "HENG910"]));
    // English 10 with Honors 9/10 was a separate pair and is not mentioned in
    // the school's correction; it stays allowed until they say otherwise.
    expect(pairIsAllowed("ENG10", "HENG910")).toBe(true);
  });

  test("the shortlist for a course is exactly its group-mates, minus allowed pairs", () => {
    expect(conflictCandidates("ALG1")).not.toContain("PREALG");
    expect(conflictCandidates("ALG1")).toContain("ENG9");
    expect(conflictCandidates("SPAN1")).not.toContain("SPAN2");
    expect(conflictCandidates("ETHNIC")).not.toContain("HEALTH");
    expect(conflictCandidates("ENG9")).not.toContain("HENG910");
    expect(conflictCandidates("HSELDL")).toContain("ENG9");
    // HS Math Support's only conflicts are Algebra 2 and Statistics.
    expect(conflictCandidates("HSMATH")).toEqual(["ALG2", "STATS"]);
    expect(conflictCandidates("ALG1")).not.toContain("HSMATH");
    expect(conflictCandidates("GEOM")).not.toContain("HSMATH");
    expect(conflictCandidates("ALG2")).toContain("HSMATH");
    expect(conflictCandidates("STATS")).toContain("HSMATH");
  });

  test("counted in courses, every group now fits the seven enabled periods", () => {
    /*
     * The school counts courses, not meetings. A two-section course is one
     * conflicting course; its two sections may sit opposite other courses under
     * the second-section rule. Geometry and Geometry Support each run twice, so
     * Group 3's seven-course clique is eleven weekly meetings in seven columns.
     * Groups 8, 10 and 11 are hub groups, so their largest conflict is a pair.
     */
    expect(row("Group 3").columns).toBe(7);
    expect(row("Group 3").meetings).toBe(11);
    expect(row("Group 3").blockedBy).toEqual([
      "BIO",
      "DRIVER",
      "ENG10",
      "GEOM",
      "GEOSUP",
      "SPAN2",
      "WHIST",
    ]);
    expect(row("Group 6").columns).toBe(7);
    const rows = groupDemand(applied, 7);
    expect(rows.map((item) => item.columns)).toEqual([5, 4, 7, 5, 5, 7, 6, 2, 5, 2, 2]);
    expect(rows.filter((item) => item.exceeds)).toEqual([]);
    expect(rows.map((item) => item.rule)).toEqual([
      "all",
      "all",
      "all",
      "all",
      "all",
      "all",
      "all",
      "first",
      "all",
      "first",
      "first",
    ]);
    // The largest mutually-conflicting set across the whole list is seven
    // courses — Group 3's clique — so the list fits the seven enabled periods.
    const whole = wholeListDemand(applied);
    expect(whole.columns).toBe(7);
    expect(whole.codes).toEqual(row("Group 3").blockedBy);
  });

  test("ENGL 85 is fall and ENGL C1000 is spring, so they share one schedule grid", () => {
    const school = createSchoolData();
    const term = (code: string) => school.courses.find((course) => course.code === code)?.term;
    expect(term("ENGL85")).toBe("F");
    expect(term("ENGL1000")).toBe("S");
    // Both are in Group 6, so the conflict between them is real; opposite terms
    // are what lets one teacher hold both in one cell.
    expect(coursesConflict(byCode("ENGL85"), byCode("ENGL1000"))).toBe(true);
  });

  test("the group pairs contain no self-pair and survive a repeated code", () => {
    for (const group of CONFLICT_GROUPS) {
      for (const [a, b] of pairsInGroup(group)) expect(a).not.toBe(b);
    }
    // Group 5 listed Span. Nat. Spk. twice; it is one course on the list.
    const five = CONFLICT_GROUPS.find((group) => group.label === "Group 5")!;
    expect(five.codes.filter((code) => code === "SPANNAT")).toHaveLength(1);
  });
});

/**
 * The architecture question, as a test.
 *
 * A "pool" is how the school groups courses when it talks about them. It is an
 * authoring aid, not a scheduling concept: the engine reads only the `conflicts`
 * list on each course. These courses use codes that appear in no pool and no
 * family, so nothing can be derived for them — if the rules still hold, the
 * engine is provably working from explicit pairs.
 */
describe("conflicts are pairs, not pools", () => {
  function teacher(id = "t0"): Teacher {
    return { id, name: id.toUpperCase(), department: "Mixed", maxLoad: 7, unavailable: [], prepPins: [] };
  }

  test("a conflict on courses no pool has ever heard of is still enforced", () => {
    const alpha = makeCourse("alpha", { code: "ZZ-ALPHA", periods: ["p0", "p1"], staff: ["t0"] });
    const beta = makeCourse("beta", { code: "ZZ-BETA", periods: ["p0", "p1"], staff: ["t1"], conflicts: ["alpha"] });
    const data = makePlanner(sanitizeCourses([alpha, beta]), [teacher("t0"), teacher("t1")]);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(true);
    const columns = new Map(result.placements.map((placement) => [placement.courseId, placement.periodId]));
    expect(columns.get("alpha")).not.toBe(columns.get("beta"));
  });

  test("two courses with no stated conflict share a column, whatever a pool might imply", () => {
    // Both would sit in the science family if they were in a pool. They are not,
    // and the only rule that counts is the one written on the course.
    const gamma = makeCourse("gamma", { code: "ZZ-GAMMA", periods: ["p0"], staff: ["t0"] });
    const delta = makeCourse("delta", { code: "ZZ-DELTA", periods: ["p0"], staff: ["t1"] });
    const data = makePlanner(sanitizeCourses([gamma, delta]), [teacher("t0"), teacher("t1")]);
    const result = generateSchedule(data, 1);
    expect(result.complete).toBe(true);
    expect(new Set(result.placements.map((placement) => placement.periodId))).toEqual(new Set(["p0"]));
  });

  test("the pool data is not consulted by any scheduling module", async () => {
    // An import-graph assertion, so a future edit cannot quietly make the engine
    // depend on the school's shorthand again.
    const { readFileSync } = await import("node:fs");
    for (const file of ["src/lib/solver.ts", "src/lib/rules.ts", "src/lib/conflicts.ts"]) {
      expect(readFileSync(file, "utf8")).not.toContain("default-exclusions");
    }
  });
});
