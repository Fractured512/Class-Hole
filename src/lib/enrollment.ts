import type { Course, PlannerData } from "./types";
import { activePeriods, estimateFor, enrolledIn } from "./types";

/**
 * Estimated headcount per grade for a course, ignoring blanks and negatives.
 * Grades the course does not admit are dropped so old data cannot leak in.
 */
export function courseGradeEstimates(course: Course): { grade: number; students: number }[] {
  return course.grades
    .slice()
    .sort((a, b) => a - b)
    .map((grade) => ({ grade, students: estimateFor(course, grade) }))
    .filter((row) => row.students > 0);
}

export function courseEstimateTotal(course: Course): number {
  return courseGradeEstimates(course).reduce((sum, row) => sum + row.students, 0);
}

/**
 * Each meeting holds the whole class: a course with 60 grade-12 students and
 * two meetings has 60 in each, because those are 60 students sitting in a room
 * in that period. Splitting would understate every column and make the
 * comparison against enrolled totals meaningless.
 */
export interface ColumnEstimate {
  periodId: string;
  byGrade: Map<number, number>;
  total: number;
}

export interface EnrollmentSummary {
  grades: number[];
  columns: ColumnEstimate[];
  /** Students entered per grade in Planner settings. */
  enrolled: Map<number, number>;
  /** Column figure minus enrolled figure, per grade. */
  deviation: Map<string, Map<number, number>>;
  anyDeviation: boolean;
  unplacedEstimate: number;
}

/**
 * Estimated students per column and grade.
 *
 * A course contributes its full estimate to every column it meets in, and an
 * unplaced course contributes nothing but is reported separately.
 */
export function enrollmentSummary(data: PlannerData): EnrollmentSummary {
  const grades = data.settings.grades.slice().sort((a, b) => a - b);
  const byPeriod = new Map<string, Map<number, number>>();
  for (const period of activePeriods(data)) byPeriod.set(period.id, new Map());

  let unplacedEstimate = 0;
  for (const course of data.courses) {
    const estimates = courseGradeEstimates(course);
    if (estimates.length === 0) continue;
    const placements = data.placements
      .filter((placement) => placement.courseId === course.id)
      .sort((a, b) => a.periodId.localeCompare(b.periodId) || a.section - b.section);

    if (placements.length === 0) {
      unplacedEstimate += estimates.reduce((sum, row) => sum + row.students, 0);
      continue;
    }

    for (const placement of placements) {
      const bucket = byPeriod.get(placement.periodId);
      if (!bucket) continue;
      for (const { grade, students } of estimates) {
        bucket.set(grade, (bucket.get(grade) ?? 0) + students);
      }
    }
  }

  const columns: ColumnEstimate[] = activePeriods(data).map((period) => {
    const byGrade = byPeriod.get(period.id) ?? new Map<number, number>();
    let total = 0;
    for (const value of byGrade.values()) total += value;
    return { periodId: period.id, byGrade, total };
  });

  const enrolled = new Map(grades.map((grade) => [grade, enrolledIn(data, grade)]));
  const deviation = new Map<string, Map<number, number>>();
  let anyDeviation = false;
  for (const column of columns) {
    const row = new Map<number, number>();
    for (const grade of grades) {
      const diff = (column.byGrade.get(grade) ?? 0) - (enrolled.get(grade) ?? 0);
      row.set(grade, diff);
      // Only compare grades the school actually filled in.
      if ((enrolled.get(grade) ?? 0) > 0 && diff !== 0) anyDeviation = true;
    }
    deviation.set(column.periodId, row);
  }

  return { grades, columns, enrolled, deviation, anyDeviation, unplacedEstimate };
}

/** True when the school has entered any estimate at all. */
export function hasEstimates(data: PlannerData): boolean {
  return (
    data.courses.some((course) => courseEstimateTotal(course) > 0) ||
    data.settings.grades.some((grade) => enrolledIn(data, grade) > 0)
  );
}
