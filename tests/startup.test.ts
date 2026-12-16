import { describe, expect, test } from "bun:test";
import { CATALOG_SIZE, CATALOG_VERSION, missingCatalogCount } from "../src/lib/catalog";
import { createDemoData, createSchoolData } from "../src/lib/demo";
import { planStartup, pruneDangling } from "../src/lib/startup";

/** The 36-course example, stamped with the current version — the exact save that stuck users on old data. */
function staleDemoClaimingCurrentVersion() {
  const demo = createDemoData();
  return { ...demo, meta: { ...demo.meta, catalogVersion: CATALOG_VERSION } };
}

describe("startup", () => {
  test("first visit opens the shipped school with the setup wizard eligible", () => {
    const plan = planStartup(null, false);
    expect(plan.data.courses.length).toBe(CATALOG_SIZE);
    expect(plan.data.teachers.length).toBe(14);
    expect(plan.notice).toBeNull();
    expect(plan.firstOpen).toBe(true);
  });

  test("an existing saved planner does not auto-open the setup wizard", () => {
    const stored = createSchoolData();
    const plan = planStartup(stored, false);
    expect(plan.firstOpen).toBe(false);
    const fresh = planStartup(stored, true);
    expect(fresh.firstOpen).toBe(true);
  });

  test("an untouched demo is replaced even when it claims the current catalog version", () => {
    const stored = staleDemoClaimingCurrentVersion();
    expect(stored.courses.length).toBe(36);

    const plan = planStartup(stored, false);
    expect(plan.data.courses.length).toBe(CATALOG_SIZE);
    expect(plan.data.teachers.length).toBe(14);
    // The old grid is not thrown away: it becomes a saved version.
    expect(plan.data.snapshots.some((snapshot) => snapshot.name === "Old 36-course example")).toBe(true);
  });

  test("a real edited planner is never overwritten", () => {
    const stored = createSchoolData();
    stored.courses[0] = { ...stored.courses[0], name: "Shop Projects — Renamed" };
    const plan = planStartup(stored, false);
    expect(plan.data.courses[0].name).toBe("Shop Projects — Renamed");
    expect(plan.data.teachers.length).toBe(14);
  });

  test("?fresh=1 replaces the open planner but keeps a version of its grid", () => {
    const stored = createSchoolData();
    const plan = planStartup(stored, true);
    expect(plan.data.courses.length).toBe(CATALOG_SIZE);
    expect(plan.data.placements.length).toBe(76);
    expect(plan.data.snapshots.some((snapshot) => snapshot.name.includes("before starting fresh"))).toBe(true);
    expect(plan.notice).toContain("Saved versions");
  });

  test("?fresh=1 with nothing saved just opens the shipped school", () => {
    const plan = planStartup(null, true);
    expect(plan.data.courses.length).toBe(CATALOG_SIZE);
    // Nothing was stored, so nothing needed saying.
    expect(plan.notice).toBeNull();
  });

  test("a pre-catalog school save gains only the missing courses", () => {
    const stored = createSchoolData();
    const trimmed = {
      ...stored,
      courses: stored.courses.filter((course) => course.code !== "HSELDH" && course.code !== "HSELDL"),
      meta: { ...stored.meta, catalogVersion: 1 },
    };
    const before = trimmed.courses.length;

    const plan = planStartup(trimmed, false);
    expect(plan.data.courses.length).toBe(before + 2);
    expect(plan.data.meta.catalogVersion).toBe(CATALOG_VERSION);
    expect(plan.notice).toContain("Added");
  });

  test("an untouched demo with no grid leaves no empty version behind", () => {
    const demo = staleDemoClaimingCurrentVersion();
    const plan = planStartup({ ...demo, placements: [], snapshots: [] }, false);
    expect(plan.data.snapshots).toHaveLength(0);
    expect(plan.data.placements.length).toBe(76);
  });
});

describe("missingCatalogCount", () => {
  test("the shipped school is missing nothing", () => {
    expect(missingCatalogCount(createSchoolData().courses)).toBe(0);
  });

  test("the 36-course example is reported as short", () => {
    // 21 of the example's 36 codes exist in the school catalog, so the rest are
    // absent. The count follows the shipped catalog rather than a fixed number.
    expect(missingCatalogCount(createDemoData().courses)).toBe(CATALOG_SIZE - 21);
  });

  test("matching ignores code case and padding", () => {
    const courses = createSchoolData().courses.map((course) => ({ ...course, code: ` ${course.code.toLowerCase()} ` }));
    expect(missingCatalogCount(courses)).toBe(0);
  });
});

describe("pruneDangling", () => {
  test("removes classes for deleted courses, teachers and periods", () => {
    const data = createSchoolData();
    const ghost = {
      ...data,
      placements: [
        ...data.placements,
        { id: "g1", courseId: "c-gone", teacherId: "t-shop", periodId: "p4", section: 1 },
        { id: "g2", courseId: "c-shop", teacherId: "t-gone", periodId: "p4", section: 1 },
        { id: "g3", courseId: "c-shop", teacherId: "t-shop", periodId: "p99", section: 1 },
      ],
    };
    const pruned = pruneDangling(ghost);
    expect(pruned.dropped).toBe(3);
    expect(pruned.data.placements).toHaveLength(data.placements.length);
  });

  test("removes duplicate ids and reports them separately", () => {
    const data = createSchoolData();
    const first = data.placements[0];
    const doubled = { ...data, placements: [...data.placements, { ...first }] };
    const pruned = pruneDangling(doubled);
    expect(pruned.duplicates).toBe(1);
    expect(pruned.dropped).toBe(0);
    expect(pruned.data.placements).toHaveLength(data.placements.length);
  });
});
