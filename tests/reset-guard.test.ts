import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSchoolData } from "../src/lib/demo";
import { generateSchedule } from "../src/lib/solver";
import { structuralIssues } from "../src/lib/rules";
import type { PlannerData } from "../src/lib/types";

const SRC = join(import.meta.dir, "..", "src");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

/**
 * These two promises are what stop "the program found a schedule" from meaning
 * "the program deleted the rules that were in the way":
 *
 *   1. Only a person can clear the shipped rows. The search cannot import the
 *      module that does it, so no code path inside the solver can reach it.
 *   2. Generating a schedule never writes to the planner. It returns a layout;
 *      applying it is a separate decision the user makes.
 *
 * Both are checked here rather than trusted, because a convenient import is
 * exactly how the first one would quietly break.
 */
describe("the search cannot reset its way to a schedule", () => {
  test("no scheduling module imports the reset actions", () => {
    const allowed = new Set([
      join(SRC, "state", "usePlanner.ts"),
      join(SRC, "components", "FreshStart.tsx"),
      join(SRC, "App.tsx"),
    ]);
    const offenders = walk(SRC)
      .filter((file) => !allowed.has(file))
      .filter((file) => {
        const text = readFileSync(file, "utf8");
        return /from\s+["'][^"']*\/?reset["']/.test(text) || /from\s+["']\.\/reset["']/.test(text);
      });
    expect(offenders.map((file) => file.replace(SRC, "src"))).toEqual([]);
  });

  test("the solver and rule engine do not even reference the clear helpers", () => {
    for (const name of ["solver.ts", "rules.ts", "conflicts.ts", "catalog.ts", "demo.ts", "startup.ts"]) {
      const text = readFileSync(join(SRC, "lib", name), "utf8");
      for (const helper of ["clearDefaults", "clearDefaultTeachers", "clearDefaultCourses", "clearDefaultConflicts"]) {
        expect({ name, helper, found: text.includes(helper) }).toEqual({ name, helper, found: false });
      }
    }
  });

  test("generating leaves the planner untouched, even when the rules cannot be met", () => {
    const base = createSchoolData();
    // An impossible week: the staff cannot cover the classes.
    const impossible: PlannerData = {
      ...base,
      teachers: base.teachers.slice(0, 2),
    };
    expect(structuralIssues(impossible).some((issue) => issue.key === "teacher-capacity")).toBe(true);

    const before = JSON.stringify(impossible);
    const result = generateSchedule(impossible, 5);

    // Nothing was deleted to make room: the roster and conflicts are as they were.
    expect(JSON.stringify(impossible)).toBe(before);
    expect(impossible.teachers).toHaveLength(2);

    // And it says so instead of pretending.
    expect(result.complete).toBe(false);
    expect(result.exhausted).toBe(true);
  });

  test("a frozen planner can still be searched, so the solver writes nothing", () => {
    const base = createSchoolData();
    const freeze = <T,>(value: T): T => {
      if (value && typeof value === "object") {
        for (const key of Object.keys(value)) freeze((value as Record<string, unknown>)[key]);
        Object.freeze(value);
      }
      return value;
    };
    // Strict-mode code throws on a write to a frozen object, so a passing run
    // here means the search produced its layout without touching the planner.
    const frozen = freeze(structuredClone(base));
    expect(() => generateSchedule(frozen, 3)).not.toThrow();
  });

  test("a conflict-free run does not rewrite the conflict matrix", () => {
    const data = createSchoolData();
    const pairsBefore = data.courses.reduce((sum, course) => sum + course.conflicts.length, 0);
    generateSchedule(data, 2);
    const pairsAfter = data.courses.reduce((sum, course) => sum + course.conflicts.length, 0);
    expect(pairsAfter).toBe(pairsBefore);
  });
});
