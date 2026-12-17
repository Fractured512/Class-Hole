# Running Class Hole on Windows 10 or 11

Class Hole is a normal web app wrapped in a desktop shell. Pick one of the two routes
below. Both store the planner in the app's own local storage, so schedules survive
restarts and nothing is sent to a server.

## Route 1 — Download the desktop app (recommended)

The portable exe is **too large for the published site** (76 MB vs a 20 MB publish
cap), so it is delivered through **GitHub Releases** instead. Testers open the
project's **Releases** page, take the newest release, and download
`ClassHole-Portable.exe`. No installation is required.

The site's gold **Windows app** button points at that release. `RELEASE_REPO` in
`src/lib/download.ts` is already set to `Fractured512/Class-Hole`, so a normal
build uses:

```
https://github.com/Fractured512/Class-Hole/releases/latest/download/ClassHole-Portable.exe
```

Publish the `dist/` folder from a normal `bun run build`. The
`/releases/latest/download/<file>` URL always serves the newest release, so the
site never needs republishing when a new build is tagged. `VITE_WINDOWS_DOWNLOAD_URL`
can override this at build time if the release ever moves (always pass it
explicitly, even as `VITE_WINDOWS_DOWNLOAD_URL=""`, because the build cache can
reuse an old value when the variable is left unset).

Without a hosted release URL the button falls back to `/download/ClassHole-Portable.exe`
in the workspace, and it only offers a real download when the file is a genuine
binary (the availability probe requires a size over 5 MB). If the file is missing
or is the placeholder note left after storage cleanup, the button opens a help
dialog with the other routes.

1. Download `ClassHole-Portable.exe` from the release and copy it to the Windows PC.
2. Double-click it. Windows may warn that the app is unsigned — choose
   **More info → Run anyway**.
3. The planner opens in its own window. Data is saved on that machine between launches.

Delete the file to remove the app. The shipped build is unsigned, so SmartScreen
will warn once per machine.

## Build the installer in the cloud

Push a tag to publish a release:

```sh
git tag v0.1.0 && git push origin v0.1.0
```

The workflow builds the NSIS installer and the portable exe, then attaches both to
a public release. Ordinary pushes still upload the files as run artifacts.


1. Put this project on GitHub as a repository.
2. Open the **Actions** tab and choose **Build Windows app** → **Run workflow**
   (it also runs on every push to `main`).
3. When the run finishes, open it and download the **classhole-windows** artifact.
4. Unzip it. You get two files:
   - `ClassHole-Setup-<version>.exe` — installer. Creates a Start-menu entry and desktop shortcut.
   - `ClassHole-Portable.exe` — single file, runs without installing (handy for a USB stick).

Windows may show a SmartScreen warning because the build is not code-signed. Choose
**More info → Run anyway**. The workflow produces `ClassHole-Setup-<version>.exe` (installer)
and `ClassHole-Portable.exe` (single file). Code signing needs a paid certificate; it is not required
for beta testing.

## Route 2 — Install the website as a desktop app

1. Publish the site from the Freecode workspace panel (top right **+** → **Publish**).
2. Open the published address in **Microsoft Edge** on Windows.
3. Edge menu (**…**) → **Apps** → **Install this site as an app**.
4. Tick **Pin to taskbar** / **Create desktop shortcut**.

You get its own window and Start-menu icon without installing anything.

## Where the desktop app keeps your data

The app serves itself on a fixed local address (`http://127.0.0.1:47311/`) so the browser
storage it uses is the same on every launch. That address is what makes "Saved locally"
mean saved across restarts. Earlier builds picked a random port each time, which gave
every launch an empty database — if you used one of those, its data is not recoverable.

Closing the window saves immediately; there is also a **Saved …** button in the header and
**Ctrl+S** to force a save.

### Named saves folder (v0.1.3)

Named planners are stored as files in **`Documents\Class Hole Saves`**:

```
Documents\Class Hole Saves\
  library.json                          list of saves + which one is open
  ridgeview-school-save-ab12cd34.json   one complete planner per save
```

- The **Named saves** dialog (header button showing the open planner's name, or
  **Export ▾ → Named saves…**) lists the saves, shows the folder path, and has an
  **Open saves folder** button. **New from shipped school** starts a clean planner with the
  shipped staff, catalog, conflict list and built-in timetable without touching your other
  saves; **Save a copy of this planner** duplicates the open planner.
- Renaming a save changes the name shown in the app and the copy inside its file, but keeps the
  original file name so the folder index stays valid.
- If Documents is not available on a managed profile, saves fall back to the app's own data
  folder (`%APPDATA%\class-hole-schedule-planner\saves`).
- Back up or move every planner by copying the whole `Class Hole Saves` folder. Each save
  file is plain JSON; `library.json` can be read by any text editor.
- Upgrading from v0.1.2 or earlier: your earlier single planner opens as the first named save
  (named after your school), so no work is lost. A planner that never finished the setup
  wizard receives the school's 181 default conflicts and the wizard opens so you can confirm
  staff and courses.

## Moving a schedule between machines

Use **Export → Export JSON (full planner)** on the machine that has the schedule, then
**Export → Import JSON** on the other machine. The file contains courses, staff,
periods, settings, the current grid, and saved versions.

## Building it yourself on Windows

Requires [Bun](https://bun.sh) and Node 20+.

```powershell
bun install
bun run build
bun add -d electron@33.2.1 electron-builder@25.1.8
bunx electron-builder --win nsis portable
```

The installers land in `release\`.

## Notes for beta testing

- Data lives on the machine you run it on. There is no shared database between users.
- Named planners are JSON files in `Documents\Class Hole Saves`; the browser build keeps
  them in this browser on this device instead.
- Saved versions are capped at the 40 most recent snapshots per planner.
- Print uses the system print dialog; export CSV first if you need a spreadsheet.
- Saving a course or finishing the setup wizard closes the dialog and shows a confirmation;
  the setup wizard only replaces your staff or course assignments when you select that card.
- Current version: **0.1.4** (the shipped exe is built from tag `v0.1.4` on GitHub; v0.1.3 was
  never tagged — the first v0.1.3 web build was replaced by v0.1.4, which has everything in it).
