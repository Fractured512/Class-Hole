/**
 * Regenerate the frozen default timetable.
 *
 * Builds the same planner `createSchoolData()` does, runs the solver until it
 * finds a complete layout that passes the audit, and prints the placements as
 * source that can be pasted into `DEFAULT_PLACEMENTS`.
 *
 *   bun run scripts/default-grid.ts            # print
 *   bun run scripts/default-grid.ts --write    # rewrite demo.ts in place
 */
import { readFileSync, writeFileSync } from "node:fs";
import { auditSchedule } from "../src/lib/rules";
import { generateSchedule } from "../src/lib/solver";
import type { Placement } from "../src/lib/types";
import { createSchoolData } from "../src/lib/demo";

const data = createSchoolData();
let best: { placements: Placement[]; seed: number; issues: number } | null = null;

const overallStart = Date.now();
for (let seed = 1; seed <= 60 && Date.now() - overallStart < 240_000; seed += 1) {
  const started = Date.now();
  const result = generateSchedule({ ...data, placements: [] }, seed, {
    budgetMs: 12_000,
    attempts: 16,
  });
  const audit = result.complete ? auditSchedule({ ...data, placements: result.placements }) : [];
  const issues = result.structural.length + audit.length + result.unplaced.length;
  console.log(
    `seed ${seed}: placed ${result.placements.length}/${result.totalSections} complete=${result.complete} issues=${issues} ${Date.now() - started}ms`,
  );
  if (result.complete && issues === 0) {
    best = { placements: result.placements, seed, issues };
    break;
  }
  if (!best || result.placements.length > best.placements.length) {
    best = { placements: result.placements, seed, issues };
  }
}

if (!best) {
  console.error("no layout produced");
  process.exit(1);
}

const sorted = [...best.placements].sort((a, b) =>
  a.periodId.localeCompare(b.periodId) || a.teacherId.localeCompare(b.teacherId) || a.courseId.localeCompare(b.courseId),
);
const source = sorted
  .map(
    (placement) =>
      `  { courseId: "${placement.courseId}", teacherId: "${placement.teacherId}", periodId: "${placement.periodId}", section: ${placement.section} },`,
  )
  .join("\n");

const file = "src/lib/demo.ts";
const text = readFileSync(file, "utf8");
const next = text.replace(
  /const DEFAULT_PLACEMENTS: Array<Omit<Placement, "id">> = \[[\s\S]*?\];/,
  `const DEFAULT_PLACEMENTS: Array<Omit<Placement, "id">> = [\n${source}\n];`,
);

if (process.argv.includes("--write")) {
  writeFileSync(file, next);
  console.log(`wrote ${sorted.length} placements from seed ${best.seed}`);
} else {
  console.log(next.match(/const DEFAULT_PLACEMENTS[\s\S]*?\n\];/)?.[0]);
}
