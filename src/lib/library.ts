/**
 * Named planners ("saves").
 *
 * Each planner is its own record with a name, timestamps and a full copy of the
 * planner data. On the desktop app each one is a JSON file in
 * `Documents/Class Hole Saves`; in the web app they live in this browser's
 * IndexedDB. The rest of the app only sees this small async interface, so the
 * two back-ends behave the same.
 *
 * The autosave working copy (`storage.ts`) still holds the open planner. This
 * module is the named layer above it: one record per planner, an active id,
 * and a list for the "Named saves" dialog.
 */
import { isPlannerData, normalizePlannerData } from "./storage";
import type { PlannerData } from "./types";

export interface SaveMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaveRecord extends SaveMeta {
  data: PlannerData;
}

export interface LibraryState {
  activeId: string | null;
  saves: SaveMeta[];
}

export interface SavesLocation {
  kind: "files" | "browser";
  label: string;
}

/** The bridge `electron/preload.cjs` exposes. Absent in a normal web page. */
export interface DesktopFilesBridge {
  library(): Promise<LibraryState>;
  read(id: string): Promise<SaveRecord | null>;
  write(record: SaveRecord): Promise<void>;
  remove(id: string): Promise<void>;
  setActive(id: string | null): Promise<void>;
  folder(): Promise<string>;
  openFolder(): Promise<void>;
}

declare global {
  interface Window {
    classholeFiles?: DesktopFilesBridge;
  }
}

export const MAX_SAVE_NAME = 60;

/** Trim a typed name down to something that fits a list row and a file name. */
export function cleanSaveName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_SAVE_NAME);
}

/** A name not already used by another save, adding " (2)", " (3)" if needed. */
export function uniqueSaveName(existing: { name: string }[], desired: string): string {
  const base = cleanSaveName(desired) || "Untitled planner";
  const taken = new Set(existing.map((save) => save.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} (${Date.now().toString(36)})`;
}

export function newSaveId(): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `save-${random}`;
}

/** Most recently edited first. */
export function sortSaves(saves: SaveMeta[]): SaveMeta[] {
  return [...saves].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
}

/** Lowercase, hyphenated name for the file stem. */
export function saveFileSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "planner";
}

/** File name used on disk for one save. */
export function saveFileName(name: string, id: string): string {
  return `${saveFileSlug(name)}-${id}.json`;
}

export function libraryKind(): SavesLocation["kind"] {
  return typeof window !== "undefined" && window.classholeFiles ? "files" : "browser";
}

/* ------------------------------------------------------------------ */
/* Browser back-end: IndexedDB, falling back to localStorage           */
/* ------------------------------------------------------------------ */

const DB_NAME = "classhole-planner";
const SAVES_STORE = "saves";
const LIBRARY_STORE = "library";
const LIBRARY_KEY = "library";
const LS_LIBRARY_KEY = "classhole-library-v1";

interface LsLibrary {
  activeId: string | null;
  records: SaveRecord[];
}

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("state")) db.createObjectStore("state");
      if (!db.objectStoreNames.contains(SAVES_STORE)) db.createObjectStore(SAVES_STORE);
      if (!db.objectStoreNames.contains(LIBRARY_STORE)) db.createObjectStore(LIBRARY_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open database"));
  });
}

async function idbLibrary(): Promise<LibraryState> {
  const db = await openLibraryDb();
  try {
    return await new Promise<LibraryState>((resolve, reject) => {
      const tx = db.transaction(LIBRARY_STORE, "readonly");
      const request = tx.objectStore(LIBRARY_STORE).get(LIBRARY_KEY);
      request.onsuccess = () => {
        const value = request.result as LibraryState | undefined;
        resolve({
          activeId: value?.activeId ?? null,
          saves: Array.isArray(value?.saves) ? value.saves : [],
        });
      };
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function idbRead(id: string): Promise<SaveRecord | null> {
  const db = await openLibraryDb();
  try {
    return await new Promise<SaveRecord | null>((resolve, reject) => {
      const tx = db.transaction(SAVES_STORE, "readonly");
      const request = tx.objectStore(SAVES_STORE).get(id);
      request.onsuccess = () => resolve((request.result as SaveRecord | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function idbWrite(record: SaveRecord): Promise<void> {
  const db = await openLibraryDb();
  try {
    const library = await idbLibrary();
    const meta: SaveMeta = {
      id: record.id,
      name: record.name,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
    const saves = [meta, ...library.saves.filter((save) => save.id !== record.id)];
    const next: LibraryState = { activeId: library.activeId, saves };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SAVES_STORE, LIBRARY_STORE], "readwrite");
      tx.objectStore(SAVES_STORE).put(record, record.id);
      tx.objectStore(LIBRARY_STORE).put(next, LIBRARY_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function idbRemove(id: string): Promise<void> {
  const db = await openLibraryDb();
  try {
    const library = await idbLibrary();
    const saves = library.saves.filter((save) => save.id !== id);
    const next: LibraryState = {
      activeId: library.activeId === id ? null : library.activeId,
      saves,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([SAVES_STORE, LIBRARY_STORE], "readwrite");
      tx.objectStore(SAVES_STORE).delete(id);
      tx.objectStore(LIBRARY_STORE).put(next, LIBRARY_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function idbSetActive(id: string | null): Promise<void> {
  const db = await openLibraryDb();
  try {
    const library = await idbLibrary();
    const next: LibraryState = {
      activeId: id && library.saves.some((save) => save.id === id) ? id : id === null ? null : library.activeId,
      saves: library.saves,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LIBRARY_STORE, "readwrite");
      tx.objectStore(LIBRARY_STORE).put(next, LIBRARY_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function readLsLibrary(): LsLibrary {
  try {
    const raw = localStorage.getItem(LS_LIBRARY_KEY);
    if (!raw) return { activeId: null, records: [] };
    const parsed = JSON.parse(raw) as LsLibrary;
    return {
      activeId: typeof parsed.activeId === "string" ? parsed.activeId : null,
      records: Array.isArray(parsed.records) ? parsed.records : [],
    };
  } catch {
    return { activeId: null, records: [] };
  }
}

function writeLsLibrary(library: LsLibrary): void {
  localStorage.setItem(LS_LIBRARY_KEY, JSON.stringify(library));
}

/* ------------------------------------------------------------------ */
/* Public interface                                                    */
/* ------------------------------------------------------------------ */

export async function loadLibrary(): Promise<LibraryState> {
  if (typeof window !== "undefined" && window.classholeFiles) {
    const state = await window.classholeFiles.library();
    return { activeId: state.activeId ?? null, saves: sortSaves(state.saves ?? []) };
  }
  try {
    const state = await idbLibrary();
    return { activeId: state.activeId, saves: sortSaves(state.saves) };
  } catch {
    const state = readLsLibrary();
    return {
      activeId: state.activeId,
      saves: sortSaves(
        state.records.map((record) => ({
          id: record.id,
          name: record.name,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })),
      ),
    };
  }
}

export async function readSave(id: string): Promise<SaveRecord | null> {
  const clean = (record: SaveRecord | null): SaveRecord | null => {
    if (!record || !isPlannerData(record.data)) return null;
    return { ...record, data: normalizePlannerData(record.data) };
  };
  if (typeof window !== "undefined" && window.classholeFiles) {
    return clean(await window.classholeFiles.read(id));
  }
  try {
    return clean(await idbRead(id));
  } catch {
    const found = readLsLibrary().records.find((record) => record.id === id) ?? null;
    return clean(found);
  }
}

export async function writeSave(record: SaveRecord): Promise<void> {
  if (typeof window !== "undefined" && window.classholeFiles) {
    await window.classholeFiles.write(record);
    return;
  }
  try {
    await idbWrite(record);
  } catch {
    const library = readLsLibrary();
    const records = [record, ...library.records.filter((item) => item.id !== record.id)];
    writeLsLibrary({ activeId: library.activeId, records });
  }
}

export async function removeSave(id: string): Promise<void> {
  if (typeof window !== "undefined" && window.classholeFiles) {
    await window.classholeFiles.remove(id);
    return;
  }
  try {
    await idbRemove(id);
  } catch {
    const library = readLsLibrary();
    writeLsLibrary({
      activeId: library.activeId === id ? null : library.activeId,
      records: library.records.filter((item) => item.id !== id),
    });
  }
}

/** Remember which named save is open. A null id clears the selection. */
export async function saveActiveId(id: string | null): Promise<void> {
  if (typeof window !== "undefined" && window.classholeFiles) {
    await window.classholeFiles.setActive(id);
    return;
  }
  try {
    await idbSetActive(id);
  } catch {
    const library = readLsLibrary();
    writeLsLibrary({ ...library, activeId: id });
  }
}

export async function savesLocation(): Promise<SavesLocation> {
  if (typeof window !== "undefined" && window.classholeFiles) {
    try {
      const folder = await window.classholeFiles.folder();
      return { kind: "files", label: folder };
    } catch {
      return { kind: "files", label: "Documents/Class Hole Saves" };
    }
  }
  return { kind: "browser", label: "This browser (IndexedDB on this device)" };
}

export async function openSavesFolder(): Promise<boolean> {
  if (typeof window !== "undefined" && window.classholeFiles) {
    try {
      await window.classholeFiles.openFolder();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
