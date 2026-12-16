import { describe, expect, test } from "bun:test";
import { CATALOG_SIZE } from "../src/lib/catalog";
import { createDemoData, createSchoolData } from "../src/lib/demo";
import { auditSchedule, structuralIssues } from "../src/lib/rules";
import { generateSchedule } from "../src/lib/solver";
import {
  clearDefaultConflicts,
  clearDefaultCourses,
  clearDefaultTeachers,
  clearDefaults,
  defaultCounts,
} from "../src/lib/reset";
import { planStartup, pruneDangling } from "../src/lib/startup";

describe("defaultCounts", () => {
  test("the shipped school is all defaults", () => {
    const data = createSchoolData();
    expect(defaultCounts(data)).toEqual({ teachers: 14, courses: CATALOG_SIZE, conflicts: 181 });
  });

  test("a school's own additions are not counted", () => {
    const data = createSchoolData();
    const withMine = {
      ...data,
      teachers: [
        ...data.teachers,
        { id: "t-mine", name: "A. Person", department: "Math", maxLoad: 6, unavailable: [], prepPins: [] },
      ],
      courses: [
        ...data.courses,
        {
          ...data.courses[0],
          id: "c-mine",
          code: "MINE",
          name: "My Course",
          staff: ["t-mine"],
          conflicts: [],
          shareWith: [],
        },
      ],
    };
    expect(defaultCounts(withMine)).toEqual({ teachers: 14, courses: CATALOG_SIZE, conflicts: 181 });
  });
});

describe("clearDefaultTeachers", () => {
  test("removes the shipped roster and their classes, keeping everything else", () => {
    const data = createSchoolData();
    const result = clearDefaultTeachers(data);
    expect(result.removed).toBe(14);
    expect(result.data.teachers).toHaveLength(0);
    expect(result.data.placements).toHaveLength(0);
    expect(result.classesDropped).toBe(data.placements.length);
    // The catalog is untouched; the courses simply have nobody assigned.
    expect(result.data.courses).toHaveLength(CATALOG_SIZE);
    expect(result.data.courses.every((course) => course.staff.length === 0)).toBe(true);
    expect(auditSchedule(result.data)).toHaveLength(0);
  });

  test("a teacher somebody added survives", () => {
    const data = createSchoolData();
    const mine = { id: "t-mine", name: "A. Person", department: "Math", maxLoad: 4, unavailable: [], prepPins: [] };
    const withMine = { ...data, teachers: [...data.teachers, mine] };
    const result = clearDefaultTeachers(withMine);
    expect(result.data.teachers.map((teacher) => teacher.id)).toEqual(["t-mine"]);
    expect(result.removed).toBe(14);
  });

  test("saved versions lose the classes too, and it is counted", () => {
    const data = createSchoolData();
    const withVersion = {
      ...data,
      snapshots: [{ id: "s1", name: "Monday", createdAt: new Date().toISOString(), origin: "manual" as const, placements: data.placements }],
    };
    const result = clearDefaultTeachers(withVersion);
    expect(result.versionClassesDropped).toBe(76);
    expect(result.data.snapshots[0].placements).toHaveLength(0);
  });
});

describe("clearDefaultCourses", () => {
  test("empties the catalog and the grid", () => {
    const data = createSchoolData();
    const result = clearDefaultCourses(data);
    expect(result.removed).toBe(CATALOG_SIZE);
    expect(result.data.courses).toHaveLength(0);
    expect(result.data.placements).toHaveLength(0);
    expect(result.data.teachers).toHaveLength(14);
    expect(result.data.meta.defaultsCleared).toBe(true);
  });

  test("a course somebody added survives, with its links tidied", () => {
    const data = createSchoolData();
    const mine = {
      ...data.courses[0],
      id: "c-mine",
      code: "MINE",
      name: "My Course",
      conflicts: [],
      shareWith: [data.courses[1].id],
      staff: [],
      sections: 1,
    };
    const result = clearDefaultCourses({ ...data, courses: [...data.courses, mine] });
    expect(result.data.courses.map((course) => course.id)).toEqual(["c-mine"]);
    // Its share link pointed at a shipped course, which is gone.
    expect(result.data.courses[0].shareWith).toEqual([]);
    expect(result.data.meta.defaultsCleared).toBe(false);
  });

  test("a reload does not put the catalog back", () => {
    const cleared = clearDefaultCourses(createSchoolData()).data;
    // planStartup is what decides this; it must leave a deliberate blank alone.
    const plan = planStartup(cleared, false);
    expect(plan.data.courses).toHaveLength(0);
    expect(plan.notice).toBeNull();
  });
});

describe("clearDefaultConflicts", () => {
  test("removes the shipped pairs and keeps a pair the school added itself", () => {
    const data = createSchoolData();
    // MATH7 and SHOP are not in the shipped list, so the school added this one.
    const [a, b] = [data.courses.find((course) => course.code === "MATH7")!, data.courses.find((course) => course.code === "SHOP")!];
    const withOwnPair = {
      ...data,
      courses: data.courses.map((course) => {
        if (course.id === a.id) return { ...course, conflicts: [...course.conflicts, b.id] };
        if (course.id === b.id) return { ...course, conflicts: [...course.conflicts, a.id] };
        return course;
      }),
    };
    const result = clearDefaultConflicts(withOwnPair);
    expect(result.pairs).toBe(181);
    expect(result.data.courses.find((course) => course.id === a.id)?.conflicts).toEqual([b.id]);
    expect(result.data.courses.find((course) => course.id === b.id)?.conflicts).toEqual([a.id]);
    // Only the school's own pair is left.
    const remaining = result.data.courses.reduce((sum, course) => sum + course.conflicts.length, 0);
    expect(remaining).toBe(2);
  });

  test("nothing to clear is reported as nothing", () => {
    const cleared = clearDefaultConflicts(createSchoolData()).data;
    expect(cleared.courses).toHaveLength(CATALOG_SIZE);
    const result = clearDefaultConflicts(cleared);
    expect(result.pairs).toBe(0);
  });
});

describe("clearDefaults", () => {
  test("clearing everything ships leaves a blank, quiet planner", () => {
    const data = createSchoolData();
    const result = clearDefaults(data, { teachers: true, courses: true, conflicts: true });
    expect(result.data.teachers).toHaveLength(0);
    expect(result.data.courses).toHaveLength(0);
    expect(result.data.placements).toHaveLength(0);
    expect(result.data.meta.defaultsCleared).toBe(true);
    expect(auditSchedule(result.data)).toHaveLength(0);
    expect(structuralIssues(result.data)).toHaveLength(0);
    // A generator run on an empty school must not invent anything.
    expect(generateSchedule(result.data, 1).placements).toHaveLength(0);
  });

  test("undoing one pick leaves the other defaults in place", () => {
    const data = createSchoolData();
    const result = clearDefaults(data, { teachers: false, courses: true, conflicts: false });
    expect(result.data.teachers).toHaveLength(14);
    expect(result.data.courses).toHaveLength(0);
  });

  test("the demo school is not touched by a catalog clear", () => {
    const demo = createDemoData();
    const result = clearDefaultCourses(demo);
    // The demo's ids differ from the catalog's, so a demo is not "defaults".
    expect(result.removed).toBeLessThan(demo.courses.length);
  });
});

describe("pruneDangling stays the one cleaner", () => {
  test("clearing twice changes nothing the second time", () => {
    const once = clearDefaults(createSchoolData(), { teachers: true, courses: true, conflicts: true }).data;
    const twice = clearDefaults(once, { teachers: true, courses: true, conflicts: true });
    expect(twice.data).toBe(once);
    expect(twice.removed).toBe(0);
    expect(pruneDangling(once).dropped).toBe(0);
  });
});
