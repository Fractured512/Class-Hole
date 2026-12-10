# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## Class Hole master schedule planner
- Stack: Vite+ / React / TypeScript, Bun. Run with `bun run dev`; build with `bun run build`.
- Note: `vp dev` misreports ports here; start Vite directly with
  `node node_modules/vite/dist/vite/bin/vite.js --port 3000 --strictPort --host 0.0.0.0`.
- Courses can pin a fixed period (`pinnedPeriod`): the solver only offers that column, the grid check
  rejects other columns, and a pin needs `sections === 1` (reported as a rule gap otherwise).
- Rules live in `src/lib/rules.ts`, generator in `src/lib/solver.ts`, persistence in `src/lib/storage.ts`
  (IndexedDB with localStorage fallback). Data model is `version: 2`; bump storage migration if it changes.
- Periods are canonical Period 0–9 with an `enabled` flag; grid columns and all checks use `activePeriods()`.
  Grades are 7–12. Departments follow the school's list in `types.ts`.
- Desktop: `electron/server.cjs` serves `dist/` over 127.0.0.1 on a **fixed, remembered port**
  (`userData/server-port.json`, default 47311). The port is part of the origin, so a random
  port = a fresh IndexedDB every launch, i.e. the app silently forgets everything. Single
  instance lock stops two windows splitting storage. Portable Windows
  exe builds on this Linux box only with `-c.win.signAndEditExecutable=false`; NSIS needs Wine.
  Built file lives at `public/download/ClassHole-Portable.exe`. Publish caps at 20 MB and the
  exe is 76 MB, so `bun run build` deletes `dist/download/` after building; the site's header
  button probes the file by content-type and opens a help dialog when it is absent. Never put
  the exe under `artifacts/` — that folder is outside the site and downloads there 404.
- PREP: `teachingLimit()` caps each teacher at activePeriods − required PREP, where required PREP is
  max(minPrepPerTeacher, locked prepPins). `teachingPeriods()` removes pinned PREP columns from a
  teacher's domain. Column range 1..maxPrepPerColumn is advisory unless `prepHardColumnCheck` is on,
  in which case `prepColumnIssues()` feeds the audit and the solver only accepts spread-0 attempts.
- Windows build: Electron shell in `electron/main.cjs`, packaging config in `package.json`, and
  `.github/workflows/windows.yml` builds NSIS + portable `.exe` on a Windows runner. `base` is `./`
  in `vite.config.ts` so the packaged app loads from file://.
- Demo data is generated at load by `createDemoData()`, which also seeds two snapshots.
- Checkbox labels in the course editor and planner settings must never truncate: `.check span` wraps
  (no ellipsis) and grids use minmax(150px/104px/210px) for general/grades/courses.
- Windows download: `src/lib/download.ts` resolves `VITE_WINDOWS_DOWNLOAD_URL`; when it is
  an absolute URL the app links straight to it and skips the probe. The probe only trusts a
  file over 5 MB because the workspace exe is a placeholder note after storage cleanup.
- Enrolment: `course.estimates` is students per grade for that course; each meeting holds the
  full class, so one course in two columns adds its headcount to both. `enrollmentSummary()`
  compares every column against `settings.enrollment[grade]` and flags differences; a grade
  left at 0 is never compared. This is advisory only — it never fails the audit.
- `settings.showEnrollmentTotals` hides the summary table but not the per-course estimate
  inputs, which are the only way to enter the data.
- PREP columns use `prepColumnBounds()`: min 0 means no minimum, max 0 means no upper bound.
  The minimum is only enforced when `prepHardColumnCheck` is on.
- Shipped catalog lives in `src/lib/catalog.ts` (82 courses, transcribed from the school's
  list). `createSchoolData()` in `demo.ts` is the first-run planner: that catalog, no staff or
  placements. `createDemoData()` stays as the 36-course example behind "Restore demo school",
  which now confirms because it would overwrite a real catalog. `planner.loadCatalog()` merges
  the catalog into an existing planner by code, so it is idempotent and never overwrites edits.
  Add new departments to both `DEPARTMENTS` and `DEPARTMENT_COLORS` in `types.ts`.
- Saves carry `meta.catalogVersion`. On load, an untouched 36-course demo save
  (`isUntouchedDemo`) is replaced by `createSchoolData()`; a save with any added or deleted
  course is kept and gets a one-time notice pointing at "Add the school's course catalog".
  Bump `CATALOG_VERSION` in `catalog.ts` when the shipped list changes.
- Shipped course exclusions: `src/lib/default-exclusions.ts` holds `DEFAULT_EXCLUSION_PAIRS`
  keyed by course code, generated with `bun scripts/apply-exclusions.ts <planner-export.json>`.
  `createCatalogCourses()` applies them symmetrically; `applyDefaultExclusions()` is add-only so
  it never erases a hand-set conflict. "Export ▾ → Apply the school's exclusions" unions them into
  an existing planner. Keep the file empty until the school supplies a real list.
- Build gotcha: `VITE_WINDOWS_DOWNLOAD_URL` is baked at build time and the build cache can
  reuse a previous value when the variable is merely unset. Always pass it explicitly, e.g.
  `VITE_WINDOWS_DOWNLOAD_URL="" bun run build`, and grep `dist/assets/*.js` for
  `github.com/` before publishing. `RELEASE_REPO` in `src/lib/download.ts` is the lasting way
  to point the Windows button at a release.
- Name: the app is "Class Hole" (two words) in anything a person reads — header, window title,
  installer product name, release notes. Space-free forms are only for identifiers and file
  names: package `class-hole-schedule-planner`, appId `com.classhole.scheduler`, assets
  `ClassHole-Portable.exe` / `ClassHole-Setup-<version>.exe`, DB `classhole-planner`.
- Storage was renamed from the old `belfry-planner` keys. `storage.ts` reads the legacy
  IndexedDB database and localStorage key as fallbacks and copies forward on the next save —
  do not delete those two constants.
