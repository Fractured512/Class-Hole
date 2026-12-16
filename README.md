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
  a column, and that decision is saved with the planner.
- **Setup wizard:** on a fresh school, walks through staff, courses, and conflict rules,
  with a choice to accept the shipped defaults or set each part up by hand. Reopen it
  later from the Class list, Planner settings, or the grid's Export menu.
- **PREP:** every teacher keeps at least one free column. Lock specific PREP periods
  per teacher, and optionally enforce the per-column PREP range as a hard rule.
- **Generate:** backtracking search that satisfies every rule, then saves the run. Grade
  coverage is enforced too: every grade with running courses gets a class in every
  enabled period. If a grade's course setup cannot cover every column, the run warns
  which grade and period instead of reporting a finished schedule.
- **Versions:** every generated run is saved automatically. Compare any version with
  the current grid, restore it, rename it, or delete it.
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
| `src/state/usePlanner.ts` | State, undo, save/restore, generation |
| `electron/main.cjs` | Desktop shell (serves the built app over localhost) |
| `.github/workflows/windows.yml` | Builds the Windows installer and portable `.exe` |

## Data

Everything is stored locally on the machine running the app. Nothing is uploaded.
