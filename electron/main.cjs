const { app, BrowserWindow, shell, Menu, ipcMain } = require("electron");
const path = require("node:path");
const { startLocalServer } = require("./server.cjs");
const { createFileLibrary } = require("./library-store.cjs");

const isDev = !app.isPackaged;
let localServer = null;
let fileLibrary = null;

function savesDir() {
  try {
    return path.join(app.getPath("documents"), "Class Hole Saves");
  } catch {
    // Some managed Windows profiles have no Documents folder; keep the saves
    // beside the app's own data rather than failing to start.
    return path.join(app.getPath("userData"), "saves");
  }
}

function registerLibraryHandlers() {
  if (!fileLibrary) fileLibrary = createFileLibrary(savesDir());
  ipcMain.handle("library:list", () => fileLibrary.list());
  ipcMain.handle("library:read", (_event, id) => fileLibrary.read(id));
  ipcMain.handle("library:write", (_event, record) => {
    fileLibrary.write(record);
    return true;
  });
  ipcMain.handle("library:remove", (_event, id) => {
    fileLibrary.remove(id);
    return true;
  });
  ipcMain.handle("library:set-active", (_event, id) => {
    fileLibrary.setActive(id);
    return true;
  });
  ipcMain.handle("library:folder", () => fileLibrary.folder());
  ipcMain.handle("library:open-folder", async () => {
    const dir = fileLibrary.folder();
    require("node:fs").mkdirSync(dir, { recursive: true });
    const error = await shell.openPath(dir);
    return error || "";
  });
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: "#e8e1cf",
    title: "Class Hole — Master Schedule Planner",
    icon: path.join(__dirname, "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (isDev) {
    win.loadURL(process.env.BELFRY_DEV_URL || "http://127.0.0.1:3000/");
    return;
  }

  const root = path.join(__dirname, "..", "dist");
  // The port file lives beside the app's own data, so the origin is stable
  // across launches and IndexedDB finds the previous session.
  localServer = await startLocalServer(root, {
    portFile: path.join(app.getPath("userData"), "server-port.json"),
  });
  win.loadURL(localServer.url);
}

const template = [
  {
    label: "File",
    submenu: [{ role: "reload" }, { type: "separator" }, { role: "quit" }],
  },
  {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  },
  {
    label: "View",
    submenu: [
      { role: "zoomIn" },
      { role: "zoomOut" },
      { role: "resetZoom" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  },
];

// Two windows would fight over the same port and split the saved data.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

app.whenReady().then(() => {
  if (!gotLock) return;
  registerLibraryHandlers();
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (localServer) {
    localServer.server.closeAllConnections?.();
    localServer.server.close();
  }
  if (process.platform !== "darwin") app.quit();
});
