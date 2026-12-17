# Class Hole — Master Schedule Planner

A school master-schedule planner built around the grid you already use: teachers down
the side, periods across the top. Every placement is checked against the course catalog,
and one button builds a conflict-free schedule.

## What it does

- **Grid:** teachers (any number) by periods 0–9. Turn columns on or off per school.
- **Course catalog:** name, code, department, allowed periods, eligible staff, grade
  eligibility (7–12), meetings per week, color, and an optional **fixed period** the
  course must use.
- **Conflicts:** tick which courses cannot share a column. Rules are symmetrical, so
  editing one course updates the other side. A pair is enforced at student level: two
  courses may share a column only when a student could still take both in different
  columns. The conflict worksheet also lets you allow two conflicting courses to share
  a column, and that decision is saved with the planner. The shipped school includes the
  school's 181 default conflict pairs; toggling a course between fall, spring and year sets
  the term default, and opposite-term courses never meet at once.
- **Setup wizard:** on a fresh school, walks through staff, courses, and conflict rules,
  with a choice to accept the shipped defaults or set each part up by hand. Each card starts
  from what your planner already has, so finishing never replaces your own staff or course
  assignments unless you pick that card; accepting the default staff selects the default
  course chart on the next step. Finish closes the wizard and saves. Reopen it later from the
  Class list, Planner settings, or the grid's Export menu.
- **Reset to shipped defaults:** Planner settings → Start from scratch → "Reset to shipped
  defaults" puts back the 14 shipped teachers, the 88-course catalog with its staffing chart,
  and the 181 default conflict pairs, keeping any courses the school added itself.
- **Named saves:** keep several planners, each with a name. Create one from the shipped
  school (a clean reset that leaves your other saves alone), save a copy of the open planner,
  and open, rename or delete them from the header button or Export ▾ → Named saves. On the
  Windows desktop app each save is a JSON file in `Documents\Class Hole Saves` with a
  `library.json` index; in the browser they are kept in this browser on this device.
- **Adding courses to staff quickly:** in the grid's cell picker, "Only qualified courses" limits
  the list to courses the teacher is staffed for; a separate "Override qualification" toggle
  lets you add the teacher to any course's staff list and place it, after a prompt. On the
  Staff tab, **Add to grid** beside a teacher's qualified courses opens a checklist of those
  courses and places their remaining meetings wherever every rule passes, reporting anything
  that could not be placed.
- **PREP:** every teacher keeps at least one free column. Lock specific PREP periods
  per teacher, and optionally enforce the per-column PREP range as a hard rule.
- **Generate:** backtracking search that satisfies every rule, then saves the run. Grade
  coverage is enforced too: every grade with running courses gets a class in every
  enabled period. If a grade's course setup cannot cover every column, the run warns
  which grade and period instead of reporting a finished schedule.
- **Versions:** every generated run is saved automatically. Compare any version with
  the current grid, restore it, rename it, or delete it.
- **Saving:** edits save automatically to the open planner and its named save. Finishing the
  setup wizard or saving a course closes the dialog and shows a confirmation. Older saves
  are upgraded on first open: a planner that never finished setup receives the default
  conflicts once and reopens the wizard to confirm staff and courses.
- **Export:** CSV for the office, JSON for backup and for moving a planner between
  machines (there is a matching import).

## Running it

```bash
bun install
bun run dev        # http://localhost:3000
bun run build      # production build into dist/
```

Windows desktop build: see [WINDOWS.md](WINDOWS.md).

## Where things live

| Path | Purpose |
| --- | --- |
| `src/lib/types.ts` | Data model, departments, colors, PREP helpers |
| `src/lib/rules.ts` | Every validation rule and the audit |
| `src/lib/solver.ts` | Conflict-free generator |
| `src/lib/demo.ts` | Demo school and seeded runs |
| `src/lib/storage.ts` | IndexedDB persistence with localStorage fallback |
| `src/lib/library.ts` | Named saves: browser IndexedDB backend and desktop bridge |
| `src/lib/catalog.ts` | Shipped 88-course catalog and upgrade version |
| `src/lib/quick-assign.ts` | Quick assign from the Staff page and the grid's qualification override helper |
| `src/lib/default-exclusions.ts` | School conflict list and allowed pairs (181 pairs) |
| `src/state/usePlanner.ts` | State, undo, save/restore, named-save actions, generation |
| `src/components/SavesModal.tsx` | Named saves dialog |
| `src/components/QuickAssign.tsx` | Staff page dialog for ticking qualified courses to add to the grid |
| `electron/main.cjs` | Desktop shell (serves the built app over localhost, named-save IPC) |
| `electron/library-store.cjs` | Desktop save files (`Documents/Class Hole Saves`) |
| `.github/workflows/windows.yml` | Builds the Windows installer and portable `.exe` |

## Data

Everything is stored locally on the machine running the app. Nothing is uploaded.

- **Windows desktop app:** named planners are plain JSON files in
  `Documents\Class Hole Saves` — one `<name>-<save-id>.json` per save plus `library.json`
  listing them and which one is open. Copy that folder to back up or move every planner.
  An older single-planner save is picked up automatically as the first named save.
- **Web app:** named planners live in this browser's storage on this device; use
  **Export** to download a planner as a JSON file for backup or another computer.

Current version: **0.1.4** — see the release notes on GitHub for what changed.
