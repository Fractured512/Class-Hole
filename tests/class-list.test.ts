import { describe, expect, test } from "bun:test";
import { buildClassList, gradeRangeLabel } from "../src/lib/class-list";
import { createSchoolData } from "../src/lib/demo";

const school = () => createSchoolData();

describe("class list", () => {
  test("the shipped school lists every meeting exactly once", () => {
    const model = buildClassList(school());
    const assigned = model.teachers.reduce((sum, row) => sum + row.meetings, 0);
    expect(assigned + model.unassignedMeetings).toBe(model.totalMeetings);
    expect(model.totalMeetings).toBe(76);
    expect(model.runningCourses).toBe(66);
    expect(model.teachers).toHaveLength(14);
    expect(model.unassigned).toEqual([]);
  });

  test("grouping follows the class list, not every eligible teacher", () => {
    const data = school();
    const model = buildClassList(data);
    const art = model.teachers.find((row) => row.teacher.id === "t-art")!;
    expect(art.entries.map((entry) => entry.course.code)).toEqual(["ARTS", "CERAM", "EARTH", "SCI7"]);
    expect(art.meetings).toBe(6);
    // Studio Arts runs three times, so it is one row with three meetings.
    const arts = art.entries.find((entry) => entry.course.code === "ARTS")!;
    expect(arts.sections).toBe(3);
    expect(arts.placed).toBe(3);
  });

  test("a co-listed course shows the other eligible teacher without double-counting", () => {
    const data = school();
    const model = buildClassList(data);
    const history = model.teachers.find((row) => row.teacher.id === "t-history")!;
    const gvfin = history.entries.find((entry) => entry.course.code === "GVFIN");
    // The shipped chart places Govt./Finance with the History teacher, but the
    // SpEd teacher is also eligible; the list must say so.
    if (gvfin) {
      expect(gvfin.sharedStaff.map((teacher) => teacher.id)).toContain("t-sped");
    }
    const allGvfin = model.teachers.flatMap((row) => row.entries.filter((entry) => entry.course.code === "GVFIN"));
    expect(allGvfin.reduce((sum, entry) => sum + entry.placed, 0)).toBe(1);
  });

  test("every teacher's meetings are the meetings placed with them", () => {
    const data = school();
    const model = buildClassList(data);
    for (const row of model.teachers) {
      const placed = data.placements.filter((placement) => placement.teacherId === row.teacher.id).length;
      expect({ teacher: row.teacher.id, meetings: row.meetings }).toEqual({
        teacher: row.teacher.id,
        meetings: placed,
      });
    }
  });

  test("classes with no teacher are listed instead of disappearing", () => {
    const data = { ...school(), placements: [] };
    const model = buildClassList(data);
    expect(model.unassigned).toHaveLength(66);
    expect(model.unassignedMeetings).toBe(76);
    expect(model.teachers.every((row) => row.entries.length === 0)).toBe(true);
  });

  test("the shipped layout is recognised, and any generated layout is not", () => {
    const data = school();
    expect(buildClassList(data).shipped).toBe(true);
    const generated = {
      ...data,
      placements: data.placements.map((placement) => ({ ...placement, id: `gen-${placement.id}` })),
    };
    expect(buildClassList(generated).shipped).toBe(false);
  });

  test("grade labels read the way a school writes them", () => {
    expect(gradeRangeLabel([])).toBe("No grades");
    expect(gradeRangeLabel([9])).toBe("Grade 9");
    expect(gradeRangeLabel([7, 8])).toBe("Grades 7–8");
    expect(gradeRangeLabel([9, 10, 11, 12])).toBe("Grades 9–12");
    expect(gradeRangeLabel([7, 8, 11, 12])).toBe("Grades 7–8, 11–12");
    expect(gradeRangeLabel([9, 9, 10])).toBe("Grades 9–10");
  });
});
