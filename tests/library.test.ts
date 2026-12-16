import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  cleanSaveName,
  newSaveId,
  saveFileName,
  saveFileSlug,
  sortSaves,
  uniqueSaveName,
} from "../src/lib/library";
import { conflictPairs } from "../src/lib/conflicts";
import { CONFIRMED_CONFLICT_PAIRS } from "../src/lib/default-exclusions";
import { CATALOG_SIZE, CATALOG_VERSION } from "../src/lib/catalog";
import {
  createDefaultTeachers,
  createSchoolData,
  applyDefaultCourseAssignmentsData,
  applyDefaultStaffData,
  hasShippedCourseAssignments,
  isShippedStaffRoster,
} from "../src/lib/demo";
import { planStartup } from "../src/lib/startup";

const require = createRequire(import.meta.url);
const { createFileLibrary, fileNameFor, SAVE_ID } = require("../electron/library-store.cjs") as {
  createFileLibrary: (dir: string) => {
    folder: () => string;
    list: () => { activeId: string | null; saves: { id: string; name: string; createdAt: string; updatedAt: string }[] };
    read: (id: string) => { id: string; name: string; data: { teachers: unknown[] } } | null;
    write: (record: unknown) => { id: string; name: string; createdAt: string; updatedAt: string };
    remove: (id: string) => void;
    setActive: (id: string | null) => void;
  };
  fileNameFor: (name: string, id: string) => string;
  SAVE_ID: RegExp;
};

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "classhole-library-"));
}

function record(id: string, name: string, updatedAt = "2026-01-02T00:00:00.000Z", data?: unknown) {
  return {
    id,
    name,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt,
    data: data ?? createSchoolData(),
  };
}

describe("named save helpers", () => {
  test("names are trimmed, collapsed and capped at 60 characters", () => {
    expect(cleanSaveName("  Ridgeview   High  ")).toBe("Ridgeview High");
    expect(cleanSaveName("x".repeat(100)).length).toBe(60);
  });

  test("blank names fall back to Untitled planner", () => {
    expect(uniqueSaveName([], "   ")).toBe("Untitled planner");
  });

  test("duplicate names get a number, ignoring case", () => {
    const existing = [{ name: "Ridgeview" }, { name: "Ridgeview (2)" }];
    expect(uniqueSaveName(existing, "ridgeview")).toBe("ridgeview (3)");
    expect(uniqueSaveName(existing, "Other School")).toBe("Other School");
  });

  test("file slugs are safe on every OS and keep the id in the name", () => {
    expect(saveFileSlug("École St. Mary / 2026")).toBe("ecole-st-mary-2026");
    expect(saveFileSlug("!!!")).toBe("planner");
    expect(saveFileName("My School", "save-abcd1234")).toBe("my-school-save-abcd1234.json");
    expect(fileNameFor("My School", "save-abcd1234")).toBe("my-school-save-abcd1234.json");
  });

  test("new save ids match the pattern the desktop store accepts", () => {
    for (let i = 0; i < 20; i += 1) expect(SAVE_ID.test(newSaveId())).toBe(true);
  });

  test("saves sort by most recently edited first", () => {
    const sorted = sortSaves([
      { id: "a", name: "A", createdAt: "x", updatedAt: "2026-01-01T00:00:00.000Z" },
      { id: "b", name: "B", createdAt: "x", updatedAt: "2026-03-01T00:00:00.000Z" },
    ]);
    expect(sorted.map((save) => save.id)).toEqual(["b", "a"]);
  });
});

describe("desktop file library", () => {
  test("writes one JSON per save plus library.json in the saves folder", () => {
    const dir = tempDir();
    const lib = createFileLibrary(dir);
    const data = createSchoolData();
    lib.write(record("save-abcd1234", "Ridgeview School", undefined, data));
    lib.setActive("save-abcd1234");

    const files = fs.readdirSync(dir).sort();
    expect(files).toEqual(["library.json", "ridgeview-school-save-abcd1234.json"]);
    const payload = JSON.parse(fs.readFileSync(path.join(dir, "ridgeview-school-save-abcd1234.json"), "utf8"));
    expect(payload.id).toBe("save-abcd1234");
    expect(payload.name).toBe("Ridgeview School");
    expect(payload.data.teachers.length).toBe(14);

    const index = JSON.parse(fs.readFileSync(path.join(dir, "library.json"), "utf8"));
    expect(index.version).toBe(1);
    expect(index.activeId).toBe("save-abcd1234");
    expect(index.saves).toHaveLength(1);
    expect(index.saves[0].file).toBe("ridgeview-school-save-abcd1234.json");

    const listed = lib.list();
    expect(listed.activeId).toBe("save-abcd1234");
    expect(listed.saves[0].name).toBe("Ridgeview School");

    const read = lib.read("save-abcd1234");
    expect(read?.data.teachers.length).toBe(14);
    expect(fs.readdirSync(dir).some((file) => file.endsWith(".tmp"))).toBe(false);
  });

  test("renaming a save updates the name but keeps its file, so links stay valid", () => {
    const dir = tempDir();
    const lib = createFileLibrary(dir);
    lib.write(record("save-aaaa1111", "First Name"));
    const before = fs.readdirSync(dir).sort();
    expect(before).toContain("first-name-save-aaaa1111.json");

    lib.write(record("save-aaaa1111", "Second Name", "2026-02-01T00:00:00.000Z"));
    const after = fs.readdirSync(dir).sort();
    expect(after).toContain("first-name-save-aaaa1111.json");
    expect(after).not.toContain("second-name-save-aaaa1111.json");
    expect(lib.list().saves[0].name).toBe("Second Name");
    expect(lib.read("save-aaaa1111")?.name).toBe("Second Name");
    // A rename is not a new save: creation time is kept.
    expect(lib.list().saves[0].createdAt).toBe("2026-01-01T00:00:00.000Z");
  });

  test("removing the active save deletes its file and clears the active id", () => {
    const dir = tempDir();
    const lib = createFileLibrary(dir);
    lib.write(record("save-aaaa1111", "One"));
    lib.write(record("save-bbbb2222", "Two"));
    lib.setActive("save-aaaa1111");
    lib.remove("save-aaaa1111");

    expect(lib.list().activeId).toBeNull();
    expect(lib.list().saves.map((save) => save.id)).toEqual(["save-bbbb2222"]);
    expect(fs.existsSync(path.join(dir, "one-save-aaaa1111.json"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "two-save-bbbb2222.json"))).toBe(true);

    lib.remove("save-bbbb2222");
    expect(lib.list().saves).toEqual([]);
  });

  test("bad ids and path escapes are refused before touching disk", () => {
    const dir = tempDir();
    const lib = createFileLibrary(dir);
    expect(() => lib.write(record("save-OK", "Bad"))).toThrow();
    expect(() => lib.write(record("../escape", "Bad"))).toThrow();
    expect(lib.read("../escape")).toBeNull();
    expect(lib.read("save-nothere")).toBeNull();
    lib.remove("../escape");
    expect(lib.list().saves).toEqual([]);
  });

  test("a corrupt index or hand-edited file entry never loads outside the folder", () => {
    const dir = tempDir();
    const lib = createFileLibrary(dir);
    fs.writeFileSync(path.join(dir, "library.json"), "{not json");
    expect(lib.list()).toEqual({ activeId: null, saves: [] });

    fs.writeFileSync(
      path.join(dir, "library.json"),
      JSON.stringify({
        version: 1,
        activeId: "save-good4444",
        saves: [
          { id: "save-good4444", name: "Good", file: "good-save-good4444.json", createdAt: "a", updatedAt: "b" },
          { id: "save-evil5555", name: "Evil", file: "../outside.json", createdAt: "a", updatedAt: "b" },
        ],
      }),
    );
    const listed = lib.list();
    expect(listed.saves.map((save) => save.id)).toEqual(["save-good4444"]);
    expect(lib.read("save-evil5555")).toBeNull();
  });

  test("two libraries in the same folder see each other's saves", () => {
    const dir = tempDir();
    createFileLibrary(dir).write(record("save-aaaa1111", "Shared"));
    const second = createFileLibrary(dir);
    expect(second.list().saves[0].name).toBe("Shared");
    expect(second.read("save-aaaa1111")?.name).toBe("Shared");
  });
});

describe("shipped defaults helpers", () => {
  test("the shipped school uses the default roster, the catalog chart and all 181 conflicts", () => {
    const school = createSchoolData();
    expect(school.teachers).toHaveLength(14);
    expect(isShippedStaffRoster(school.teachers)).toBe(true);
    expect(hasShippedCourseAssignments(school)).toBe(true);
    expect(school.courses).toHaveLength(CATALOG_SIZE);
    expect(conflictPairs(school.courses)).toHaveLength(CONFIRMED_CONFLICT_PAIRS.length);
    expect(CONFIRMED_CONFLICT_PAIRS.length).toBe(181);
  });

  test("an edited roster is not mistaken for the shipped one", () => {
    const school = createSchoolData();
    const renamed = school.teachers.map((teacher, index) =>
      index === 0 ? { ...teacher, name: `${teacher.name} (real)` } : teacher,
    );
    expect(isShippedStaffRoster(renamed)).toBe(false);
    expect(isShippedStaffRoster(renamed.slice(1))).toBe(false);
    expect(isShippedStaffRoster(createDefaultTeachers())).toBe(true);
  });

  test("applyDefaultStaffData puts the shipped roster back and drops ghost classes", () => {
    const school = createSchoolData();
    const custom = {
      ...school.teachers[0],
      id: "t-custom",
      name: "Ms. Custom",
      prepPins: [],
      unavailable: [],
    };
    const edited = {
      ...school,
      teachers: [custom, ...createDefaultTeachers().slice(1)],
      courses: school.courses.map((course) =>
        course.code === "WOOD" ? { ...course, staff: ["t-shop", "t-custom"] } : course,
      ),
      placements: [
        ...school.placements.slice(0, 3).map((placement, index) =>
          index === 0 ? { ...placement, teacherId: "t-custom" } : placement,
        ),
        {
          ...school.placements[0],
          id: "p-ghost-teacher",
          teacherId: "t-gone",
        },
      ],
    };
    const restored = applyDefaultStaffData(edited);
    expect(restored.teachers).toHaveLength(14);
    expect(isShippedStaffRoster(restored.teachers)).toBe(true);
    expect(restored.placements.some((placement) => placement.teacherId === "t-custom")).toBe(false);
    expect(restored.placements.some((placement) => placement.teacherId === "t-gone")).toBe(false);
    // The custom course itself is not thrown away.
    expect(restored.courses).toHaveLength(CATALOG_SIZE);
    expect(restored.courses.find((course) => course.code === "WOOD")?.staff).toEqual(["t-shop"]);
  });

  test("applyDefaultCourseAssignmentsData restores the chart and filters stale classes", () => {
    const school = createSchoolData();
    const edited = {
      ...school,
      courses: school.courses.map((course) =>
        course.code === "WOOD"
          ? { ...course, staff: [], sections: 0 }
          : course.code === "ARTS"
            ? { ...course, sections: 5 }
            : course,
      ),
      placements: [
        ...school.placements,
        { ...school.placements[0], id: "p-extra-section", courseId: school.courses.find((c) => c.code === "WOOD")!.id, section: 1 },
      ],
    };
    expect(hasShippedCourseAssignments(edited)).toBe(false);

    const restored = applyDefaultCourseAssignmentsData(edited);
    expect(hasShippedCourseAssignments(restored)).toBe(true);
    expect(restored.courses.find((course) => course.code === "WOOD")?.staff).toEqual(["t-shop"]);
    expect(restored.courses.find((course) => course.code === "ARTS")?.sections).toBe(
      school.courses.find((course) => course.code === "ARTS")?.sections,
    );
    // Every surviving class belongs to a running section of a course its teacher teaches.
    for (const placement of restored.placements) {
      const course = restored.courses.find((item) => item.id === placement.courseId)!;
      expect(course.staff).toContain(placement.teacherId);
      expect(placement.section).toBeGreaterThanOrEqual(1);
      expect(placement.section).toBeLessThanOrEqual(course.sections);
    }
  });

  test("a custom course with a missing teacher is kept but unlinked", () => {
    const school = createSchoolData();
    const customCourse = {
      ...school.courses[0],
      id: "c-custom",
      code: "CUSTOM",
      name: "Custom Course",
      staff: ["t-gone", "t-shop"],
      sections: 1,
    };
    const withCustom = { ...school, courses: [...school.courses, customCourse] };
    const restored = applyDefaultCourseAssignmentsData(withCustom);
    const kept = restored.courses.find((course) => course.id === "c-custom");
    expect(kept).toBeDefined();
    expect(kept?.staff).toEqual(["t-shop"]);
  });
});

describe("upgrade from an old save", () => {
  function legacySave(overrides: Partial<ReturnType<typeof createSchoolData>["meta"]> = {}) {
    const school = createSchoolData();
    return {
      ...school,
      courses: school.courses.map((course) => ({ ...course, conflicts: [] as string[] })),
      meta: {
        ...school.meta,
        catalogVersion: CATALOG_VERSION - 1,
        setupComplete: false,
        conflictsCleared: false,
        ...overrides,
      },
    };
  }

  test("an old save that never finished setup gets the 181 default conflicts and reopens the wizard", () => {
    const plan = planStartup(legacySave(), false);
    expect(plan.data.courses).toHaveLength(CATALOG_SIZE);
    expect(conflictPairs(plan.data.courses)).toHaveLength(CONFIRMED_CONFLICT_PAIRS.length);
    expect(plan.firstOpen).toBe(true);
    expect(plan.notice).toContain("181");
    expect(plan.data.meta.catalogVersion).toBe(CATALOG_VERSION);
  });

  test("a save that explicitly cleared its conflicts is left empty", () => {
    const plan = planStartup(legacySave({ conflictsCleared: true }), false);
    expect(conflictPairs(plan.data.courses)).toHaveLength(0);
    expect(plan.firstOpen).toBe(true);
    expect(plan.notice ?? "").not.toContain("181");
  });

  test("a save that already finished setup keeps its own empty conflict list", () => {
    const plan = planStartup(legacySave({ setupComplete: true }), false);
    expect(conflictPairs(plan.data.courses)).toHaveLength(0);
    expect(plan.firstOpen).toBe(false);
  });

  test("a save with its own conflict pairs is never given the default list", () => {
    const save = legacySave();
    const [first, second] = save.courses;
    save.courses = save.courses.map((course) =>
      course.id === first.id
        ? { ...course, conflicts: [second.id] }
        : course.id === second.id
          ? { ...course, conflicts: [first.id] }
          : course,
    );
    const plan = planStartup(save, false);
    expect(conflictPairs(plan.data.courses)).toHaveLength(1);
    expect(plan.notice ?? "").not.toContain("181");
  });

  test("a current-version save is returned untouched", () => {
    const school = createSchoolData();
    const plan = planStartup(school, false);
    expect(plan.data).toBe(school);
    expect(plan.firstOpen).toBe(false);
  });
});
