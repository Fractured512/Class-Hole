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
- Shipped catalog lives in `src/lib/catalog.ts` (84 courses, transcribed from the school's
  list). `createSchoolData()` in `demo.ts` is the first-run planner: that catalog, the default
  fourteen-teacher roster (`DEFAULT_TEACHERS`/`DEFAULT_STAFFING`) and a frozen timetable
  (`DEFAULT_PLACEMENTS`, regenerate with `bun run scripts/default-grid.ts --write`).
  The default school ships **with all 181 default conflict pairs applied** (v0.1.3 onward;
  `createSchoolData()` calls `addConflictPairsData(data, missingDefaultPairs(data))`), and the
  frozen grid (`DEFAULT_PLACEMENTS`) passes the full audit under them. The baseline in
  `default-exclusions.ts` / `default-conflicts.ts` is still stored separately from the catalog
  rows: `createCatalogCourses()` adds no conflicts, the wizard "Accept the default conflict list"
  applies whatever is missing, and `meta.conflictsCleared` (set by `clearAllConflicts`, reset by
  `addConflictPairs`) stops the upgrade migration from re-adding pairs a school deliberately
  cleared. Section counts in
  `DEFAULT_SECTIONS` are the school's charted meetings; a course named under two teachers is
  one course they are both eligible to teach, not two meetings. `createDemoData()` stays as the 36-course example behind "Restore demo school",
  which now confirms because it would overwrite a real catalog. `planner.loadCatalog()` merges
  the catalog into an existing planner by code, so it is idempotent and never overwrites edits.
  Add new departments to both `DEPARTMENTS` and `DEPARTMENT_COLORS` in `types.ts`.
- Saves carry `meta.catalogVersion` (currently **4**). On load, an untouched 36-course demo save
  (`isUntouchedDemo`) is replaced by `createSchoolData()`; a save with any added or deleted
  course is kept and gets a one-time notice pointing at "Add the school's course catalog".
  Bump `CATALOG_VERSION` in `catalog.ts` when the shipped list changes.
- **Upgrade migration (v0.1.3, `decideStartup`):** a save with numeric
  `catalogVersion < CATALOG_VERSION` that has `!meta.setupComplete && !meta.conflictsCleared`
  and zero conflict pairs gets `missingDefaultPairs` applied once and returns `firstOpen: true`
  so the wizard auto-opens to confirm staff/courses/conflicts; the notice lists what was added.
  Saves with their own conflicts, a cleared list, or finished setup (`setupComplete`) are
  untouched. `createSchoolData()` now includes the 181 pairs, so shipped-default tests must use
  it rather than `createDemoData()`; the RESET_GUARD tests still keep reset helpers out of the
  scheduler imports.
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
- The repo is intended to be **public**, so the Windows button uses the direct
  `/releases/latest/download/ClassHole-Portable.exe` asset URL. `RELEASE_IS_PRIVATE` in
  `download.ts` flips that behaviour if visibility ever changes: true opens the Releases
  page instead, because private assets 404 without an authenticated, invited account.

## Baseline course conflicts

- `default-exclusions.ts` owns the shipped matrix. It is authored as per-grade *blocks*
  (one course per block, blocks taken concurrently) and `buildExclusionPairs()` derives the
  pairs, so the intent stays readable. Courses in the same block are alternatives and are
  deliberately allowed to share a column; only different blocks are forced apart.
- The baseline yields 201 pairs across 6 plans and schedules the full 76-course catalog in
  roughly 100 ms, so it is safe as a default. Keep it that way: edit blocks, then re-run a
  generate before shipping.
- The baseline is **opt-in only**. `createCatalogCourses()` returns plain rows with no
  conflicts, so the default school, a catalog load, a catalog upgrade and `clearAll()` all stay
  clean. Only the explicit "Add the school's exclusions" action calls
  `applyDefaultExclusions()`; "Clear all course conflicts" empties it again, and applying the
  preset twice reports "Every shipped exclusion is already in place".
- Grades are not separated by the baseline: a grade-7 course can collide with a grade-9 one.
  That is intentional (shared rooms and staff); users refine from there.
- `Other (non-student course)` rows ship with `sections: 0` in the catalog. They are roles
  (TOSA, IEP, dean), not classes. The default school gives five of them one nominal meeting
  each so the grid shows the time; `NON_STUDENT_DEPARTMENT` exempts that department from the
  "open to no grades" rule in `structuralIssues()`, because a duty block is staff time and
  inventing a grade for it would inflate that column's grade coverage.
- The toolbar pill counts rule gaps, not course conflicts; that is why it reads "N rule issues
  to review" rather than "conflicts", which now means something specific in this app.

## Solver shape (do not regress this)

The product bet: a small school with many conflicts has few valid timetables, sometimes one.
So the solver must search narrow spaces exhaustively rather than time out and suggest something
close, and it must say plainly which case it hit.

- The search branches on **columns**, not on (teacher, period) pairs. Teacher choice is resolved
  per column by an exact bipartite matching with augmenting paths (`matchColumn`), re-checked on
  every placement. Branching on teacher×period multiplies the tree by the staff list while
  changing almost nothing: 35 courses at p=0.55 density went from 20/35 placed in 1.4 s (and still
  failing at 12 s) to 35/35 in under 10 ms. Do not reintroduce the pair-based tree.
- `SolveResult.exhausted` means the search finished and there is no timetable; that is an answer,
  not a timeout. `teacher-capacity` in `structuralIssues` short-circuits the impossible
  staff-coverage case before any search (76 classes vs one teacher used to burn 4 s, now 8 ms).
- Ordering: most-conflicting course first, then tightest domain, then a DSATUR-style saturation
  tiebreak. Identical sections of one course are symmetry-broken by forcing increasing columns.
- Budget ceiling is 4000 ms / 400k nodes purely to protect the tab; every realistic planner
  finishes in tens of milliseconds. Report nodes and `tightSections`, not just elapsed time.
- Verify with an audit, not just `complete`: check column conflicts, teacher double-booking,
  eligible staff, unavailable periods, per-teacher load, and one meeting per course per column.

## Conflict correctness contract

- `src/lib/conflicts.ts` is the single source of truth: `sanitizeCourses()` makes stored conflicts
  symmetric, deduplicated, non-reflexive and free of dangling ids, and every entry point (load,
  import, save, catalog) passes through it. Never write `conflicts` directly in a commit path.
- The rule engine and solver use `coursesConflict()` (either direction), so a legacy one-way pair
  cannot produce a schedule that is wrong on one screen and right on another.
- `tests/conflicts.test.ts` (`bun test`) is the regression gate. It audits generated schedules
  independently of the rule engine, includes positive controls (a hand-made violation must be
  caught), and asserts impossible rule sets are *proved* rather than timed out.
- The catalog view has "Review conflicts (N)": the whole matrix on one screen, plus a warning for
  courses with no conflicts at all, since a missed rule is invisible until it double-books students.
- Data defects (duplicate code, blank code, dangling link) are surfaced in the Conflict review
  drawer. They are reported, not auto-fixed: only a person can decide which duplicate keeps a code.

## Grid columns must come from one source

`MasterGrid` renders its header and each row's cells. Both **must** iterate `activePeriods(data)`;
iterating `data.settings.periods` for the body while the header shows only enabled ones shifts
every cell left by the number of disabled periods, so a click under "P1" lands in the P0 cell and
reports "Period 0 is switched off". A placement left in a switched-off period stays in the data
and is reported by `auditSchedule` as "switched off" — it is not silently dropped.

## Term override for course conflicts

A course conflict means "cannot run at the same time". A fall course and a spring course
(`Course.term` F/S) never run at the same time, so the conflict rule does not apply between
them **at all**: by the school's ruling they may share a column under different teachers, or
share one teacher's cell. Matching terms, and year courses, still conflict.

Where this lives:

- Opposite-term pairs are left out of the *active conflict graph* the student-level rule uses:
  `studentRuleContext` (`solver.ts`), `studentMasks` and the structural clique edges
  (`rules.ts`), and `independentAudit` (`tests/conflicts.test.ts`).
- `matchColumn` does **not** decide conflicts at all; it only answers "can distinct teachers
  cover these classes?". Opposite-term classes may be separate cells under distinct teachers,
  or be merged into one cell (the fall/spring pairing step) when staffing needs it, since a
  teacher can only hold one cell per column.
- `usePlanner.place` / `.move` allow a second placement in a cell only for opposite terms
  (a teacher cannot be in two rooms at once even across terms).
- `checkPlacement` still reports a `Teacher double-booked` issue when one teacher's cell holds
  overlapping terms; opposite terms in one cell are fine.

## Conflict overrides

`Course.allowedWith` holds conflict pairs the school has excepted; `pairAllowed()` is the single
predicate, and `sanitizeCourses()` mirrors it and drops any allow that is not a real conflict.
The rule check and the audit (`studentMasks` in `rules.ts`, used by `checkPlacement`) honour an
allow freely — a person placing classes is doing the choosing. The search consults
`searchMayShareColumn()` instead (`conflictGraph`, the structural clique edges): an allowed pair
is dropped from the conflict graph only once both sides are locked, so `generateSchedule()`,
`countTimetables()` and the impossible-group check never spend a loose override as capacity.
`matchColumn` does not judge conflicts, so it does not need the allow.

Overrides are a **per-iteration operator**, not a setting. `dropLooseOverrides()` keeps an
override only when both affected courses have a locked placement; `generate()`/`applyLayout()`
prune with it before solving, and both storage writers strip anything looser, so an experiment
never becomes a saved rule. The UI is a switch beside each individual conflict in the course
editor, plus an "Allow X and Y to share a column" action on the placement-blocked dialog, and an
`OVR` chip on any grid cell where an overridden pair actually shares a column.

A cell holds at most two classes. The grid renders a stack of blocks per cell (`block-stack`)
and shows the term letter on semester courses. Free cells draw a dashed `.prep-tile` reading
"PREP / open": it is decoration only (no placement, `aria-hidden`, `pointer-events: none`), and
the `.cell-add` button sits above it, so clicking a tile still opens the course picker. Pinned
prep keeps its own `.prep-mark` instead.

## Grid locks

`Placement.locked` is per meeting, not per course: two sections of one course can be
locked independently. Locking is a grid action (the lock on a class block), separate from
`Course.pinnedPeriod`, which constrains every meeting of a course.

A locked placement is seeded into its column before the search starts and keeps its exact
teacher and period (`matchColumn` receives a `pinned` map and refuses to move it). Two
locked classes may share a cell only under the fall/spring rule. Locks are validated
against each other and the rules *in isolation* — a conflict with an unlocked class is not
a blocker, because that class is about to be rearranged. If the locks themselves cannot
work, `generateSchedule` returns `exhausted: true` with the locked issues in `structural`
rather than silently moving them. `lockedCount` is reported in the run report.

## Catalog upgrades

`CATALOG_VERSION` gates upgrades. A save without a version predates the catalog and gets the
manual "Add the school's course catalog" notice. A save with an older number is upgraded
automatically by `upgradeCatalogCourses()`: only missing courses are added (matched by code),
existing rows and their edits are untouched, and the version is stamped. Bumping the version
is therefore enough to ship new catalog rows to existing installs.

## Layout counting

`countTimetables()` answers "how many valid timetables exist" — a separate exhaustive walk
over the same tree `runAttempt` searches. `generateSchedule` stops at the first solution, so
it cannot answer this. Counting tallies leaves and backtracks; it is capped by leaves
(default 5,000) plus a node/time backstop, and reports `exact: null` when a cap stopped it so
the UI can say "at least N" instead of inventing a total. `scheduleKey()` fingerprints the
rules that affect the count; the grid pill recounts (debounced) when it changes.

A counted layout is a class→column assignment. Teacher choice is a matching attached to a
layout, and the order of two classes sharing one cell is not a distinct layout.

## Stepping through layouts

`applyLayout()` (in `usePlanner`) swaps the grid for a generated layout **without** adding a
snapshot, so "Another layout" on the grid toolbar can page through alternatives that
`countTimetables` proves exist. Each press advances `meta.nextRun`, so the seed changes and
the arrangement differs; Undo steps back through the same placement history because
`applyLayout` calls `remember()` first. "Save version" is what keeps one.

## Build stamp and override discoverability

`vite.config.ts` injects `__APP_BUILD__` (version + UTC build minute) and the masthead shows
it in `.build-stamp`. Testers use it to spot a cached tab; a rebuild changes the string.
Declared in `src/vite-env.d.ts`.

The override switch in the course editor's conflict list renders on **every** row — disabled
and grey until the pair is ticked as a conflict, so a tester on a school with no conflicts (or
a cleared list) still sees the feature rather than thinking it was missing.

## Startup: recognising an old save

`src/lib/startup.ts` decides what the app opens with, and it is covered by
`tests/startup.test.ts`. Identity is decided by the **course codes**, not by
`meta.catalogVersion`: an early build saved the 36-course example while stamping
the current version, so those users saw 36 courses / 9 staff with no upgrade and
no prompt. `planStartup()` replaces an untouched demo (keeping its grid as a
saved version), upgrades a real pre-catalog save by adding only missing courses,
and leaves edited planners alone. `?fresh=1` forces the shipped school and is
also the cache-proof URL to hand out. The `.shelf-warning` banner in `App.tsx`
uses `missingCatalogCount()` so any short catalog explains itself with a
one-click "Open the shipped school" that files the old grid under Saved versions.

## Override semantics, audited

An override means "these two may share a **column**", never "one teacher's cell".
`checkPlacement` still raises Teacher double-booked for a shared cell unless the terms are
opposite; the message now says so explicitly when an override is on. Verified behaviour:
with one column open, no override → 1 of 2 placed and `exhausted: true`; override on →
both placed, complete, audit clean. A rebuild keeps a locked pair in place; `dropLooseOverrides`
keeps the rule only when both courses hold a lock. The course editor row distinguishes the
two states — `override on · may share a column` (pinned) versus `override on · this build only
— lock both classes to keep it` (amber, `.is-loose`) — because otherwise a toggle that is
deliberately pruned later reads as a bug.

## Overrides are a person's permission, not the solver's capacity

`searchMayShareColumn(a, b, placements)` in `conflicts.ts` is the only rule the **search** uses:
an excepted pair is free only when both courses hold a lock. Until then `conflictGraph` keeps
the edge, so `generateSchedule` and `countTimetables` treat the pair as conflicting and never
volunteer the pairing. Manual placement and `auditSchedule` still honour the override, because
a person is choosing.

Why: the reasons a school wants two courses side by side — rooms, particular students, a
teacher's judgement — are not data this program has. A search that spends the exception
wherever it helps turns "may share" into "always share" and produces timetables nobody asked
for. The lock is the per-site decision, and it is already what makes an override persist.

This was a real bug, not just policy: `App.tsx` called `generateSchedule(data, …)` on raw data
for both the build and "Another layout", while `usePlanner.generate()` pruned loose overrides
first. The same override was invisible to one path and free capacity to another. Fixing the
predicate inside the search removed the dependence on which entry point you use; the pruning
in `usePlanner` stays as belt-and-braces. `structuralIssues`' clique test uses the same
predicate so "impossible" matches what the builder will actually do.

## PREP rules are real constraints

- The hard PREP column range is enforced inside the search (`dfs` prunes on
  teachers-per-column, leaves outside the range are rejected). It used to be
  only a scoring hint, which let a full grid be called "complete" while
  breaking the school's range.
- `structuralIssues()` proves ranges that arithmetic rules out (`prep-range-impossible`):
  14 teachers × 7 columns with 76 classes leaves 22 free slots, so a cap of 3
  holds 21 and the rule set is impossible before searching.
- A teacher's own `minPrepPerTeacher` is judged separately via
  `prepTeacherShortfall()` and folded into `prepRuleMet` / `complete`. Both the
  normal and the locked-lockout results use the same helper.
- A `shareWith` link whose partner meets 0 times, or points at a deleted course,
  is an `Impossible share rule`, not a silently ignored link.

## Reset actions are human-only

`src/lib/reset.ts` (default staff / courses / conflicts) may be imported only by
`src/state/usePlanner.ts`, `src/components/FreshStart.tsx` and `src/App.tsx`.
The solver and rule engine must never reach it: a search that could clear a
teacher or a conflict would "solve" an impossible school by deleting the rules.

`tests/reset-guard.test.ts` enforces this three ways: it scans the import graph,
refuses any mention of the clear helpers in scheduling modules, and runs
`generateSchedule` against an impossible school and against a deep-frozen
planner. The frozen run is the strong one — strict-mode code throws on a write,
so passing means the search produced a layout without mutating the planner.
When adding a new helper here, keep it pure and keep it out of `src/lib/solver.ts`
and `src/lib/rules.ts`.

## Catalog version 3

Added `PE7`, `PE8` (Junior High Core, grades 7 and 8) and `JHEL7`, `JHEL8`
("JH Elective 7/8", Junior High Elective). They ship unstaffed with 0 sections in
`createSchoolData()`, so the frozen 76-class default timetable is unchanged —
`upgradeCatalogCourses` adds them add-only to older saves. Bump
`CATALOG_VERSION` whenever rows are added; tests read `CATALOG_SIZE` rather than
a literal 84 so the counts follow the catalog.

## The school's conflict list

Each of the 11 groups is read as **"the following courses may not share a
column"** — all pairs reciprocal — with these rulings the school gave later:

- **Hub groups.** Groups 8, 10 and 11 have `rule: "first"` in `CONFLICT_GROUPS`:
  only the first course (HS ELD L, HS Leadership, HS ELD H, respectively) may
  not share a column with the courses after it. The courses after it may share
  columns with each other. All other groups are `rule: "all"` (default).
- **Support courses** (`SUPPORT_COURSES`, 7 pairs): a "Support" suffix is an
  additional course for students who also take the subject named before it, so a
  student attends both and they conflict. GEOSUP→GEOM, ALGSUP→ALG1+PREALG,
  MSUP7→MATH7, MSUP8→MATH8, **HSMATH→ALG2+STATS**. HS Math Support is an
  elective: the school first named ALG1, ALG2, GEOM and STATS, then removed
  Algebra 1 and Geometry ("there is dedicated support for lower math courses …
  maintain them for Algebra 2 and statistics"); it shares no group with any
  course, so ALG2 and STATS are its only conflicts.
- **Stated conflicts** (`STATED_CONFLICTS`): empty. The one entry ever made,
  ENG9+HENG910, was withdrawn: "Let's actually remove the conflict between Honors
  English 9/10 and English 9; I can see those being placed in the same column
  depending on staffing." They share no group, so removing the entry removes the
  conflict. Earth Science still conflicts with both through Groups 1 and 2.
- **Allowed pairs** (`ALLOWED_PAIRS`, 14, each with its reason): ETHNIC+HEALTH,
  ALG1+PREALG, SPAN1/SPAN2/SPANNAT (all three pairs), AGSCI1+EARTH, AGBIO+BIO,
  AGCHEM+CHEM, ADVAG+PHYS, ENG10+HENG910, ENG11+HENG1112, ENG12+HENG1112,
  ALG2+STATS, GOVTECON+GVFIN.
- `ENGL85` is F and `ENGL1000` is S in `SEMESTER_CODES` (catalog.ts).

`derivedConflictPairs()` = groups + support pairs + stated pairs − allowed pairs
= **181 pairs** (`CONFIRMED_CONFLICT_PAIRS`). `ENGL85`/`ENGL1000` still conflict
as courses, but opposite terms never meet at once: they may share a column under
different teachers, or one teacher's cell (see "Term override" above).

**The conflict list is independent of the shipped catalog, teachers, periods and
section counts.** Never test its feasibility against the 76-cell shipped
timetable; the catalog is only a starting point a school edits. Trust the
school's latest words over anything in this file.

**Counts are in courses, not meetings.** `groupDemand()` and `wholeListDemand()`
weight each running course 1 (a two-section course is one conflicting course;
its sections may sit opposite other courses under the student-level rule).
Against the 7 enabled periods: Group 1=5, 2=4, 3=7, 4=5, 5=5, 6=7, 7=6, 8=2, 9=5,
10=2, 11=2; whole-list heaviest clique = 7 (Group 3: BIO, DRIVER, ENG10, GEOM,
GEOSUP, SPAN2, WHIST). Group 3 is 9 courses / 11 weekly meetings in 7 columns.
Every group fits; the worksheet shows no over-capacity warning and offers
"Apply the 181 missing pairs".

### The student-level rule (`src/lib/student-rule.ts`)

The school accepted "A conflict between two courses stops them sharing a column
only if that would leave a student no way to take both" and chose **student-level**
over **pairwise**, with Example B: GEOM×2 and GEOSUP×2, plus BIO and ENG10, in
two columns passes pairwise but leaves a student only two columns for four
classes. Stated exactly:

> For every set of courses that all conflict with one another (a clique of the
> active conflict graph, opposite terms excepted), a student must be able to give
> each course a different column, chosen from the columns where that course has a
> section.

- `buildStudentRuleModel()` enumerates the maximal cliques (Bron–Kerbosch with
  pivoting). `cliqueMatchable()` is Hall's condition via a small Kuhn matching.
  `firstStudentRuleFailure()` returns the minimal failing subset (what a message
  names). Columns are a bit mask (periods ≤ 30).
- Masks are **optimistic while a grid or search is incomplete**: a course with
  every section placed counts only its occupied columns; a course still missing a
  section also counts every column it is allowed. So a partial grid, locked set or
  locked-only check only reports what no completion could repair.
- **Solver (`solver.ts`).** `studentRuleContext()` builds the active graph from
  `conflictGraph` (pinned overrides already dropped) minus opposite-term pairs.
  `createStudentTracker()` keeps live masks: `allows(unit, period)` tests a
  placement (only cliques touched by the unit), `place`/`unplace` update masks and
  pending section counts, `holds()` is the exact leaf check. `domain()`, `place()`,
  `unplace()`, the leaf, and the locked-seed check use it. `matchColumn` only
  staffs; `greedyPartial` uses the same tracker. `countTimetables()` walks the
  same tree, so counts and builds agree.
- **Rules (`rules.ts`).** `studentMasks()` (used by `checkPlacement`, hence by
  `auditSchedule` and `validateLockedPlacements`) honours `pairAllowed` and skips
  opposite terms; a blocked two-course case still yields `Column conflict` with
  two `courseIds` so App offers the override, and a larger failing set names the
  whole set. `structuralIssues()` reports an `Impossible conflict group` when a
  maximal clique's allowed columns cannot be matched (edges honour
  `searchMayShareColumn`, so a loose override does not relax the search).
- **Tests (`tests/conflicts.test.ts`).** `independentAudit` re-derives the rule
  itself (own Bron–Kerbosch + augmenting-path matching over occupied columns) so
  agreement is real. Named cases: Example A (7-clique, two of them 2-section, fits
  7 columns), Example B (fails; audit rejects the crammed layout), 8-clique × 2
  sections in 7 columns is `Impossible conflict group`; an over-packed planted
  densify case is no longer impossible (4 courses × 2 sections in 7 columns is
  valid now).
- Applying the 181 pairs to `createSchoolData()` gives 0 structural issues and
  `generateSchedule` returns a complete 76-class timetable in about 70 ms; its
  audit carries only a soft "Grade uncovered" whole-grid note, not a conflict.

**Resolved / still open:** ENG10+HENG910 stays allowed (the school confirmed
"Keep English 10 + Honors English 9/10 allowed"). Since v0.1.3 `createSchoolData()` applies
all 181 pairs (and `DEFAULT_PLACEMENTS` was regenerated to pass the audit under them); the
preset button "Apply the 181 missing pairs" in Export ▾ → "Check the school's conflict list"
still fills in a school that cleared or edited its list.

### Allowed pairs vs overrides (`src/lib/allowed-pairs.ts`)

Two different mechanisms both called "allowed":

- **Overrides** (`Course.allowedWith`, `allowPair`/`disallowPair`) are temporary,
  per-iteration experiments. The conflict edge stays; `dropLooseOverrides()`
  strips any override whose two courses are not both locked, and the search only
  honours it once pinned. Used from the course editor and blocked-placement
  dialog.
- **Conflict-list allowances** (the worksheet editor) are saved decisions. They
  remove the conflict edge from both courses (so rules and solver agree), drop
  any override on that pair, and record user-added pairs by catalog code in
  `meta.allowedPairs`. The school's shipped exceptions (`ALLOWED_PAIRS`) are
  not recorded again there; removing one restores the conflict, re-allowing it
  removes the conflict again without adding a record. `missingDefaultPairs()`
  and `addConflictPairsData()` skip `meta.allowedPairs`, so reapplying the
  default list never undoes an allowance. `allowedPairEntries()` lists shipped
  corrections while they are non-conflicting plus planner exceptions.

`ConflictListCheck` now has the allowed-pair editor: two course selects +
"Allow to share a column" (only enabled for a real conflicting pair), and a
"Remove allowance" button on each row. The worksheet modal is `wide`.

### First-run setup wizard (`src/components/SetupWizard.tsx`)

Three steps, each with an "accept the default" card and a hands-on card:

1. **Staff** — accept the default roster, or edit/add teachers in a roster
   panel (reuses `TeacherEditor` via App callbacks). "Remove shipped teachers"
   calls `planner.resetDefaults` through an App callback — the wizard itself
   never imports `reset.ts`, so `tests/reset-guard.test.ts` stays green.
2. **Courses** — accept the default catalog and charted staffing, or search and
   open any course in `CourseEditor` to change its teachers/meetings/term.
3. **Conflicts** — accept the default conflict list (Finish applies the missing
   pairs through `onAddPairs`), or use the embedded `ConflictListCheck` +
   "Clear all conflicts" to set rules and allowances by hand.

Auto-open: `planStartup()` reports `firstOpen` (true only when opening a fresh
school: no saved planner or `?fresh=1`). App opens the wizard when
`planner.firstOpen && !data.meta.setupComplete`. Finish, Skip, or closing the
dialog calls `planner.markSetupComplete()`, which sets `meta.setupComplete`;
saved planners without the flag never auto-open on upgrade. Reopen it from the
Class list "Setup wizard" button, Planner settings ("Open setup wizard"), or
grid Export ▾ → "Setup wizard". `meta.setupComplete` and `meta.allowedPairs` are
optional fields preserved by storage/normalization.

**Wizard is a setup assistant, not a reset button (decided v0.1.3).** A clean reset is
"New from shipped school" in Named saves (leaves other saves untouched) plus the
Clear default staff / courses / conflicts helpers in Planner settings (`FreshStart.tsx`).
Finish never asks `window.confirm` (blocked in embedded previews looks dead); each card is
preselected from the planner's actual state on open (`isShippedStaffRoster`,
`hasShippedCourseAssignments`, conflict presence), so Finish only replaces staff/course
chart when the user explicitly clicks that card and its warning text already says so.
`onApplyDefaultStaff` / `onApplyDefaultCourseAssignments` replace saved roster or shipped
chart (custom courses kept; placements tied to removed staff/courses/sections dropped).

Tests: `bun test` covers `tests/allowed-pairs.test.ts` (allow/remove/reapply,
shipped correction round-trip, override cleanup) and startup `firstOpen`.
Live Chromium checks cover the full wizard accept and custom paths, phone
width, allow/remove persistence across reload, and Build after accepting the
list (76/76 classes, one soft Grade 7 Period 4 coverage note).

The scheduling modules read only `course.conflicts`; `tests/conflicts.test.ts`
enforces this with an import-graph scan and by scheduling courses that appear in
no group.

## Opening view: the class list

The app opens on `ClassList` (`src/components/ClassList.tsx`, model in
`src/lib/class-list.ts`), which groups the school's classes by teacher with a
visible "class list, not a schedule" warning. The grid is a separate tab and says
the same thing while it still holds the shipped `pl-default-*` layout. Never let
the shipped layout read as a finished timetable: `buildClassList().shipped` is the
test for it, and the rule pill says "Class list layout · no schedule claimed".

### Grade coverage is a hard builder rule (`src/lib/solver.ts`)

Grade coverage was only a soft preference and the builder stopped at the first complete layout, so a build could be reported as done while the audit flagged "Grade uncovered". Now:

- A grade is "required" when a running course is open to it and the classes open to it statically cover every enabled column (bipartite matching over free units + locked classes). Required grades must have a class open to them in every enabled column at every solution leaf; live coverage masks plus a matching prune on uncovered columns reject branches that cannot finish.
- A grade whose setup cannot cover every column is a **setup warning** (`Grade coverage warning` in `result.coverageIssues`, or a final `Grade uncovered` issue in `result.coverageIssues` when all classes are placed): the search does not treat it as an impossible rule set, and `complete` is false while any coverage gap exists. `gradeCoverageGaps()` in `rules.ts` is shared by audit and builder.
- Random restarts use a 150 ms time slice for the first 8 attempts, then the full remaining budget, so unlucky branching orders do not consume the whole timeout.
- Solver test fixtures default `settings.grades: []`; tests about coverage set the roster explicitly.

### Saved means closed: no browser confirm in front of a save

Saving must always give visible feedback and close the editor/wizard. `window.confirm` is
blocked (and silently returns false) in embedded previews and some webviews, so a primary
action gated on it looks dead and leaves the dialog open. Rules:

- `SetupWizard.finish()` applies what the selected cards say and calls `onFinish(message)`,
  which closes the wizard, marks setup complete and shows a toast. No `window.confirm`.
  The cards are preselected from the planner's own state on open (`isShippedStaffRoster`,
  `hasShippedCourseAssignments`, conflict state), so opening the wizard on a saved school
  never preselects replacing its staff/courses; replacement is an explicit card click and
  the card text spells out what will be replaced.
- `CourseEditor.submit()` calls `onSave(...)` then `onClose()`; the parent (`App.tsx`)
  shows the toast, including "N existing placements now break a rule" when the audit has
  issues. Validation errors (blank name/code, duplicate code) still keep the editor open.
- In-dialog destructive buttons (course delete, named-save delete) use a two-click inline
  confirm ("Delete" → "Confirm delete"), not `window.confirm`.

### Named saves (v0.1.3, `src/lib/library.ts`)

- Each named planner ("save") is `{ id: "save-xxxxxxxx", name, createdAt, updatedAt, data }`.
  The single working copy in `storage.ts` (DB `classhole-planner`, store `state`) still holds
  the open planner; the library sits above it. **Both `storage.ts` and `library.ts` must open
  IndexedDB at version 2** or the second opener throws `VersionError`.
- Desktop (Electron): `Documents/Class Hole Saves/` (fallback `userData/saves`) with
  `library.json` (`{ version: 1, activeId, saves: [{ id, name, file, createdAt, updatedAt }] }`)
  and one `<slug>-<saveid>.json` per save. Save ids are validated against
  `/^save-[a-z0-9]{4,24}$/` and file names must be a basename (no path escapes). Writes are
  temp-file + rename. Renaming keeps the original file name. `electron/library-store.cjs` has
  no Electron imports and is unit-tested (`tests/library.test.ts`); IPC channels
  `library:list/read/write/remove/set-active/folder/open-folder` are exposed by
  `electron/preload.cjs` as `window.classholeFiles`. `contextBridge` + `sandbox: true`.
- Web: IndexedDB stores `saves` and `library` in the same DB, with `localStorage`
  (`classhole-library-v1`) as fallback; `savesLocation()` / `openSavesFolder()` are no-ops for
  files on the web and the SavesModal says the saves live in this browser.
- `usePlanner.ts` startup goes through a module-level shared `bootPlannerApp()` promise
  (StrictMode double-mount otherwise creates an orphan save record). If there is no active
  named save, the old single-planner working copy becomes the first named save (named after
  `settings.schoolName`), or the shipped school becomes the first save. `?fresh=1` never
  touches the open named save: it creates a new save from the shipped school.
- Autosave (`persistNow`) writes both the working copy and the active named save. Switching
  saves flushes first; the last remaining save cannot be deleted; deleting the active save
  opens the most recently edited readable remaining save. Delete uses a two-click inline
  confirm, not `window.confirm`. Header button `.saves-button` shows the active save name and
  opens `SavesModal` (also Export ▾ → "Named saves…").
- Named-save helpers to reuse in tests: `cleanSaveName`, `uniqueSaveName` (case-insensitive
  dedupe with " (2)"), `newSaveId`, `sortSaves`, `saveFileName`, `saveFileSlug`.

### Shipped defaults in the setup wizard (v0.1.3)

`createDefaultTeachers()` is always the shipped 14; the wizard's "Accept the default staff" and
"Accept the default course assignments" cards read the shipped data (memoized `createSchoolData()`
/ `createDefaultTeachers()`), never the saved roster. `applyDefaultStaffData` and
`applyDefaultCourseAssignmentsData` in `demo.ts` do the replacement (custom courses kept, staff
links and placements tied to removed teachers/courses/sections dropped). `isShippedStaffRoster`
and `hasShippedCourseAssignments` detect an untouched shipped state. Tests for the helpers live
in `tests/library.test.ts` ("shipped defaults helpers"). Solver PREP regression: hard PREP range
`withPrep(2,4)` must solve (`plan()` column-cap prune: `teachersIn(period).size > teachers - prepMin`
rejected; `valueScore` favours columns under the minimum teaching load).

### Adding courses to staff quickly (v0.1.3, `src/lib/quick-assign.ts`, `src/components/QuickAssign.tsx`)

- **Grid picker (`CoursePicker` in `MasterGrid.tsx`)** opens with **Only qualified courses** on
  (`course.staff.includes(teacherId)`), shows "N of M courses list <teacher> as staff", and
  keeps the search + Period ok / Not this period / Qualified / Not this teacher tags. Unticking
  it lists the whole catalog. **Override qualification** is a second toggle: ticking it also
  lifts the qualified-only filter. Picking an unqualified course without the override only
  shows an inline nudge (with a "Turn on override" button) and never places anything. With
  the override on, picking an unqualified course opens an in-dialog prompt (`.picker-prompt`)
  "Add to staff and place <CODE>" / Cancel; Cancel leaves staff and placements untouched.
- **Override placement is atomic:** `planner.placeWithStaffOverride(draft)` uses
  `withTeacherOnStaff(data, courseId, teacherId)` (pure, in `quick-assign.ts`) and only
  commits staff + placement together if `attemptPlacement` returns ok. If any other rule
  blocks it, nothing is written and the usual "Placement blocked" modal lists the reasons
  with a `.form-note` saying the teacher was not added and the grid is unchanged. The retry
  flow (`retryPlace`) carries `overrideStaff` so "Allow X and Y to share a column" still works
  through the override path. Success toast: "Added <teacher> to <CODE>’s staff list and
  placed <name> in <period>."
- **Staff page quick assign:** an **Add to grid** button (`.qualified-add`) sits next to each
  teacher's qualified-course chips and opens `QuickAssign` in a wide `Modal`. It lists
  `qualifiedCourses(data, teacherId)` (courses whose `staff` includes them) with
  `unplacedMeetings` tags ("2 of 4 left" / "All 4 placed"; zero-meeting or finished rows are
  disabled), a "Select all that need meetings" shortcut, Clear, and **Add to grid** calling
  `planner.quickAssign(teacherId, ids)`. The dialog stays open after placing, updates the
  counts, shows `.quick-report` (placed summary, blocked courses with the unique issue
  titles from the closest attempt) and toasts the summary.
- **`quickAssignCourses(data, teacherId, courseIds)`** places each remaining meeting
  (`max(0, floor(sections)) - placed`) into enabled periods in order, taking the first period
  where `checkPlacement` returns `[]` — so qualification, period rule, fixed period, locked
  PREP, availability, PREP protection (`teachingLimit`), fall/spring cell sharing and the
  student-level column rule all apply unchanged. It never edits staff, limits or rules, never
  exceeds `sections`, keeps existing placements/locks, returns `{ data, placed,
  placedByCourse, blocked: [{ courseId, remaining, issues }], changed }`, returns the input
  `data` identity when nothing was placed (hook then skips `remember()`/`commit()`), and is a
  single undo step when something was. IDs `pl-qa-<seed>-<random>`. Hook actions
  `place`, `placeWithStaffOverride`, `quickAssign` all share module-level `attemptPlacement`
  in `usePlanner.ts` (moved there at module scope so callbacks stay stable).
- Tests: `tests/quick-assign.test.ts` (14 tests: qualification list, meeting counts,
  all-meetings placement re-checked with `checkPlacement`, period rules, unavailable + locked
  PREP skipped, never over sections / second call is a no-op, PREP protection + blocked
  issues, unqualified course refused with "Staff rule", unknown teacher/course ignored,
  fall+spring share a cell while same-term clashes, student-level column conflict, override
  helper add-once/no-mutation, override only lifts the staff rule).

### Wizard and reset-to-defaults fixes (v0.1.3, after the first 0.1.3 build)

- Wizard preselection: `staffMode = isShippedStaffRoster ? "accept" : "custom"`;
  `courseMode = hasShippedCourseAssignments || (rosterIsShipped && coursesEmpty) ? "accept" :
  "custom"`; `conflictMode = "custom"` only when missing default pairs exist and the school
  cleared or replaced them. Clicking "Accept the default staff" sets `staffMode=accept` and
  `courseMode=accept`; "Set up my own staff" sets both to `custom`. `finish()` replaces staff
  with `applyDefaultStaffData`, and resets courses with `applyDefaultCourseAssignmentsData`
  when `courseMode === "accept"` and the roster is (or is becoming) the shipped roster and the
  chart is not already shipped. `hasShippedStaffIds(teachers)` in `demo.ts` is true when every
  shipped teacher id is on the roster (renames allowed).
- `shippedCourseCodes()` (catalog membership) decides which catalog rows the default chart
  restores: catalog rows without chart staff go back to `sections: 0, staff: []`; only
  non-catalog codes count as custom.
- **Reset to shipped defaults:** `resetToShippedData(data)` in `src/lib/reset.ts` (returns
  `{ data, staffReset, coursesRestored, coursesAdded, customKept, pairs, classesDropped,
  versionClassesDropped }`) is the first row of the FreshStart list in Planner settings:
  14 shipped teachers, all 88 catalog rows with shipped content and chart, custom courses
  kept with off-roster staff stripped, `meta.allowedPairs` cleared,
  `conflictsCleared/defaultsCleared` reset, 181 default conflict pairs applied. Two-click
  "Reset to defaults" → "Confirm reset"; `App.tsx` toasts the counts. Matched rows keep ids.
  The wizard is NOT a reset tool (see above).

### Release state

- Local `package.json` and the `vite.config.ts` fallback are `0.1.4`; `CATALOG_VERSION` is 4.
  Version numbering: the v0.1.3 work was first published to the web as v0.1.3, then more
  changes landed (wizard staffing fix, reset-to-shipped-defaults, quick assign + grid
  qualification override) and it was renumbered **0.1.4** before any GitHub tag existed, so
  the live site and the next tag agree. Public repo `Fractured512/Class-Hole`: `main` at
  `434484f` (v0.1.2), release **v0.1.2** published with both exes; **no v0.1.3 tag/release
  exists** and none should be created — tag `v0.1.4` on updated `main` instead. That tag
  triggers `.github/workflows/windows.yml` to build and attach both exes; the site's Windows
  button resolves to
  `https://github.com/Fractured512/Class-Hole/releases/latest/download/ClassHole-Portable.exe`,
  so publishing `dist/` does not need rebuilding for new releases. Always build the site with
  `VITE_WINDOWS_DOWNLOAD_URL="" bun run build` and grep `dist/assets/*.js` for `github.com/`
  (expect only that one `RELEASE_REPO` URL / no `/download/ClassHole-Portable.exe` fallback).
- This workspace has no git repo or GitHub credentials; pushing and tagging are done by the
  owner from the workspace panel / GitHub. Publishing the site is done with the publish tool
  (prebuilt directory `dist/`).
- v0.1.4 test coverage: 198 tests in 8 files (`tests/library.test.ts`: save helpers, desktop
  file library, shipped-defaults helpers, upgrade migration, reset-to-shipped-defaults;
  `tests/quick-assign.test.ts`: quick assign + qualification override). Saved-grid audit under
  the 181 conflicts: 0 issues, 42/42 grade coverage (`scripts/default-grid.ts`).
- Screenshots from the Chromium verification of quick assign / override live in `artifacts/`
  (`quick-assign-desktop.png`, `quick-assign-phone.png`, `grid-override-desktop.png`,
  `grid-override-phone.png`); `artifacts/` is not served by the app build.
