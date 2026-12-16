import { dropLooseOverrides, sanitizeCourses } from "./conflicts";
import type { PlannerData } from "./types";

const DB_NAME = "classhole-planner";
const STORE = "state";
const KEY = "planner";
const LS_KEY = "classhole-planner-v1";

/**
 * Keys used before the app was renamed. Data is read from here once and copied
 * forward on the next save, so a rename never loses somebody's planner.
 */
const LEGACY_DB_NAME = "belfry-planner";
const LEGACY_LS_KEY = "belfry-planner-v1";

function openDbNamed(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    // Version 2 also carries the named-save stores (see library.ts). Both
    // modules must open at the same version, or IndexedDB throws VersionError
    // when the second one opens a database that is already newer.
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains("saves")) db.createObjectStore("saves");
      if (!db.objectStoreNames.contains("library")) db.createObjectStore("library");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open database"));
  });
}

function openDb(): Promise<IDBDatabase> {
  return openDbNamed(DB_NAME);
}

export function isPlannerData(value: unknown): value is PlannerData {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PlannerData>;
  return (
    candidate.version === 2 &&
    Boolean(candidate.settings) &&
    Array.isArray(candidate.teachers) &&
    Array.isArray(candidate.courses) &&
    Array.isArray(candidate.placements) &&
    Array.isArray(candidate.snapshots)
  );
}

/** Older saves stored afternoon times as "1:20"; turn those into "13:20". */
function coerceTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return value;
  const hour = Number(match[1]);
  if (hour > 23 || Number(match[2]) > 59) return value;
  const converted = hour >= 1 && hour <= 6 ? hour + 12 : hour;
  return `${String(converted).padStart(2, "0")}:${match[2]}`;
}

/** Fill fields added after a planner was saved, so old files keep loading. */
export function normalizePlannerData(data: PlannerData): PlannerData {
  return {
    ...data,
    settings: {
      ...data.settings,
      minPrepPerTeacher: data.settings.minPrepPerTeacher ?? 1,
      minPrepPerColumn: data.settings.minPrepPerColumn ?? 1,
      maxPrepPerColumn: data.settings.maxPrepPerColumn ?? 5,
      enrollment: data.settings.enrollment ?? {},
      showEnrollmentTotals: data.settings.showEnrollmentTotals ?? false,
      prepHardColumnCheck: data.settings.prepHardColumnCheck ?? false,
      periods: data.settings.periods.map((period) => ({
        ...period,
        start: coerceTime(period.start),
        end: coerceTime(period.end),
      })),
    },
    courses: sanitizeCourses(
      data.courses.map((course) => ({
        ...course,
        pinnedPeriod: course.pinnedPeriod ?? null,
        estimates: course.estimates ?? {},
        term: course.term ?? "Y",
        shareWith: course.shareWith ?? [],
      })),
    ),
    teachers: data.teachers.map((teacher) => ({
      ...teacher,
      prepPins: teacher.prepPins ?? [],
      unavailable: teacher.unavailable ?? [],
    })),
    placements: data.placements.map((placement) => ({
      ...placement,
      // Older saves predate grid locks; nothing is locked until the user says so.
      locked: placement.locked ?? false,
    })),
    snapshots: data.snapshots.map((snapshot) => ({
      ...snapshot,
      placements: snapshot.placements.map((placement) => ({
        ...placement,
        locked: placement.locked ?? false,
      })),
    })),
  };
}

/** Read one planner record out of an IndexedDB database, if it is there. */
async function readFromDb(name: string): Promise<unknown> {
  const db = await openDbNamed(name);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

function readFromLocalStorage(key: string): unknown {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  return JSON.parse(raw);
}

export async function loadPlannerData(): Promise<PlannerData | null> {
  const sources: (() => unknown)[] = [
    () => readFromDb(DB_NAME),
    () => readFromDb(LEGACY_DB_NAME),
    () => readFromLocalStorage(LS_KEY),
    () => readFromLocalStorage(LEGACY_LS_KEY),
  ];

  for (const read of sources) {
    try {
      const data = await read();
      if (isPlannerData(data)) return normalizePlannerData(data);
    } catch {
      // Try the next location: a missing database or blocked storage is normal.
    }
  }
  return null;
}

export async function savePlannerData(data: PlannerData): Promise<void> {
  /**
   * Overrides are a per-iteration operator: they are only written once both
   * affected courses are locked in place. Anything looser is dropped here, so a
   * quick experiment never becomes a permanent rule.
   */
  const payload = structuredClone(dropLooseOverrides(data));
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(payload, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return;
  } catch {
    localStorage.setItem(LS_KEY, JSON.stringify(payload));
  }
}

/**
 * Last-resort synchronous write, used when the window is closing.
 * IndexedDB is async and may not finish during unload, but localStorage is
 * synchronous, so a save made in the final moment is not lost.
 */
export function savePlannerDataSync(data: PlannerData): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(dropLooseOverrides(data)));
  } catch {
    // Storage full or blocked; the async save is the primary path.
  }
}

/** True when the browser allows local storage at all (private mode / sandboxed frames may not). */
export function storageAvailable(): boolean {
  try {
    const probe = "__classhole_probe__";
    localStorage.setItem(probe, "1");
    localStorage.removeItem(probe);
    return "indexedDB" in globalThis;
  } catch {
    return false;
  }
}

export async function clearPlannerData(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
  localStorage.removeItem(LS_KEY);
}
