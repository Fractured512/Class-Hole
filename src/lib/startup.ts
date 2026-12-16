import {
  CATALOG_SIZE,
  CATALOG_VERSION,
  upgradeCatalogCourses,
} from "./catalog";
import { addConflictPairsData, missingDefaultPairs } from "./allowed-pairs";
import { conflictPairs } from "./conflicts";
import { CONFIRMED_CONFLICT_PAIRS } from "./default-exclusions";
import { createSchoolData, isUntouchedDemo } from "./demo";
import type { PlannerData, Snapshot } from "./types";

/**
 * Drop classes whose course, teacher or period no longer exists.
 *
 * Imported files and old snapshots can carry them. A dangling class cannot be
 * drawn or audited usefully, so it is removed on the way in and the count is
 * reported — silently keeping it would put a ghost in the timetable.
 */
export function pruneDangling(data: PlannerData): { data: PlannerData; dropped: number; duplicates: number } {
  const courses = new Set(data.courses.map((course) => course.id));
  const teachers = new Set(data.teachers.map((teacher) => teacher.id));
  const periods = new Set(data.settings.periods.map((period) => period.id));
  const keep = (placement: { courseId: string; teacherId: string; periodId: string }) =>
    courses.has(placement.courseId) && teachers.has(placement.teacherId) && periods.has(placement.periodId);
  const seen = new Set<string>();
  const unique = (placement: { id: string }) => {
    if (seen.has(placement.id)) return false;
    seen.add(placement.id);
    return true;
  };
  const before = data.placements.length;
  const placements = data.placements.filter(keep);
  const dangling = before - placements.length;
  const deduped = placements.filter(unique);
  const snapshots = data.snapshots.map((snapshot) => ({
    ...snapshot,
    placements: snapshot.placements.filter(keep),
  }));
  const duplicates = placements.length - deduped.length;
  const snapshotDropped = snapshots.reduce(
    (sum, snapshot, index) => sum + (data.snapshots[index].placements.length - snapshot.placements.length),
    0,
  );
  return {
    data: { ...data, placements: deduped, snapshots },
    dropped: dangling + snapshotDropped,
    duplicates,
  };
}

export interface StartupPlan {
  data: PlannerData;
  /** Shown once as a toast after load, when something was changed or needs a nudge. */
  notice: string | null;
  /**
   * True when this load opened a fresh shipped school (first visit or `?fresh=1`).
   * The setup wizard opens automatically only in that case.
   */
  firstOpen: boolean;
}

function demoSnapshot(stored: PlannerData, name: string): Snapshot | null {
  // Only keep a copy when there is something to keep: a bare demo grid is churn.
  if (stored.placements.length === 0 && stored.snapshots.length === 0) return null;
  return {
    id: `snap-startup-${Date.now().toString(36)}`,
    name,
    createdAt: new Date().toISOString(),
    origin: "manual",
    placements: stored.placements,
  };
}

/** Remove junk classes from whatever the decision produced, and say how many. */
function clean(plan: StartupPlan): StartupPlan {
  const pruned = pruneDangling(plan.data);
  if (pruned.dropped === 0 && pruned.duplicates === 0) return plan;
  const parts: string[] = [];
  if (pruned.dropped > 0)
    parts.push(
      `${pruned.dropped} class${pruned.dropped === 1 ? "" : "es"} pointed at a course, teacher or period that no longer exists, so ${
        pruned.dropped === 1 ? "it was" : "they were"
      } removed`,
    );
  if (pruned.duplicates > 0)
    parts.push(`${pruned.duplicates} duplicate class entr${pruned.duplicates === 1 ? "y was" : "ies were"} removed`);
  return {
    data: pruned.data,
    notice: `${parts.join(", and ")}. ${plan.notice ?? ""}`.trim(),
    firstOpen: plan.firstOpen,
  };
}

/**
 * Decide what the app should open with.
 *
 * The trap this exists for: an early build shipped the 36-course example with
 * the *current* catalog version, so the old "is this pre-catalog?" check passed
 * it through untouched. Users then saw 36 courses and 9 staff forever, with no
 * prompt and no way back to the shipped school. Identity is now decided by the
 * course set, not by the version number.
 *
 * `forceFresh` backs the `?fresh=1` URL, which also defeats a stale cached tab.
 */
function decideStartup(stored: PlannerData | null, forceFresh: boolean): StartupPlan {
  const fresh = () => {
    const school = createSchoolData();
    if (!stored) return { data: school, notice: null, firstOpen: true };
    const keep = demoSnapshot(stored, "Saved copy before starting fresh");
    if (!keep) return { data: school, notice: "Opened the shipped school.", firstOpen: true };
    school.snapshots = [keep, ...school.snapshots];
    return {
      data: school,
      notice: `Opened the shipped school. Your earlier copy is kept in Saved versions as “${keep.name}”.`,
      firstOpen: true,
    };
  };

  if (!stored) return { data: createSchoolData(), notice: null, firstOpen: true };
  if (forceFresh) return fresh();

  // An untouched example grid is never somebody's real work, whatever version
  // it claims to carry, so open on the school instead and keep the old copy.
  if (isUntouchedDemo(stored)) {
    const keep = demoSnapshot(stored, "Old 36-course example");
    const school = createSchoolData();
    if (keep) school.snapshots = [keep, ...school.snapshots];
    return { data: school, notice: null, firstOpen: false };
  }

  /*
   * A planner whose shipped rows were deliberately cleared is not a stale save.
   * Leaving it alone matters twice over: the version upgrade below would add
   * catalog rows back to a school that asked for none, and the "missing
   * courses" notice would nag about an empty catalog on purpose.
   */
  if (stored.meta.defaultsCleared) return { data: stored, notice: null, firstOpen: false };

  const version = stored.meta.catalogVersion;
  if (version !== CATALOG_VERSION) {
    if (typeof version === "number" && version < CATALOG_VERSION) {
      /*
       * The save already uses the school catalog, and the catalog has since
       * gained courses. Add only the ones it is missing, leave every edited
       * course alone, and record the new version so this runs once.
       */
      const upgraded = upgradeCatalogCourses(stored);
      let data = upgraded.data;
      let pairsAdded = 0;
      const setupPending = !data.meta.setupComplete;
      // An old planner that never ran the wizard has no conflict matrix at all.
      // Put the school's shipped list on it once, but never overwrite a school's
      // own conflicts or an explicit "clear all conflicts".
      if (
        setupPending &&
        !data.meta.conflictsCleared &&
        conflictPairs(data.courses).length === 0
      ) {
        const pairResult = addConflictPairsData(data, missingDefaultPairs(data));
        data = pairResult.data;
        pairsAdded = pairResult.added;
      }
      const changes: string[] = [];
      if (upgraded.added.length > 0) {
        changes.push(`Added ${upgraded.added.map((course) => course.name).join(" and ")} to the catalog.`);
      }
      if (pairsAdded > 0) {
        changes.push(
          `Applied the school's ${CONFIRMED_CONFLICT_PAIRS.length} default conflict pairs.`,
        );
      }
      if (changes.length > 0) {
        changes.push("Existing courses and staff were left as they were.");
      }
      return {
        data,
        notice: changes.length > 0 ? changes.join(" ") : null,
        firstOpen: setupPending,
      };
    }
    return {
      data: stored,
      notice:
        "This planner was saved before the school catalog. Use Export ▾ → Add the school's course catalog to load all " +
        `${CATALOG_SIZE} courses; nothing you have edited is overwritten.`,
      firstOpen: false,
    };
  }

  return { data: stored, notice: null, firstOpen: false };

}

/** What the app should open with, with dangling classes removed first. */
export function planStartup(stored: PlannerData | null, forceFresh: boolean): StartupPlan {
  return clean(decideStartup(stored, forceFresh));
}
