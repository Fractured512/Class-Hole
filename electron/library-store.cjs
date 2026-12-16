/**
 * File-backed storage for named planners (desktop app).
 *
 * One folder holds everything:
 *
 *   Class Hole Saves/
 *     library.json              active save id + the list of saves
 *     ridgeview-school-save-ab12cd34.json    one full planner per save
 *
 * Each save file is a plain JSON document, so a school can copy the folder to
 * back up or move its planners. Writes are atomic (temp file + rename) so a
 * crash mid-save cannot truncate the only copy.
 *
 * This module has no Electron imports, so it can be tested with plain Node.
 */
const fs = require("node:fs");
const path = require("node:path");

const INDEX_FILE = "library.json";
const SAVE_ID = /^save-[a-z0-9]{4,24}$/;

function slugFor(name) {
  const slug = String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "planner";
}

function fileNameFor(name, id) {
  return `${slugFor(name)}-${id}.json`;
}

function atomicWrite(file, text) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, text, "utf8");
  fs.renameSync(temp, file);
}

function createFileLibrary(dir) {
  const indexPath = path.join(dir, INDEX_FILE);

  function readIndex() {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8"));
      const saves = Array.isArray(parsed.saves)
        ? parsed.saves.filter(
            (entry) =>
              entry &&
              typeof entry.id === "string" &&
              SAVE_ID.test(entry.id) &&
              typeof entry.file === "string" &&
              path.basename(entry.file) === entry.file,
          )
        : [];
      const activeId = typeof parsed.activeId === "string" && saves.some((save) => save.id === parsed.activeId)
        ? parsed.activeId
        : null;
      return { version: 1, activeId, saves };
    } catch {
      return { version: 1, activeId: null, saves: [] };
    }
  }

  function writeIndex(index) {
    fs.mkdirSync(dir, { recursive: true });
    atomicWrite(indexPath, JSON.stringify(index, null, 2));
  }

  function metaOf(entry) {
    return {
      id: entry.id,
      name: entry.name,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  }

  return {
    folder() {
      return dir;
    },

    list() {
      const index = readIndex();
      return {
        activeId: index.activeId,
        saves: index.saves.map(metaOf).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      };
    },

    read(id) {
      if (typeof id !== "string" || !SAVE_ID.test(id)) return null;
      const index = readIndex();
      const entry = index.saves.find((save) => save.id === id);
      if (!entry) return null;
      try {
        const file = path.join(dir, entry.file);
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!parsed || parsed.id !== id || !parsed.data) return null;
        return {
          id,
          name: typeof parsed.name === "string" ? parsed.name : entry.name,
          createdAt: parsed.createdAt || entry.createdAt,
          updatedAt: parsed.updatedAt || entry.updatedAt,
          data: parsed.data,
        };
      } catch {
        return null;
      }
    },

    write(record) {
      if (!record || typeof record.id !== "string" || !SAVE_ID.test(record.id)) {
        throw new Error("Invalid save id.");
      }
      if (!record.data || typeof record.data !== "object") {
        throw new Error("A save needs planner data.");
      }
      fs.mkdirSync(dir, { recursive: true });
      const index = readIndex();
      const existing = index.saves.find((save) => save.id === record.id);
      const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : "Untitled planner";
      const now = new Date().toISOString();
      const entry = {
        id: record.id,
        name,
        file: existing ? existing.file : fileNameFor(name, record.id),
        createdAt: existing?.createdAt || record.createdAt || now,
        updatedAt: record.updatedAt || now,
      };
      const payload = {
        version: 1,
        id: entry.id,
        name: entry.name,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        data: record.data,
      };
      atomicWrite(path.join(dir, entry.file), JSON.stringify(payload, null, 2));
      const saves = [entry, ...index.saves.filter((save) => save.id !== record.id)];
      writeIndex({ version: 1, activeId: index.activeId, saves });
      return metaOf(entry);
    },

    remove(id) {
      if (typeof id !== "string" || !SAVE_ID.test(id)) return;
      const index = readIndex();
      const entry = index.saves.find((save) => save.id === id);
      if (!entry) return;
      try {
        fs.rmSync(path.join(dir, entry.file), { force: true });
      } catch {
        // The record still leaves the index even if the file was already gone.
      }
      const saves = index.saves.filter((save) => save.id !== id);
      writeIndex({
        version: 1,
        activeId: index.activeId === id ? null : index.activeId,
        saves,
      });
    },

    setActive(id) {
      const index = readIndex();
      const next = typeof id === "string" && index.saves.some((save) => save.id === id) ? id : null;
      writeIndex({ ...index, activeId: next });
    },
  };
}

module.exports = { createFileLibrary, fileNameFor, slugFor, SAVE_ID };
