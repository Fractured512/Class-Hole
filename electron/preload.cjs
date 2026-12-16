const { contextBridge, ipcRenderer } = require("electron");

/**
 * The desktop app's bridge to named saves on disk. The page keeps using
 * IndexedDB for its own working copy; these calls store the named planners as
 * JSON files in Documents/Class Hole Saves.
 */
contextBridge.exposeInMainWorld("classholeFiles", {
  library: () => ipcRenderer.invoke("library:list"),
  read: (id) => ipcRenderer.invoke("library:read", id),
  write: (record) => ipcRenderer.invoke("library:write", record),
  remove: (id) => ipcRenderer.invoke("library:remove", id),
  setActive: (id) => ipcRenderer.invoke("library:set-active", id),
  folder: () => ipcRenderer.invoke("library:folder"),
  openFolder: () => ipcRenderer.invoke("library:open-folder"),
});
