import { useCallback, useEffect, useRef, useState } from "react";
import { createDemoData, createSchoolData } from "../lib/demo";
import { dropLooseOverrides, sanitizeCourses } from "../lib/conflicts";
import {
  addAllowedPairData,
  addConflictPairsData,
  removeAllowedPairData,
} from "../lib/allowed-pairs";
import { createCatalogCourses } from "../lib/catalog";
import { auditSchedule, checkPlacement, type Draft, type Issue } from "../lib/rules";
import { oppositeTerms } from "../lib/types";
import { generateSchedule, type SolveResult } from "../lib/solver";
import { loadPlannerData, savePlannerData, savePlannerDataSync } from "../lib/storage";
import { clearDefaults, type Cleared } from "../lib/reset";
import { planStartup, pruneDangling } from "../lib/startup";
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
  /** Keep this exact class, teacher and column through the next rebuild. */
  toggleLock: (placementId: string) => boolean;
  unlockAll: () => number;
  clearGrid: () => void;
  saveCourse: (course: Course) => Issue[];
  /**
   * Let two conflicting courses share a column. The conflict stays recorded, so
   * the exception is visible and can be undone with `disallowPair`.
   */
  allowPair: (courseIdA: string, courseIdB: string) => void;
  disallowPair: (courseIdA: string, courseIdB: string) => void;
  deleteCourse: (courseId: string) => void;
  saveTeacher: (teacher: Teacher) => void;
  deleteTeacher: (teacherId: string) => void;
  saveSettings: (settings: Settings) => void;
  generate: () => SolveResult;
  applyGenerated: (result: SolveResult) => Snapshot;
  /**
   * Show a generated layout without filing it as a saved version. Used when the
   * user flips through alternatives and only wants to keep the one they like.
   */
  applyLayout: (result: SolveResult) => void;
  saveCurrent: (name?: string) => Snapshot | null;
  restoreSnapshot: (snapshotId: string) => { dropped: number };
  deleteSnapshot: (snapshotId: string) => void;
  renameSnapshot: (snapshotId: string, name: string) => void;
  importData: (data: PlannerData) => { dropped: number };
  resetDemo: () => void;
  /** Open the shipped school, keeping the current grid as a saved version. */
  openShippedSchool: () => Snapshot | null;
  /** Merge the shipped catalog into this planner. Returns how many were added. */
  loadCatalog: () => number;
  /** Add explicit conflict pairs by code. Returns how many pairs were added. */
  addConflictPairs: (pairs: [string, string][]) => number;
  /** Remove every course conflict. Returns how many pairs were cleared. */
  clearAllConflicts: () => number;
  /**
   * Permanently allow two conflicting courses to share a column: the conflict
   * edge is removed on both courses and the decision is saved in
   * `meta.allowedPairs` (unless it is one of the school's shipped corrections).
   */
  addAllowedPair: (courseIdA: string, courseIdB: string) => void;
  /** Take an allowance back, so the pair conflicts again. */
  removeAllowedPair: (courseIdA: string, courseIdB: string) => void;
  /** True when this load opened a fresh shipped school (first visit or ?fresh=1). */
  firstOpen: boolean;
  /** Stop the setup wizard from opening automatically on later loads. */
  markSetupComplete: () => void;
  /**
   * Remove the rows this build ships — placeholder staff, catalog courses and
   * the starting conflict matrix — leaving anything a person added. This is the
   * "truly fresh start" action.
   */
  resetDefaults: (picks: { teachers: boolean; courses: boolean; conflicts: boolean }) => Cleared;
  /** Set when a saved planner predates the school catalog. Cleared once shown. */
  catalogNotice: string | null;
  clearCatalogNotice: () => void;
}

export function usePlanner(): PlannerApi {
  const [data, setData] = useState<PlannerData>(createSchoolData);
  const [hydrated, setHydrated] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("loading");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const [firstOpen, setFirstOpen] = useState(false);
  const past = useRef<Placement[][]>([]);
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    let alive = true;
    // `?fresh=1` ignores the saved planner: a way out of a stale or wrong copy,
    // and a URL that no cached page can answer.
    const forceFresh =
      typeof location !== "undefined" && new URLSearchParams(location.search).has("fresh");
    loadPlannerData().then((stored) => {
      if (!alive) return;
      const plan = planStartup(stored, forceFresh);
      dataRef.current = plan.data;
      setData(plan.data);
      setFirstOpen(plan.firstOpen);
      if (plan.notice) setCatalogNotice(plan.notice);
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
      /**
       * A cell holds one class, or one fall and one spring class. This mirrors
       * the same rule in `checkPlacement`; keeping the old "one class per cell"
       * guard here would silently reject the fall/spring pair the rule engine
       * had just approved.
       */
      const course = current.courses.find((item) => item.id === draft.courseId);
      const mates = current.placements.filter(
        (placement) =>
          placement.periodId === draft.periodId && placement.teacherId === draft.teacherId,
      );
      const clash = mates.find((placement) => {
        const other = current.courses.find((item) => item.id === placement.courseId);
        return !course || !other || !oppositeTerms(course.term, other.term);
      });
      if (clash || mates.length >= 2) {
        return {
          ok: false,
          issues: [
            {
              key: "cell-taken",
              kind: "Cell occupied",
              title: "That cell already holds a class",
              detail:
                "A cell holds one class, or a fall class and a spring class. Remove or move the existing class, or change one course's term so the two do not overlap.",
              courseIds: [draft.courseId],
            },
          ],
        };
      }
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
        locked: false,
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
        const moving = current.courses.find((item) => item.id === existing.courseId);
        const mates = current.placements.filter(
          (placement) =>
            placement.id !== placementId &&
            placement.periodId === periodId &&
            placement.teacherId === teacherId,
        );
        const collision =
          mates.some((placement) => {
            const other = current.courses.find((item) => item.id === placement.courseId);
            return !moving || !other || !oppositeTerms(moving.term, other.term);
          }) || mates.length >= 2;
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

  const toggleLock = useCallback(
    (placementId: string): boolean => {
      const current = dataRef.current;
      const placement = current.placements.find((item) => item.id === placementId);
      if (!placement) return false;
      remember();
      const locked = !placement.locked;
      commit({
        ...current,
        placements: current.placements.map((item) =>
          item.id === placementId ? { ...item, locked } : item,
        ),
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
      return locked;
    },
    [commit, remember],
  );

  const unlockAll = useCallback((): number => {
    const current = dataRef.current;
    const count = current.placements.filter((placement) => placement.locked).length;
    if (count === 0) return 0;
    remember();
    commit({
      ...current,
      placements: current.placements.map((placement) => ({ ...placement, locked: false })),
    });
    return count;
  }, [commit, remember]);

  const clearGrid = useCallback(() => {
    const current = dataRef.current;
    if (current.placements.length === 0) return;
    remember();
    commit({ ...current, placements: [] });
  }, [commit, remember]);

  const allowPair = useCallback(
    (courseIdA: string, courseIdB: string) => {
      if (courseIdA === courseIdB) return;
      const current = dataRef.current;
      const next = current.courses.map((course) => {
        if (course.id !== courseIdA && course.id !== courseIdB) return course;
        const other = course.id === courseIdA ? courseIdB : courseIdA;
        return {
          ...course,
          allowedWith: [...new Set([...(course.allowedWith ?? []), other])],
        };
      });
      remember();
      commit({ ...current, courses: sanitizeCourses(next) });
    },
    [commit],
  );

  const disallowPair = useCallback(
    (courseIdA: string, courseIdB: string) => {
      const current = dataRef.current;
      const next = current.courses.map((course) => {
        if (course.id !== courseIdA && course.id !== courseIdB) return course;
        const other = course.id === courseIdA ? courseIdB : courseIdA;
        return {
          ...course,
          allowedWith: (course.allowedWith ?? []).filter((id) => id !== other),
        };
      });
      remember();
      commit({ ...current, courses: sanitizeCourses(next) });
    },
    [commit],
  );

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
      const next: PlannerData = {
        ...current,
        courses: sanitizeCourses(courses),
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

  /**
   * Overrides last one build. Before solving, drop every override that is not
   * backed by locks on both courses, so an experiment on the last layout does
   * not quietly rewrite the rules for this one.
   */
  const pruneOverrides = useCallback((): PlannerData => {
    const current = dataRef.current;
    const pruned = dropLooseOverrides(current);
    const changed = pruned.courses.some(
      (course, index) => (course.allowedWith?.length ?? 0) !== (current.courses[index].allowedWith?.length ?? 0),
    );
    if (!changed) return current;
    const next = { ...pruned, courses: sanitizeCourses(pruned.courses) };
    commit(next);
    return next;
  }, [commit]);

  const generate = useCallback(
    (): SolveResult => {
      const data = pruneOverrides();
      return generateSchedule(data, data.meta.nextRun);
    },
    [pruneOverrides],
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

  const applyLayout = useCallback(
    (result: SolveResult): void => {
      const current = pruneOverrides();
      remember();
      commit({
        ...current,
        placements: result.placements.map((placement) => ({ ...placement })),
        meta: { nextRun: current.meta.nextRun + 1, updatedAt: new Date().toISOString() },
      });
    },
    [commit, remember, pruneOverrides],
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
    (snapshotId: string): { dropped: number } => {
      const current = dataRef.current;
      const snapshot = current.snapshots.find((item) => item.id === snapshotId);
      if (!snapshot) return { dropped: 0 };
      /*
       * A version can be older than a course or teacher that has since been
       * deleted. Restoring it wholesale would put classes back for things that
       * no longer exist, so the impossible ones are left out.
       */
      const cleaned = pruneDangling({
        ...current,
        placements: snapshot.placements.map((placement) => ({ ...placement })),
      });
      remember();
      commit({
        ...cleaned.data,
        meta: { ...current.meta, updatedAt: new Date().toISOString() },
      });
      return { dropped: cleaned.dropped };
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
    (next: PlannerData): { dropped: number } => {
      past.current = [];
      setCanUndo(false);
      /**
       * A file can reference courses, staff or periods that this planner does
       * not have. Those classes cannot be drawn or checked, so they are dropped
       * and counted rather than imported as ghosts.
       */
      const cleaned = pruneDangling({
        ...next,
        courses: sanitizeCourses(next.courses),
        meta: { ...next.meta, updatedAt: new Date().toISOString() },
      });
      commit(cleaned.data);
      return { dropped: cleaned.dropped };
    },
    [commit],
  );

  /**
   * Union the shipped course exclusions into the open planner.
   *
   * Add-only, so it cannot erase a conflict someone set by hand. Running it
   * twice changes nothing.
   */
  /**
   * Add explicit conflict pairs, by catalog code, mirrored on both sides.
   *
   * This is how a batch chosen in the worksheet becomes real rules. It only adds
   * — it never removes a conflict someone set — and it runs through
   * `sanitizeCourses`, so the stored list stays canonical however it arrived.
   */
  const addConflictPairs = useCallback(
    (pairs: [string, string][]) => {
      const current = dataRef.current;
      const result = addConflictPairsData(current, pairs);
      if (result.added === 0) return 0;
      remember();
      commit(result.data);
      return result.added;
    },
    [commit, remember],
  );

  /**
   * Strip every course conflict, so the baseline can be replaced rather than
   * untick eighty boxes. Pairs are counted once, hence the halving.
   */
  const clearAllConflicts = useCallback(() => {
    const current = dataRef.current;
    const total = current.courses.reduce((sum, course) => sum + course.conflicts.length, 0);
    if (total === 0) return 0;
    remember();
    commit({
      ...current,
      courses: current.courses.map((course) => ({ ...course, conflicts: [] })),
      meta: { ...current.meta, updatedAt: new Date().toISOString() },
    });
    return total / 2;
  }, [commit, remember]);

  const addAllowedPair = useCallback(
    (courseIdA: string, courseIdB: string) => {
      const current = dataRef.current;
      const next = addAllowedPairData(current, courseIdA, courseIdB);
      if (next === current) return;
      commit(next);
    },
    [commit],
  );

  const removeAllowedPair = useCallback(
    (courseIdA: string, courseIdB: string) => {
      const current = dataRef.current;
      const next = removeAllowedPairData(current, courseIdA, courseIdB);
      if (next === current) return;
      commit(next);
    },
    [commit],
  );

  const markSetupComplete = useCallback(() => {
    const current = dataRef.current;
    if (current.meta.setupComplete) return;
    commit({
      ...current,
      meta: { ...current.meta, setupComplete: true, updatedAt: new Date().toISOString() },
    });
  }, [commit]);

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
    commit({
      ...current,
      courses: [...current.courses, ...additions],
      meta: { ...current.meta, defaultsCleared: false },
    });
    return additions.length;
  }, [commit, remember]);

  const resetDefaults = useCallback(
    (picks: { teachers: boolean; courses: boolean; conflicts: boolean }): Cleared => {
      const current = dataRef.current;
      const result = clearDefaults(current, picks);
      if (result.data === current) return result;
      remember();
      commit(result.data);
      return result;
    },
    [commit, remember],
  );

  const resetDemo = useCallback(() => {
    past.current = [];
    setCanUndo(false);
    const demo = createDemoData();
    commit({ ...demo, snapshots: [] });
  }, [commit]);

  /**
   * Replace the open planner with the shipped school. The current placements are
   * kept as a version first, so "start fresh" is never a silent delete.
   */
  const openShippedSchool = useCallback(() => {
    past.current = [];
    setCanUndo(false);
    const current = dataRef.current;
    const kept: Snapshot | null =
      current.placements.length || current.snapshots.length
        ? {
            id: `snap-fresh-${Date.now().toString(36)}`,
            name: "Saved copy before opening the shipped school",
            createdAt: new Date().toISOString(),
            origin: "manual",
            placements: current.placements,
          }
        : null;
    const school = createSchoolData();
    if (kept) school.snapshots = [kept, ...school.snapshots];
    commit(school);
    return kept;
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
    toggleLock,
    unlockAll,
    clearGrid,
    saveCourse,
    allowPair,
    disallowPair,
    deleteCourse,
    saveTeacher,
    deleteTeacher,
    saveSettings,
    resetDefaults,
    generate,
    applyGenerated,
    applyLayout,
    saveCurrent,
    restoreSnapshot,
    deleteSnapshot,
    renameSnapshot,
    importData,
    resetDemo,
    openShippedSchool,
    loadCatalog,
    addConflictPairs,
    clearAllConflicts,
    addAllowedPair,
    removeAllowedPair,
    firstOpen,
    markSetupComplete,
    catalogNotice,
    clearCatalogNotice: () => setCatalogNotice(null),
  };
}
