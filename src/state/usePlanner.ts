import { useCallback, useEffect, useRef, useState } from "react";
import { createDemoData, createSchoolData, isUntouchedDemo } from "../lib/demo";
import { applyDefaultExclusions as applyShippedExclusions, CATALOG_VERSION, createCatalogCourses } from "../lib/catalog";
import { auditSchedule, checkPlacement, type Draft, type Issue } from "../lib/rules";
import { generateSchedule, type SolveResult } from "../lib/solver";
import { loadPlannerData, savePlannerData, savePlannerDataSync } from "../lib/storage";
import type { Course, Placement, PlannerData, Settings, Snapshot, Teacher } from "../lib/types";

export type SaveStatus = "loading" | "saving" | "saved" | "error";

function uid(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

export function stamp(): string {
  return new Date().toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export type PlaceResult = { ok: true; placement: Placement } | { ok: false; issues: Issue[] };

export interface PlannerApi {
  data: PlannerData;
  hydrated: boolean;
  saveStatus: SaveStatus;
  /** When the planner was last written to disk, or null before the first save. */
  lastSavedAt: Date | null;
  /** Write immediately instead of waiting for the short autosave delay. */
  saveNow: () => Promise<void>;
  issues: Issue[];
  canUndo: boolean;
  undo: () => void;
  place: (draft: Draft) => PlaceResult;
  move: (placementId: string, teacherId: string, periodId: string) => PlaceResult;
  remove: (placementId: string) => void;
  clearGrid: () => void;
  saveCourse: (course: Course) => Issue[];
  deleteCourse: (courseId: string) => void;
  saveTeacher: (teacher: Teacher) => void;
  deleteTeacher: (teacherId: string) => void;
  saveSettings: (settings: Settings) => void;
  generate: () => SolveResult;
  applyGenerated: (result: SolveResult) => Snapshot;
  saveCurrent: (name?: string) => Snapshot | null;
  restoreSnapshot: (snapshotId: string) => void;
  deleteSnapshot: (snapshotId: string) => void;
  renameSnapshot: (snapshotId: string, name: string) => void;
  importData: (data: PlannerData) => void;
  resetDemo: () => void;
  /** Merge the shipped catalog into this planner. Returns how many were added. */
  loadCatalog: () => number;
  /** Union the shipped exclusion list into this planner. Returns pairs added. */
  applyShippedExclusions: () => number;
  /** Set when a saved planner predates the school catalog. Cleared once shown. */
  catalogNotice: string | null;
  clearCatalogNotice: () => void;
  clearAll: () => void;
}

export function usePlanner(): PlannerApi {
  const [data, setData] = useState<PlannerData>(createSchoolData);
  const [hydrated, setHydrated] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("loading");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const past = useRef<Placement[][]>([]);
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    let alive = true;
    loadPlannerData().then((stored) => {
      if (!alive) return;
      if (stored && stored.meta.catalogVersion !== CATALOG_VERSION) {
        if (isUntouchedDemo(stored)) {
          // The app used to open on the 36-course example. Nothing of the user's
          // is in it, so opening on the school catalog instead is what they
          // expect; the next autosave stores the upgrade.
          const fresh = createSchoolData();
          dataRef.current = fresh;
          setData(fresh);
          setHydrated(true);
          return;
        }
        setCatalogNotice(
          "This planner was saved before the school catalog. Use Export ▾ → Add the school's course catalog to load all " +
            "82 courses; nothing you have edited is overwritten.",
        );
      }
      if (stored) {
        dataRef.current = stored;
        setData(stored);
      }
      setHydrated(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    setSaveStatus("saving");
    const timer = setTimeout(() => {
      savePlannerData(data)
        .then(() => {
          setSaveStatus("saved");
          setLastSavedAt(new Date());
        })
        .catch(() => setSaveStatus("error"));
    }, 300);
    return () => clearTimeout(timer);
  }, [data, hydrated]);

  const saveNow = useCallback(async () => {
    setSaveStatus("saving");
    try {
      await savePlannerData(dataRef.current);
      setSaveStatus("saved");
      setLastSavedAt(new Date());
    } catch {
      setSaveStatus("error");
      throw new Error("Could not write the planner to local storage.");
    }
  }, []);

  // Closing the window can beat the autosave delay, so write synchronously on
  // the way out rather than trusting the timer.
  useEffect(() => {
    const flush = () => savePlannerDataSync(dataRef.current);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const commit = useCallback((next: PlannerData) => {
    dataRef.current = next;
    setData(next);
  }, []);

  const remember = useCallback(() => {
    past.current = [...past.current.slice(-29), dataRef.current.placements];
    setCanUndo(true);
  }, []);

  const undo = useCallback(() => {
    const previous = past.current.pop();
    if (!previous) return;
    commit({ ...dataRef.current, placements: previous });
    setCanUndo(past.current.length > 0);
  }, [commit]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  const place = useCallback(
    (draft: Draft): PlaceResult => {
      const current = dataRef.current;
      const issues = checkPlacement(current, draft);
      if (issues.length) return { ok: false, issues };
      const takenAtCell = current.placements.some(
        (placement) =>
          placement.periodId === draft.periodId && placement.teacherId === draft.teacherId,
      );
      if (takenAtCell) {
        return {
          ok: false,
          issues: [
            {
              key: "cell-taken",
              kind: "Cell occupied",
              title: "That cell already holds a class",
              detail: "Remove or move the existing class before adding another one to this cell.",
              courseIds: [draft.courseId],
            },
          ],
        };
      }
      const course = current.courses.find((item) => item.id === draft.courseId);
      let section = draft.section;
      if (course && course.sections > 1) {
        const used = new Set(
          current.placements
            .filter((placement) => placement.courseId === course.id)
            .map((placement) => placement.section),
        );
        section = 1;
        while (used.has(section) && section <= course.sections) section += 1;
      }
      const placement: Placement = {
        id: uid("pl"),
        courseId: draft.courseId,
        teacherId: draft.teacherId,
        periodId: draft.periodId,
        section,
      };
      remember();
      commit({
        ...current,
        placements: [...current.placements, placement],
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
      return { ok: true, placement };
    },
    [commit, remember],
  );

  const move = useCallback(
    (placementId: string, teacherId: string, periodId: string): PlaceResult => {
      const current = dataRef.current;
      const existing = current.placements.find((placement) => placement.id === placementId);
      if (!existing) {
        return {
          ok: false,
          issues: [
            {
              key: "missing",
              kind: "Placement missing",
              title: "That class is no longer on the grid",
              detail: "Reload the grid and try again.",
              courseIds: [],
            },
          ],
        };
      }
      const issues = checkPlacement(
        current,
        { courseId: existing.courseId, teacherId, periodId, section: existing.section },
        existing.id,
      );
      if (existing.periodId !== periodId || existing.teacherId !== teacherId) {
        const collision = current.placements.some(
          (placement) =>
            placement.id !== placementId &&
            placement.periodId === periodId &&
            placement.teacherId === teacherId,
        );
        if (collision && issues.length === 0) {
          issues.push({
            key: "cell-taken",
            kind: "Cell occupied",
            title: "That cell already holds a class",
            detail: "Drop onto an empty cell, or move the existing class first.",
            courseIds: [existing.courseId],
          });
        }
      }
      if (issues.length) return { ok: false, issues };
      remember();
      const next = current.placements.map((placement) =>
        placement.id === placementId ? { ...placement, teacherId, periodId } : placement,
      );
      commit({ ...current, placements: next });
      return { ok: true, placement: next.find((placement) => placement.id === placementId)! };
    },
    [commit, remember],
  );

  const remove = useCallback(
    (placementId: string) => {
      const current = dataRef.current;
      remember();
      commit({
        ...current,
        placements: current.placements.filter((placement) => placement.id !== placementId),
      });
    },
    [commit, remember],
  );

  const clearGrid = useCallback(() => {
    const current = dataRef.current;
    if (current.placements.length === 0) return;
    remember();
    commit({ ...current, placements: [] });
  }, [commit, remember]);

  const saveCourse = useCallback(
    (course: Course): Issue[] => {
      const current = dataRef.current;
      const courses = current.courses.map((item) => ({
        ...item,
        conflicts: [...item.conflicts],
      }));
      const exists = courses.some((item) => item.id === course.id);
      if (exists) {
        const index = courses.findIndex((item) => item.id === course.id);
        const previous = courses[index];
        courses[index] = {
          ...previous,
          ...course,
          conflicts: [...new Set(course.conflicts)],
          periods: [...new Set(course.periods)],
          staff: [...new Set(course.staff)],
          grades: [...new Set(course.grades)].sort((a, b) => a - b),
        };
      } else {
        courses.push(course);
      }
      for (const other of courses) {
        if (other.id === course.id) continue;
        const desired = course.conflicts.includes(other.id);
        const has = other.conflicts.includes(course.id);
        if (desired && !has) other.conflicts.push(course.id);
        if (!desired && has) other.conflicts = other.conflicts.filter((id) => id !== course.id);
      }
      const next: PlannerData = {
        ...current,
        courses,
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      };
      commit(next);
      return auditSchedule(next);
    },
    [commit],
  );

  const deleteCourse = useCallback(
    (courseId: string) => {
      const current = dataRef.current;
      remember();
      commit({
        ...current,
        courses: current.courses
          .filter((course) => course.id !== courseId)
          .map((course) => ({
            ...course,
            conflicts: course.conflicts.filter((id) => id !== courseId),
          })),
        placements: current.placements.filter((placement) => placement.courseId !== courseId),
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
    },
    [commit, remember],
  );

  const saveTeacher = useCallback(
    (teacher: Teacher) => {
      const current = dataRef.current;
      const exists = current.teachers.some((item) => item.id === teacher.id);
      commit({
        ...current,
        teachers: exists
          ? current.teachers.map((item) => (item.id === teacher.id ? teacher : item))
          : [...current.teachers, teacher],
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
    },
    [commit],
  );

  const deleteTeacher = useCallback(
    (teacherId: string) => {
      const current = dataRef.current;
      remember();
      commit({
        ...current,
        teachers: current.teachers.filter((teacher) => teacher.id !== teacherId),
        courses: current.courses.map((course) => ({
          ...course,
          staff: course.staff.filter((id) => id !== teacherId),
        })),
        placements: current.placements.filter(
          (placement) => placement.teacherId !== teacherId,
        ),
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
    },
    [commit, remember],
  );

  const saveSettings = useCallback(
    (settings: Settings) => {
      const current = dataRef.current;
      const valid = new Set(settings.periods.map((period) => period.id));
      remember();
      commit({
        ...current,
        settings,
        placements: current.placements.filter((placement) => valid.has(placement.periodId)),
        courses: current.courses.map((course) => ({
          ...course,
          periods: course.periods.filter((id) => valid.has(id)),
        })),
        teachers: current.teachers.map((teacher) => ({
          ...teacher,
          unavailable: teacher.unavailable.filter((id) => valid.has(id)),
        })),
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
    },
    [commit, remember],
  );

  const generate = useCallback(
    (): SolveResult => generateSchedule(dataRef.current, dataRef.current.meta.nextRun),
    [],
  );

  const applyGenerated = useCallback(
    (result: SolveResult): Snapshot => {
      const current = dataRef.current;
      const snapshot: Snapshot = {
        id: uid("snap"),
        name: `Run ${current.meta.nextRun}`,
        createdAt: new Date().toISOString(),
        origin: "generated",
        placements: result.placements.map((placement) => ({ ...placement })),
      };
      remember();
      commit({
        ...current,
        placements: result.placements.map((placement) => ({ ...placement })),
        snapshots: [snapshot, ...current.snapshots].slice(0, 40),
        meta: {
          nextRun: current.meta.nextRun + 1,
          updatedAt: new Date().toISOString(),
        },
      });
      return snapshot;
    },
    [commit, remember],
  );

  const saveCurrent = useCallback(
    (name?: string): Snapshot | null => {
      const current = dataRef.current;
      if (current.placements.length === 0) return null;
      const snapshot: Snapshot = {
        id: uid("snap"),
        name: name?.trim() || `Saved grid ${current.snapshots.length + 1}`,
        createdAt: new Date().toISOString(),
        origin: "manual",
        placements: current.placements.map((placement) => ({ ...placement })),
      };
      commit({
        ...current,
        snapshots: [snapshot, ...current.snapshots].slice(0, 40),
      });
      return snapshot;
    },
    [commit],
  );

  const restoreSnapshot = useCallback(
    (snapshotId: string) => {
      const current = dataRef.current;
      const snapshot = current.snapshots.find((item) => item.id === snapshotId);
      if (!snapshot) return;
      remember();
      commit({
        ...current,
        placements: snapshot.placements.map((placement) => ({ ...placement })),
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
    },
    [commit, remember],
  );

  const deleteSnapshot = useCallback(
    (snapshotId: string) => {
      const current = dataRef.current;
      commit({
        ...current,
        snapshots: current.snapshots.filter((snapshot) => snapshot.id !== snapshotId),
      });
    },
    [commit],
  );

  const renameSnapshot = useCallback(
    (snapshotId: string, name: string) => {
      const current = dataRef.current;
      commit({
        ...current,
        snapshots: current.snapshots.map((snapshot) =>
          snapshot.id === snapshotId
            ? { ...snapshot, name: name.trim() || snapshot.name }
            : snapshot,
        ),
      });
    },
    [commit],
  );

  const importData = useCallback(
    (next: PlannerData) => {
      past.current = [];
      setCanUndo(false);
      commit({ ...next, meta: { ...next.meta, updatedAt: new Date().toISOString() } });
    },
    [commit],
  );

  /**
   * Union the shipped course exclusions into the open planner.
   *
   * Add-only, so it cannot erase a conflict someone set by hand. Running it
   * twice changes nothing.
   */
  const applyShippedExclusionsNow = useCallback(() => {
    const current = dataRef.current;
    const courses = current.courses.map((course) => ({ ...course, conflicts: [...course.conflicts] }));
    const added = applyShippedExclusions(courses);
    if (added === 0) return 0;
    remember();
    commit({ ...current, courses, meta: { ...current.meta, updatedAt: new Date().toISOString() } });
    return added / 2;
  }, [commit, remember]);

  /**
   * Add the school's catalog to whatever planner is already open.
   *
   * A saved planner keeps its own course list, so without this an existing user
   * would never see the shipped catalog. Courses are matched by code, so it is
   * safe to run more than once and never overwrites an edited course.
   */
  const loadCatalog = useCallback(() => {
    const current = dataRef.current;
    const periodIds = current.settings.periods.filter((period) => period.enabled).map((period) => period.id);
    const existing = new Set(current.courses.map((course) => course.code.trim().toUpperCase()));
    const additions = createCatalogCourses(periodIds).filter((course) => !existing.has(course.code));
    if (additions.length === 0) return 0;
    remember();
    commit({ ...current, courses: [...current.courses, ...additions] });
    return additions.length;
  }, [commit, remember]);

  const resetDemo = useCallback(() => {
    past.current = [];
    setCanUndo(false);
    const demo = createDemoData();
    commit({ ...demo, snapshots: [] });
  }, [commit]);

  /**
   * Wipe the planner back to a blank slate: no staff, no classes, no versions.
   * The school's catalog is kept, because it is reference data rather than
   * work in progress — clearing it would force a re-entry after every reset.
   */
  const clearAll = useCallback(() => {
    past.current = [];
    setCanUndo(false);
    const current = dataRef.current;
    const periodIds = current.settings.periods.filter((period) => period.enabled).map((period) => period.id);
    commit({
      ...current,
      teachers: [],
      courses: createCatalogCourses(periodIds),
      placements: [],
      snapshots: [],
      meta: { nextRun: 1, updatedAt: new Date().toISOString() },
    });
  }, [commit]);

  return {
    data,
    hydrated,
    saveStatus,
    lastSavedAt,
    saveNow,
    issues: hydrated ? auditSchedule(data) : [],
    canUndo,
    undo,
    place,
    move,
    remove,
    clearGrid,
    saveCourse,
    deleteCourse,
    saveTeacher,
    deleteTeacher,
    saveSettings,
    generate,
    applyGenerated,
    saveCurrent,
    restoreSnapshot,
    deleteSnapshot,
    renameSnapshot,
    importData,
    resetDemo,
    loadCatalog,
    applyShippedExclusions: applyShippedExclusionsNow,
    catalogNotice,
    clearCatalogNotice: () => setCatalogNotice(null),
    clearAll,
  };
}
