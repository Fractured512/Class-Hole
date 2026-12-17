import { describe, expect, test } from "bun:test";
import { createSchoolData } from "../src/lib/demo";
import { checkPlacement } from "../src/lib/rules";
import {
  meetingCount,
  qualifiedCourses,
  quickAssignCourses,
  undoStepData,
  unplacedMeetings,
  withTeacherOnStaff,
} from "../src/lib/quick-assign";
import { activePeriods, type Course, type Placement, type PlannerData, type Teacher } from "../src/lib/types";

const base = createSchoolData();
const ENABLED = activePeriods(base).map((period) => period.id);
const template = base.courses[0] as Course;

function teacher(id: string, extra: Partial<Teacher> = {}): Teacher {
  return {
    id,
    name: id.toUpperCase(),
    department: "Test",
    maxLoad: 6,
    unavailable: [],
    prepPins: [],
    ...extra,
  };
}

function course(id: string, extra: Partial<Course> = {}): Course {
  return {
    ...template,
    id,
    code: id.toUpperCase(),
    name: `Course ${id.toUpperCase()}`,
    periods: [...ENABLED],
    staff: [],
    conflicts: [],
    allowedWith: [],
    grades: [9],
    sections: 1,
    estimates: {},
    pinnedPeriod: null,
    term: "Y",
    shareWith: [],
    notes: "",
    ...extra,
  };
}

function school(teachers: Teacher[], courses: Course[], placements: Placement[] = []): PlannerData {
  return { ...base, settings: { ...base.settings }, teachers, courses, placements, snapshots: [] };
}

describe("quick assign helpers", () => {
  test("qualified courses are the courses whose staff list names the teacher", () => {
    const data = school(
      [teacher("t1"), teacher("t2")],
      [
        course("a", { staff: ["t1", "t2"] }),
        course("b", { staff: ["t2"] }),
        course("c", { staff: ["t1"] }),
        course("d"),
      ],
    );
    expect(qualifiedCourses(data, "t1").map((item) => item.id)).toEqual(["a", "c"]);
    expect(qualifiedCourses(data, "t2").map((item) => item.id)).toEqual(["a", "b"]);
    expect(qualifiedCourses(data, "nobody")).toEqual([]);
  });

  test("meeting counts and unplaced meetings ignore negative and fractional input", () => {
    expect(meetingCount({ sections: 3 })).toBe(3);
    expect(meetingCount({ sections: 3.9 })).toBe(3);
    expect(meetingCount({ sections: -2 })).toBe(0);
    const data = school(
      [teacher("t1")],
      [course("a", { staff: ["t1"], sections: 3 }), course("b", { staff: ["t1"], sections: 1 })],
      [
        { id: "pl-1", courseId: "a", teacherId: "t1", periodId: "p0", section: 1 },
        { id: "pl-2", courseId: "a", teacherId: "t1", periodId: "p1", section: 2 },
        { id: "pl-3", courseId: "b", teacherId: "t1", periodId: "p2", section: 1 },
      ],
    );
    expect(unplacedMeetings(data, "a")).toBe(1);
    expect(unplacedMeetings(data, "b")).toBe(0);
    expect(unplacedMeetings(data, "missing")).toBe(0);
  });
});

describe("quick assign from the staff page", () => {
  test("places every meeting of the chosen courses, each one passing the rule check", () => {
    const data = school(
      [teacher("t1")],
      [
        course("a", { staff: ["t1"], sections: 2, periods: ["p0", "p1", "p2"] }),
        course("b", { staff: ["t1"], sections: 1, periods: ["p3", "p4"] }),
        course("c", { staff: ["t2"], sections: 1 }),
      ],
    );
    const result = quickAssignCourses(data, "t1", ["a", "b"]);

    expect(result.changed).toBe(true);
    expect(result.placed).toBe(3);
    expect(result.placedByCourse).toEqual({ a: 2, b: 1 });
    expect(result.blocked).toEqual([]);
    expect(result.data.placements).toHaveLength(3);
    // The input planner is never mutated.
    expect(data.placements).toHaveLength(0);
    expect(result.data.courses).toBe(data.courses);

    const placedA = result.data.placements.filter((item) => item.courseId === "a");
    expect(placedA.map((item) => item.section).sort((left, right) => left - right)).toEqual([1, 2]);
    expect(new Set(result.data.placements.map((item) => item.periodId)).size).toBe(3);
    expect(new Set(result.data.placements.map((item) => item.id)).size).toBe(3);
    for (const placement of result.data.placements) {
      expect(placement.id.startsWith("pl-qa-")).toBe(true);
      expect(placement.teacherId).toBe("t1");
      expect(placement.locked).toBe(false);
      expect(ENABLED).toContain(placement.periodId);
      // Take the class back off: putting it there again must break no rule.
      const before = {
        ...result.data,
        placements: result.data.placements.filter((item) => item.id !== placement.id),
      };
      expect(
        checkPlacement(before, {
          courseId: placement.courseId,
          teacherId: placement.teacherId,
          periodId: placement.periodId,
          section: placement.section,
        }),
      ).toEqual([]);
    }
    // Nothing outside the chosen courses was touched, and course c stayed empty.
    expect(result.data.placements.filter((item) => item.courseId === "c")).toEqual([]);
  });

  test("follows each course's period rule", () => {
    const data = school(
      [teacher("t1")],
      [
        course("a", { staff: ["t1"], periods: ["p4"] }),
        course("b", { staff: ["t1"], periods: ["p5"] }),
      ],
    );
    const result = quickAssignCourses(data, "t1", ["a", "b"]);
    expect(result.placed).toBe(2);
    expect(result.blocked).toEqual([]);
    expect(result.data.placements.map((item) => [item.courseId, item.periodId])).toEqual([
      ["a", "p4"],
      ["b", "p5"],
    ]);
  });

  test("skips unavailable periods and locked PREP periods", () => {
    const data = school(
      [teacher("t1", { unavailable: ["p0", "p1"], prepPins: ["p2"] })],
      [course("a", { staff: ["t1"], sections: 2 })],
    );
    const result = quickAssignCourses(data, "t1", ["a"]);
    expect(result.placed).toBe(2);
    expect(result.data.placements.map((item) => item.periodId)).toEqual(["p3", "p4"]);
  });

  test("never adds more classes than the course's meeting count", () => {
    const data = school(
      [teacher("t1")],
      [course("a", { staff: ["t1"], sections: 2 })],
      [{ id: "pl-1", courseId: "a", teacherId: "t1", periodId: "p0", section: 1, locked: true }],
    );
    const first = quickAssignCourses(data, "t1", ["a"]);
    expect(first.placed).toBe(1);
    expect(first.data.placements).toHaveLength(2);
    expect(first.data.placements.filter((item) => item.courseId === "a")).toHaveLength(2);
    // The locked class is left exactly where it was.
    expect(first.data.placements[0]).toEqual(data.placements[0]);
    expect(first.data.placements[1].periodId).not.toBe("p0");

    const again = quickAssignCourses(first.data, "t1", ["a"]);
    expect(again.changed).toBe(false);
    expect(again.placed).toBe(0);
    expect(again.blocked).toEqual([]);
    expect(again.data).toBe(first.data);
  });

  test("keeps the teacher's PREP protection and reports what could not be placed", () => {
    const data = school([teacher("t1", { maxLoad: 10 })], [course("a", { staff: ["t1"], sections: 8 })]);
    const result = quickAssignCourses(data, "t1", ["a"]);
    // Seven periods minus the one PREP every teacher keeps leaves room for six.
    expect(result.placed).toBe(6);
    expect(result.data.placements).toHaveLength(6);
    expect(result.blocked).toHaveLength(1);
    expect(result.blocked[0].courseId).toBe("a");
    expect(result.blocked[0].remaining).toBe(2);
    expect(result.blocked[0].issues.length).toBeGreaterThan(0);
    // The last free period is refused specifically by PREP protection.
    const free = ENABLED.find((id) => !result.data.placements.some((item) => item.periodId === id));
    expect(free).toBeDefined();
    const lastIssues = checkPlacement(result.data, {
      courseId: "a",
      teacherId: "t1",
      periodId: free as string,
      section: 7,
    });
    expect(lastIssues.map((issue) => issue.kind)).toContain("PREP protection");
  });

  test("refuses a course the teacher is not qualified for and leaves the planner alone", () => {
    const data = school([teacher("t1"), teacher("t2")], [course("c", { staff: ["t2"] })]);
    const result = quickAssignCourses(data, "t1", ["c"]);
    expect(result.changed).toBe(false);
    expect(result.placed).toBe(0);
    expect(result.data).toBe(data);
    expect(result.blocked).toHaveLength(1);
    expect(result.blocked[0].courseId).toBe("c");
    expect(result.blocked[0].remaining).toBe(1);
    expect(result.blocked[0].issues.map((issue) => issue.kind)).toContain("Staff rule");
  });

  test("an unknown teacher or course is ignored without changing anything", () => {
    const data = school([teacher("t1")], [course("a", { staff: ["t1"] })]);
    for (const [teacherId, ids] of [
      ["nobody", ["a"]],
      ["t1", ["missing"]],
      ["t1", []],
    ] as [string, string[]][]) {
      const result = quickAssignCourses(data, teacherId, ids);
      expect(result.changed).toBe(false);
      expect(result.placed).toBe(0);
      expect(result.blocked).toEqual([]);
      expect(result.data).toBe(data);
    }
  });

  test("a fall and a spring course may share one cell; two in the same term may not", () => {
    const fall = course("f", { staff: ["t1"], term: "F", periods: ["p0"] });
    const spring = course("s", { staff: ["t1"], term: "S", periods: ["p0"] });
    const shared = quickAssignCourses(school([teacher("t1")], [fall, spring]), "t1", ["f", "s"]);
    expect(shared.placed).toBe(2);
    expect(shared.blocked).toEqual([]);
    expect(shared.data.placements.map((item) => [item.courseId, item.periodId])).toEqual([
      ["f", "p0"],
      ["s", "p0"],
    ]);

    const fallTwo = course("f2", { staff: ["t1"], term: "F", periods: ["p0"] });
    const clash = quickAssignCourses(school([teacher("t1")], [fall, fallTwo]), "t1", ["f", "f2"]);
    expect(clash.placed).toBe(1);
    expect(clash.placedByCourse).toEqual({ f: 1 });
    expect(clash.blocked).toHaveLength(1);
    expect(clash.blocked[0].courseId).toBe("f2");
    expect(clash.blocked[0].remaining).toBe(1);
    expect(clash.blocked[0].issues.map((issue) => issue.kind)).toContain("Teacher double-booked");
    expect(clash.data.placements.map((item) => [item.courseId, item.periodId])).toEqual([["f", "p0"]]);
  });

  test("the student-level conflict rule blocks a conflicting course from the same column", () => {
    // Y already meets in p0, the only period X may use, and the two conflict.
    // A student could never take both, so X is refused with a column conflict.
    const first = course("x", { staff: ["t1"], periods: ["p0"], conflicts: ["y"] });
    const second = course("y", { staff: ["t2"], periods: ["p0", "p1"], conflicts: ["x"] });
    const data = school([teacher("t1"), teacher("t2")], [first, second], [
      { id: "pl-y", courseId: "y", teacherId: "t2", periodId: "p0", section: 1, locked: true },
    ]);

    const result = quickAssignCourses(data, "t1", ["x"]);
    expect(result.placed).toBe(0);
    expect(result.changed).toBe(false);
    expect(result.data).toBe(data);
    expect(result.blocked).toHaveLength(1);
    expect(result.blocked[0].courseId).toBe("x");
    expect(result.blocked[0].remaining).toBe(1);
    expect(result.blocked[0].issues.map((issue) => issue.kind)).toContain("Column conflict");
    expect(result.blocked[0].issues.length).toBeGreaterThan(0);
  });

  test("conflicting courses may share a column when the student-level rule allows it", () => {
    // X meets only in p0, Y may use p0 or p1: placing X in p0 still leaves Y p1.
    const first = course("x", { staff: ["t1"], periods: ["p0"], conflicts: ["y"] });
    const second = course("y", { staff: ["t2"], periods: ["p0", "p1"], conflicts: ["x"] });
    const data = school([teacher("t1"), teacher("t2")], [first, second]);
    const one = quickAssignCourses(data, "t1", ["x"]);
    expect(one.placed).toBe(1);
    expect(one.blocked).toEqual([]);
    const two = quickAssignCourses(one.data, "t2", ["y"]);
    expect(two.placed).toBe(1);
    expect(two.blocked).toEqual([]);
    expect(two.data.placements.map((item) => [item.courseId, item.periodId])).toEqual([
      ["x", "p0"],
      ["y", "p1"],
    ]);
  });
});

describe("grid qualification override", () => {
  test("withTeacherOnStaff adds the teacher once and leaves the original planner alone", () => {
    const data = school(
      [teacher("t1"), teacher("t2")],
      [course("a", { staff: ["t2"], periods: ["p0", "p1"] }), course("b", { staff: ["t1"] })],
    );
    const changed = withTeacherOnStaff(data, "a", "t1");
    expect(changed).not.toBe(data);
    expect(changed.courses.find((item) => item.id === "a")?.staff).toEqual(["t2", "t1"]);
    // The other course and the original are untouched.
    expect(changed.courses.find((item) => item.id === "b")).toBe(data.courses.find((item) => item.id === "b"));
    expect(data.courses.find((item) => item.id === "a")?.staff).toEqual(["t2"]);

    // Already on the list, or no such course: the same planner comes back.
    expect(withTeacherOnStaff(data, "b", "t1")).toBe(data);
    expect(withTeacherOnStaff(data, "missing", "t1")).toBe(data);
  });

  test("the override only lifts the staff rule; any other rule still blocks the class", () => {
    const draft = { courseId: "a", teacherId: "t1", periodId: "p0", section: 1 };
    const blockedByPeriod = school(
      [teacher("t1"), teacher("t2")],
      [course("a", { staff: ["t2"], periods: ["p2"] })],
    );
    // Before the override the teacher is simply not qualified.
    expect(checkPlacement(blockedByPeriod, draft).map((issue) => issue.kind)).toEqual(["Period rule", "Staff rule"]);
    // Adding the teacher clears that reason, but the period rule remains, so an
    // all-or-nothing placement must still refuse and leave the staff list as it was.
    const withStaff = withTeacherOnStaff(blockedByPeriod, "a", "t1");
    const remaining = checkPlacement(withStaff, draft);
    expect(remaining.map((issue) => issue.kind)).toEqual(["Period rule"]);
    expect(blockedByPeriod.courses[0].staff).toEqual(["t2"]);

    const allowed = school([teacher("t1"), teacher("t2")], [course("a", { staff: ["t2"], periods: ["p0"] })]);
    expect(checkPlacement(allowed, draft).map((issue) => issue.kind)).toEqual(["Staff rule"]);
    expect(checkPlacement(withTeacherOnStaff(allowed, "a", "t1"), draft)).toEqual([]);
  });
});

describe("undo steps", () => {
  test("a placements-only step restores the old grid and leaves everything else alone", () => {
    const before = school(
      [teacher("t1")],
      [course("a", { staff: ["t1"], sections: 2 })],
      [{ id: "pl-1", courseId: "a", teacherId: "t1", periodId: "p0", section: 1 }],
    );
    const after = quickAssignCourses(before, "t1", ["a"]);
    expect(after.placed).toBe(1);
    const undone = undoStepData(after.data, { placements: before.placements });
    expect(undone.placements).toEqual(before.placements);
    // The course objects are the same ones the step left behind.
    expect(undone.courses).toBe(after.data.courses);
    expect(undone.teachers).toBe(after.data.teachers);
    expect(undone.settings).toBe(after.data.settings);
  });

  test("an override step puts back both the grid and the staff list it changed", () => {
    const before = school(
      [teacher("t1"), teacher("t2")],
      [course("a", { staff: ["t2"] }), course("b", { staff: ["t1"] })],
    );
    const after = quickAssignCourses(withTeacherOnStaff(before, "a", "t1"), "t1", ["a"]);
    expect(after.placed).toBe(1);
    expect(after.data.courses.find((item) => item.id === "a")?.staff).toEqual(["t2", "t1"]);

    // The override step remembers the staff list as it was before the change.
    const undone = undoStepData(after.data, { placements: before.placements, staff: { a: ["t2"] } });
    expect(undone.placements).toEqual([]);
    expect(undone.courses.find((item) => item.id === "a")?.staff).toEqual(["t2"]);
    // Other courses keep their exact objects.
    expect(undone.courses.find((item) => item.id === "b")).toBe(after.data.courses.find((item) => item.id === "b"));

    // Restoring copies the list, so a later edit of the undone planner cannot
    // reach back into the saved step or the original planner.
    const restored = undone.courses.find((item) => item.id === "a")!;
    restored.staff.push("t9");
    expect(before.courses.find((item) => item.id === "a")?.staff).toEqual(["t2"]);
  });

  test("a staff entry for a course that no longer exists is ignored", () => {
    const before = school([teacher("t1")], [course("a", { staff: ["t1"] })], [
      { id: "pl-1", courseId: "a", teacherId: "t1", periodId: "p0", section: 1 },
    ]);
    const undone = undoStepData(before, { placements: [], staff: { gone: ["t1"] } });
    expect(undone.placements).toEqual([]);
    // Every course is the very same object, unchanged.
    expect(undone.courses).toEqual(before.courses);
    expect(undone.courses[0]).toBe(before.courses[0]);
  });
});
