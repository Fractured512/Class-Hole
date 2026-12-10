/**
 * Turn a planner export into the app's shipped exclusion list.
 *
 *   bun scripts/apply-exclusions.ts path/to/classhole-planner.json
 *
 * The export stores conflicts by course id; the shipped list keys them by course
 * code so it survives ids changing. Pairs are deduplicated and written once,
 * with the alphabetically lower code first, because the app treats a conflict as
 * mutual.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type Course = { id: string; code: string; name: string; conflicts?: string[] };
type Export = { courses?: Course[] };

const file = process.argv[2];
if (!file) {
  console.error("Usage: bun scripts/apply-exclusions.ts <planner-export.json>");
  process.exit(1);
}

const raw = JSON.parse(readFileSync(resolve(file), "utf8")) as Export;
const courses = raw.courses ?? [];
if (courses.length === 0) {
  console.error("No courses found in that file — is it a Class Hole planner export?");
  process.exit(1);
}

const byId = new Map<string, Course>();
const byCode = new Map<string, Course>();
for (const course of courses) {
  byId.set(course.id, course);
  byCode.set(course.code.trim().toUpperCase(), course);
}

const pairs = new Map<string, [string, string]>();
const missing: string[] = [];

for (const course of courses) {
  const from = course.code.trim().toUpperCase();
  for (const otherId of course.conflicts ?? []) {
    const other = byId.get(otherId);
    if (!other) {
      missing.push(`${from} -> ${otherId}`);
      continue;
    }
    const to = other.code.trim().toUpperCase();
    if (from === to) continue;
    const [a, b] = [from, to].sort();
    pairs.set(`${a}|${b}`, [a, b]);
  }
}

const sorted = [...pairs.values()].sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));

const body = sorted.map(([a, b]) => `  ["${a}", "${b}"],`).join("\n");
const out = `/**
 * Course exclusions shipped with the app.
 *
 * Generated — do not edit by hand. Rebuild it from a planner export with:
 *
 *   bun scripts/apply-exclusions.ts path/to/classhole-planner.json
 *
 * Pairs are course codes, listed once with the lower code first. They are
 * applied symmetrically, so "A with B" also means "B with A".
 */
export const DEFAULT_EXCLUSION_PAIRS: [string, string][] = [
${body}${body ? "\n" : ""}];
`;

writeFileSync(resolve("src/lib/default-exclusions.ts"), out);

const withConflicts = courses.filter((course) => (course.conflicts ?? []).length > 0).length;
console.log(`Read ${courses.length} courses; ${withConflicts} carry exclusions.`);
console.log(`Wrote ${sorted.length} unique pairs to src/lib/default-exclusions.ts`);
if (missing.length > 0) {
  console.log(`\n${missing.length} conflict references point at missing courses and were skipped:`);
  for (const line of missing.slice(0, 10)) console.log(`  ${line}`);
  if (missing.length > 10) console.log(`  …and ${missing.length - 10} more`);
}
if (sorted.length > 0) {
  const codes = new Set(sorted.flat());
  console.log(`\nCodes involved: ${[...codes].sort().join(", ")}`);
}
