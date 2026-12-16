import { describe, expect, test } from "bun:test";
import { createSchoolData } from "../src/lib/demo";
import {
  addAllowedPairData,
  addConflictPairsData,
  allowedPairEntries,
  missingDefaultPairs,
  removeAllowedPairData,
} from "../src/lib/allowed-pairs";
import { CONFIRMED_CONFLICT_PAIRS } from "../src/lib/default-exclusions";
import { conflictPairs, coursesConflict, pairAllowed } from "../src/lib/conflicts";
import type { PlannerData } from "../src/lib/types";

function withDefaultConflicts(data: PlannerData = createSchoolData()): PlannerData {
  const result = addConflictPairsData(data, CONFIRMED_CONFLICT_PAIRS);
  return result.data;
}

function courseByCode(data: PlannerData, code: string) {
  return data.courses.find((course) => course.code === code)!;
}

describe("allowed pairs on the conflict list", () => {
  test("the shipped school starts with the 181 pairs and applying them again leaves none missing", () => {
    const school = createSchoolData();
    expect(missingDefaultPairs(school)).toHaveLength(0);
    expect(conflictPairs(school.courses)).toHaveLength(181);
    expect(CONFIRMED_CONFLICT_PAIRS).toHaveLength(181);
    const applied = withDefaultConflicts(school);
    expect(conflictPairs(applied.courses)).toHaveLength(181);
    expect(missingDefaultPairs(applied)).toHaveLength(0);
    // A planner whose conflicts were cleared does start with them missing.
    const cleared = { ...school, courses: school.courses.map((course) => ({ ...course, conflicts: [] })) };
    expect(missingDefaultPairs(cleared)).toHaveLength(181);
    // Every shipped correction is visible while it is in place.
    const entries = allowedPairEntries(applied);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.source === "shipped")).toBe(true);
    expect(entries.map((entry) => entry.pair.join("+"))).toContain("ENG10+HENG910");
  });

  test("allowing a pair removes the conflict from both courses and saves the decision by code", () => {
    const applied = withDefaultConflicts();
    const eng9 = courseByCode(applied, "ENG9");
    const span1 = courseByCode(applied, "SPAN1");
    expect(coursesConflict(eng9, span1)).toBe(true);

    const next = addAllowedPairData(applied, eng9.id, span1.id);
    const nextEng9 = courseByCode(next, "ENG9");
    const nextSpan1 = courseByCode(next, "SPAN1");
    expect(coursesConflict(nextEng9, nextSpan1)).toBe(false);
    expect(nextEng9.conflicts).not.toContain(nextSpan1.id);
    expect(nextSpan1.conflicts).not.toContain(nextEng9.id);
    expect(next.meta.allowedPairs).toEqual([["ENG9", "SPAN1"]]);

    const entry = allowedPairEntries(next).find((item) => item.key === "ENG9|SPAN1");
    expect(entry).toBeDefined();
    expect(entry?.source).toBe("planner");
    expect(entry?.courseIds).toEqual([
      courseByCode(next, "ENG9").id,
      courseByCode(next, "SPAN1").id,
    ]);

    // The list is still complete: the pair is allowed, not missing, and
    // reapplying the default list does not put the conflict back.
    expect(missingDefaultPairs(next)).toHaveLength(0);
    expect(missingDefaultPairs(next).map(([a, b]) => `${a}+${b}`)).not.toContain("ENG9+SPAN1");
    const reapplied = addConflictPairsData(next, CONFIRMED_CONFLICT_PAIRS);
    expect(reapplied.added).toBe(0);
    expect(coursesConflict(courseByCode(reapplied.data, "ENG9"), courseByCode(reapplied.data, "SPAN1"))).toBe(
      false,
    );
    expect(reapplied.data.meta.allowedPairs).toEqual([["ENG9", "SPAN1"]]);
  });

  test("allowing a pair before the list is applied keeps it out of the missing pairs", () => {
    const base = createSchoolData();
    const school = { ...base, courses: base.courses.map((course) => ({ ...course, conflicts: [] })) };
    const eng9 = courseByCode(school, "ENG9");
    const span1 = courseByCode(school, "SPAN1");
    const withAllowance = addAllowedPairData(school, eng9.id, span1.id);
    const missing = missingDefaultPairs(withAllowance);
    expect(missing).toHaveLength(180);
    expect(missing.map(([a, b]) => `${a}+${b}`)).not.toContain("ENG9+SPAN1");
    const applied = addConflictPairsData(withAllowance, missing);
    expect(applied.added).toBe(180);
    expect(conflictPairs(applied.data.courses)).toHaveLength(180);
    expect(coursesConflict(courseByCode(applied.data, "ENG9"), courseByCode(applied.data, "SPAN1"))).toBe(
      false,
    );
  });

  test("removing an allowance puts the conflict back on both courses", () => {
    const applied = withDefaultConflicts();
    const eng9 = courseByCode(applied, "ENG9");
    const span1 = courseByCode(applied, "SPAN1");
    const allowed = addAllowedPairData(applied, eng9.id, span1.id);
    expect(coursesConflict(courseByCode(allowed, "ENG9"), courseByCode(allowed, "SPAN1"))).toBe(false);

    const restored = removeAllowedPairData(allowed, eng9.id, span1.id);
    expect(coursesConflict(courseByCode(restored, "ENG9"), courseByCode(restored, "SPAN1"))).toBe(true);
    expect(courseByCode(restored, "ENG9").conflicts).toContain(span1.id);
    expect(courseByCode(restored, "SPAN1").conflicts).toContain(eng9.id);
    expect(restored.meta.allowedPairs ?? []).toEqual([]);
    expect(allowedPairEntries(restored).some((item) => item.key === "ENG9|SPAN1")).toBe(false);
    // It is now a conflict on the planner again, so nothing is missing from the list.
    expect(missingDefaultPairs(restored)).toHaveLength(0);
  });

  test("a shipped correction can be removed and restored without adding a duplicate record", () => {
    const applied = withDefaultConflicts();
    const eng10 = courseByCode(applied, "ENG10");
    const heng = courseByCode(applied, "HENG910");
    expect(coursesConflict(eng10, heng)).toBe(false);
    const shippedBefore = allowedPairEntries(applied).find((item) => item.key === "ENG10|HENG910");
    expect(shippedBefore?.source).toBe("shipped");

    const revoked = removeAllowedPairData(applied, eng10.id, heng.id);
    expect(coursesConflict(courseByCode(revoked, "ENG10"), courseByCode(revoked, "HENG910"))).toBe(true);
    expect(allowedPairEntries(revoked).some((item) => item.key === "ENG10|HENG910")).toBe(false);

    const restored = addAllowedPairData(revoked, eng10.id, heng.id);
    expect(coursesConflict(courseByCode(restored, "ENG10"), courseByCode(restored, "HENG910"))).toBe(false);
    // The shipped list already records this correction, so no in-app duplicate is stored.
    expect(restored.meta.allowedPairs ?? []).toEqual([]);
    const entry = allowedPairEntries(restored).find((item) => item.key === "ENG10|HENG910");
    expect(entry?.source).toBe("shipped");
    expect(allowedPairEntries(restored).filter((item) => item.key === "ENG10|HENG910")).toHaveLength(1);
    expect(applied.meta.allowedPairs ?? []).toEqual([]);
  });

  test("allowing a pair also clears a temporary override on it", () => {
    const applied = withDefaultConflicts();
    const eng9 = courseByCode(applied, "ENG9");
    const span1 = courseByCode(applied, "SPAN1");
    // Simulate an override left on the pair before it was allowed permanently.
    const overridden: PlannerData = {
      ...applied,
      courses: applied.courses.map((course) => {
        if (course.id !== eng9.id && course.id !== span1.id) return course;
        const other = course.id === eng9.id ? span1.id : eng9.id;
        return { ...course, allowedWith: [other] };
      }),
    };
    expect(pairAllowed(courseByCode(overridden, "ENG9"), courseByCode(overridden, "SPAN1"))).toBe(true);
    const allowed = addAllowedPairData(overridden, eng9.id, span1.id);
    expect(courseByCode(allowed, "ENG9").allowedWith ?? []).toEqual([]);
    expect(courseByCode(allowed, "SPAN1").allowedWith ?? []).toEqual([]);
    expect(applied.courses).not.toBe(allowed.courses);
  });
});
