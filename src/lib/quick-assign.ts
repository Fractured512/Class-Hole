import { checkPlacement, type Issue } from "./rules";
import { activePeriods, type Placement, type PlannerData } from "./types";

/**
 * One undo step. Almost every step is only about the grid's placements; the
 * qualification override also changes a course's staff list, so that step
 * carries the staff lists it replaced and undo puts them back too.
 */
export interface UndoStep {
  placements: Placement[];
  /** Course id → staff list before the step, for courses the step changed. */
  staff?: Record<string, string[]>;
}

/** The planner as it was before one undo step was applied. */
export function undoStepData(current: PlannerData, step: UndoStep): PlannerData {
  const next: PlannerData = { ...current, placements: step.placements };
  if (!step.staff) return next;
  const saved = step.staff;
  return {
    ...next,
    courses: next.courses.map((course) =>
      Object.prototype.hasOwnProperty.call(saved, course.id)
        ? { ...course, staff: [...saved[course.id]] }
        : course,
    ),
  };
}

/**
 * Quick course assignment from the Staff page.
 *
 * A teacher's "qualified courses" are the courses whose staff list includes
 * them. This module places the meetings a teacher still owes for any of those
 * courses into free periods on the grid, trying the enabled periods in order
 * and accepting a period only when `checkPlacement` says the class breaks no
 * rule at all — the same test a click in the grid uses: qualification, period
 * rules, fixed periods, locked PREP, availability, the teacher's PREP
 * protection, fall/spring cell sharing, and the student-level conflict rule.
 *
 * It never changes a course's staff list, a teacher's limits or any rule. When
 * no period can take a meeting, the course is reported back as blocked with the
 * reasons from the closest attempt; nothing is placed for that meeting.
 */

export interface QuickBlocked {
  courseId: string;
  /** Meetings still without a period on the grid. */
  remaining: number;
  /** Why the last meeting could not be placed; empty only if no period is enabled. */
  issues: Issue[];
}

export interface QuickAssignResult {
  data: PlannerData;
  /** Classes added to the grid across every selected course. */
  placed: number;
  /** Classes added per course id. */
  placedByCourse: Record<string, number>;
  /** Selected courses that still have meetings without a period. */
  blocked: QuickBlocked[];
  /** True when the grid changed. */
  changed: boolean;
}

/** Weekly meetings a course asks for (never negative or fractional). */
export function meetingCount(course: { sections: number }): number {
  return Math.max(0, Math.floor(course.sections));
}

/** Meetings of one course that are not on the grid yet. */
export function unplacedMeetings(data: PlannerData, courseId: string): number {
  const course = data.courses.find((item) => item.id === courseId);
  if (!course) return 0;
  const placed = data.placements.filter((placement) => placement.courseId === courseId).length;
  return Math.max(0, meetingCount(course) - placed);
}

/**
 * A copy of the planner with one teacher added to a course's staff list, for
 * the grid's qualification override. Returns the same planner when the teacher
 * is already listed or the course does not exist. The original is untouched;
 * the caller still has to check the placement against every rule before
 * keeping the change.
 */
export function withTeacherOnStaff(data: PlannerData, courseId: string, teacherId: string): PlannerData {
  const course = data.courses.find((item) => item.id === courseId);
  if (!course || course.staff.includes(teacherId)) return data;
  return {
    ...data,
    courses: data.courses.map((item) =>
      item.id === courseId ? { ...item, staff: [...item.staff, teacherId] } : item,
    ),
  };
}

/** Courses a teacher is qualified for: the ones whose staff list names them. */
export function qualifiedCourses(data: PlannerData, teacherId: string) {
  return data.courses.filter((course) => course.staff.includes(teacherId));
}

function newPlacementId(seed: number): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `pl-qa-${seed.toString(36)}-${random}`;
}

/**
 * Place the remaining meetings of each selected course for one teacher.
 * The input planner is never mutated; a new planner is returned when anything
 * was placed.
 */
export function quickAssignCourses(
  data: PlannerData,
  teacherId: string,
  courseIds: string[],
): QuickAssignResult {
  const teacher = data.teachers.find((item) => item.id === teacherId);
  const periods = activePeriods(data);
  let next = data;
  let placed = 0;
  let idSeed = 0;
  const placedByCourse: Record<string, number> = {};
  const blocked: QuickBlocked[] = [];

  if (!teacher) {
    return { data, placed: 0, placedByCourse, blocked, changed: false };
  }

  for (const courseId of courseIds) {
    const course = next.courses.find((item) => item.id === courseId);
    if (!course) continue;
    const total = meetingCount(course);
    const already = next.placements.filter((placement) => placement.courseId === courseId).length;
    const remaining = Math.max(0, total - already);
    if (remaining === 0) continue;

    let added = 0;
    let bestIssues: Issue[] | null = null;
    for (let step = 0; step < remaining; step += 1) {
      let done = false;
      for (const period of periods) {
        const used = new Set(
          next.placements
            .filter((placement) => placement.courseId === courseId)
            .map((placement) => placement.section),
        );
        let section = 1;
        if (total > 1) {
          while (used.has(section) && section < total) section += 1;
        }
        const draft = { courseId, teacherId, periodId: period.id, section };
        const issues = checkPlacement(next, draft);
        if (issues.length === 0) {
          const placement: Placement = {
            id: newPlacementId(idSeed),
            courseId,
            teacherId,
            periodId: period.id,
            section,
            locked: false,
          };
          idSeed += 1;
          next = { ...next, placements: [...next.placements, placement] };
          added += 1;
          placed += 1;
          done = true;
          break;
        }
        // Keep the attempt that got closest, so the report names the tightest
        // rule instead of whatever the first period happened to fail on.
        if (!bestIssues || issues.length < bestIssues.length) bestIssues = issues;
      }
      if (!done) break;
    }

    if (added > 0) placedByCourse[courseId] = added;
    const left = Math.max(0, total - next.placements.filter((placement) => placement.courseId === courseId).length);
    if (left > 0) blocked.push({ courseId, remaining: left, issues: bestIssues ?? [] });
  }

  if (placed === 0) {
    return { data, placed: 0, placedByCourse, blocked, changed: false };
  }
  next = { ...next, meta: { ...next.meta, updatedAt: new Date().toISOString() } };
  return { data: next, placed, placedByCourse, blocked, changed: true };
}
