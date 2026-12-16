import { coursesConflict, pairAllowed, searchMayShareColumn, shareClusters } from "./conflicts";
import {
  buildStudentRuleModel,
  cliqueMatchable,
  firstStudentRuleFailure,
  popcount,
  type StudentRuleModel,
} from "./student-rule";
import type { Course, Placement, PlannerData, Teacher } from "./types";
import {
  activePeriods,
  cellKey,
  NON_STUDENT_DEPARTMENT,
  oppositeTerms,
  prepColumnBounds,
  teachingLimit,
  teachingPeriods,
  TERM_LABEL,
  termsOverlap,
} from "./types";

export interface Issue {
  key: string;
  /** Short label, e.g. "Column conflict". */
  kind: string;
  title: string;
  detail: string;
  courseIds: string[];
  placementIds?: string[];
  periodId?: string;
  teacherId?: string;
}

export type Draft = {
  courseId: string;
  teacherId: string;
  periodId: string;
  section: number;
};

export function courseIndex(data: PlannerData): Map<string, Course> {
  return new Map(data.courses.map((course) => [course.id, course]));
}

export function teacherIndex(data: PlannerData): Map<string, Teacher> {
  return new Map(data.teachers.map((teacher) => [teacher.id, teacher]));
}

export function periodIndex(data: PlannerData): Map<string, { id: string; label: string; start: string; end: string }> {
  return new Map(data.settings.periods.map((period) => [period.id, period]));
}

export function conflictsWith(course: Course, otherId: string): boolean {
  return course.conflicts.includes(otherId);
}

/** @deprecated One-sided check. Use coursesConflict() from ./conflicts. */

export function totalSections(data: PlannerData): number {
  return data.courses.reduce((sum, course) => sum + Math.max(0, course.sections), 0);
}

export function sortedIds(ids: string[]): string[] {
  return [...ids].sort();
}

export function courseLabel(course: Course | undefined): string {
  if (!course) return "Unknown course";
  return `${course.code} · ${course.name}`;
}

export function teacherName(teacher: Teacher | undefined): string {
  return teacher?.name ?? "Unassigned teacher";
}

export function periodLabel(data: PlannerData, periodId: string): string {
  return data.settings.periods.find((period) => period.id === periodId)?.label ?? periodId;
}

/**
 * Masks for the student-level rule over a placement set.
 *
 * A course with every section placed can only use the columns it occupies; a
 * course still missing a section can use those columns plus every column it is
 * allowed to use. Conflict edges skip opposite terms and pairs the school has
 * allowed to share a column.
 */
function studentMasks(
  data: PlannerData,
  placements: { courseId: string; periodId: string }[],
): { model: StudentRuleModel; masks: number[] } {
  const active = activePeriods(data);
  const columnBit = new Map(active.map((period, index) => [period.id, 1 << index]));
  const running = data.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0);
  const known = new Map(running.map((course) => [course.id, course]));
  const model = buildStudentRuleModel(
    running.map((course) => course.id),
    (a, b) => {
      const first = known.get(a);
      const second = known.get(b);
      if (!first || !second) return false;
      return (
        coursesConflict(first, second) &&
        !pairAllowed(first, second) &&
        !oppositeTerms(first.term, second.term)
      );
    },
  );
  const placed = new Map<string, { mask: number; count: number }>();
  for (const placement of placements) {
    const bit = columnBit.get(placement.periodId);
    if (!bit) continue;
    const entry = placed.get(placement.courseId) ?? { mask: 0, count: 0 };
    entry.mask |= bit;
    entry.count += 1;
    placed.set(placement.courseId, entry);
  }
  const masks = model.courseIds.map((id) => {
    const course = known.get(id)!;
    const entry = placed.get(id) ?? { mask: 0, count: 0 };
    const total = Math.max(0, Math.floor(course.sections));
    if (entry.count >= total) return entry.mask;
    let allowed = 0;
    for (const periodId of course.pinnedPeriod ? [course.pinnedPeriod] : course.periods) {
      allowed |= columnBit.get(periodId) ?? 0;
    }
    return entry.mask | allowed;
  });
  return { model, masks };
}

/**
 * Validate a single cell placement against every rule in the catalog.
 * `ignorePlacementId` lets an existing placement be re-checked in place.
 */
export function checkPlacement(
  data: PlannerData,
  draft: Draft,
  ignorePlacementId?: string,
): Issue[] {
  const course = data.courses.find((item) => item.id === draft.courseId);
  const teacher = data.teachers.find((item) => item.id === draft.teacherId);
  const period = data.settings.periods.find((item) => item.id === draft.periodId);
  /**
   * A missing course, teacher or period must be reported, never ignored. This
   * used to `return []`, which made an imported file with a stale reference
   * look like a clean schedule. A class nobody can identify is the one thing a
   * timetable must never quietly contain.
   */
  if (!course) {
    return [
      {
        key: `unknown-course:${draft.courseId}`,
        kind: "Unknown reference",
        title: "This class points at a course that is no longer in the catalog",
        detail: `The grid holds a class for course id “${draft.courseId}”, which has been deleted or renamed. Remove the class, or restore the course. The schedule cannot be trusted until it is resolved.`,
        courseIds: [draft.courseId],
      },
    ];
  }
  if (!teacher) {
    return [
      {
        key: `unknown-teacher:${draft.teacherId}`,
        kind: "Unknown reference",
        title: "This class points at a teacher who is no longer on staff",
        detail: `${courseLabel(course)} is filed under teacher id “${draft.teacherId}”, which is not in the staff list. Reassign the class, or re-add the teacher.`,
        courseIds: [course.id],
      },
    ];
  }
  if (!period) {
    return [
      {
        key: `unknown-period:${draft.periodId}`,
        kind: "Unknown reference",
        title: "This class sits in a period that no longer exists",
        detail: `${courseLabel(course)} is filed in period id “${draft.periodId}”, which is not in the period list. Move the class to a real period.`,
        courseIds: [course.id],
      },
    ];
  }
  const courses = courseIndex(data);
  const teachers = teacherIndex(data);
  const issues: Issue[] = [];
  const others = data.placements.filter((placement) => placement.id !== ignorePlacementId);

  if (!period.enabled) {
    issues.push({
      key: `disabled-period:${period.id}`,
      kind: "Period off",
      title: `${period.label} is switched off`,
      detail: `Turn ${period.label} on in Planner settings before scheduling classes into it.`,
      courseIds: [course.id],
      periodId: period.id,
      teacherId: teacher.id,
    });
  }

  if (course.pinnedPeriod && course.pinnedPeriod !== period.id) {
    issues.push({
      key: `pin-period:${course.id}:${period.id}`,
      kind: "Fixed period",
      title: `${course.name} is fixed to ${periodLabel(data, course.pinnedPeriod)}`,
      detail: `${course.name} must meet in ${periodLabel(data, course.pinnedPeriod)}. Clear the fixed period in the course catalog to allow ${period.label}.`,
      courseIds: [course.id],
      periodId: period.id,
      teacherId: teacher.id,
    });
  }

  if (!course.periods.includes(period.id)) {
    issues.push({
      key: `course-period:${course.id}:${period.id}`,
      kind: "Period rule",
      title: `${course.name} cannot meet in ${period.label}`,
      detail: `${course.name} is only allowed in ${course.periods
        .map((id) => periodLabel(data, id))
        .join(", ") || "no periods"}. Change the period rule in the course catalog or pick another cell.`,
      courseIds: [course.id],
      periodId: period.id,
      teacherId: teacher.id,
    });
  }

  if (!course.staff.includes(teacher.id)) {
    issues.push({
      key: `staff:${course.id}:${teacher.id}`,
      kind: "Staff rule",
      title: `${teacher.name} is not listed for ${course.name}`,
      detail: `${course.name} can only be taught by ${course.staff
        .map((id) => teacherName(teachers.get(id)))
        .join(", ") || "no one yet"}. Add ${teacher.name} to the course's staff list first.`,
      courseIds: [course.id],
      teacherId: teacher.id,
    });
  }

  if (teacher.prepPins.includes(period.id)) {
    issues.push({
      key: `prep-pin:${teacher.id}:${period.id}`,
      kind: "Locked PREP",
      title: `${period.label} is ${teacher.name}'s locked PREP period`,
      detail: `${teacher.name} is pinned to PREP in ${period.label}. Change the pin in the Staff tab to teach in this column.`,
      courseIds: [course.id],
      teacherId: teacher.id,
      periodId: period.id,
    });
  }

  if (teacher.unavailable.includes(period.id)) {
    issues.push({
      key: `unavailable:${teacher.id}:${period.id}`,
      kind: "Availability",
      title: `${teacher.name} is unavailable in ${period.label}`,
      detail: `This teacher is marked unavailable for ${period.label}. Clear the unavailability in the Staff tab or choose another teacher.`,
      courseIds: [course.id],
      teacherId: teacher.id,
      periodId: period.id,
    });
  }

  /**
   * A teacher's cell can hold a fall class and a spring class, because they never
   * meet in the same term. A year course, or two courses in the same semester,
   * still collide. This is the only place the allowance is defined; the solver
   * uses the same `termsOverlap` rule when staffing a column.
   */
  const cellMates = others.filter(
    (placement) => placement.periodId === period.id && placement.teacherId === teacher.id,
  );
  const overlapping = cellMates.filter((placement) => {
    const blocker = courses.get(placement.courseId);
    return !blocker || termsOverlap(course.term, blocker.term);
  });
  if (overlapping.length > 0) {
    const sameCell = overlapping[0];
    const blocker = courses.get(sameCell.courseId);
    const termNote =
      course.term !== "Y" && blocker?.term === course.term
        ? ` Both are ${TERM_LABEL[course.term].toLowerCase()} courses, so they would run at the same time.`
        : "";
    /**
     * An override can let a conflicting pair share a *column*, but never one
     * teacher's cell. Saying so here stops the person from reading "override on"
     * as permission for a teacher to be in two rooms at once.
     */
    const overrideNote =
      blocker && pairAllowed(course, blocker)
        ? " The override on this pair lets them share a column, not one teacher's cell."
        : "";
    issues.push({
      key: `teacher-busy:${period.id}:${teacher.id}`,
      kind: "Teacher double-booked",
      title: `${teacher.name} already teaches ${blocker?.name ?? "another course"} in ${period.label}`,
      detail: `${course.name} cannot share a teacher with ${courseLabel(
        blocker,
      )} in the same period.${termNote} A teacher may only share one cell between a fall course and a spring course.${overrideNote} ${courseLabel(
        blocker,
      )} is causing this conflict.`,
      courseIds: [course.id, sameCell.courseId],
      placementIds: [sameCell.id],
      teacherId: teacher.id,
      periodId: period.id,
    });
  }

  const sameCourse = others.find(
    (placement) =>
      placement.courseId === course.id && placement.periodId === period.id,
  );
  if (sameCourse) {
    issues.push({
      key: `course-twice:${course.id}:${period.id}`,
      kind: "Course double-booked",
      title: `${course.name} already meets in ${period.label}`,
      detail: `Sections of ${course.name} must meet in different periods so students can take the course. Two sections are already set for ${period.label}.`,
      courseIds: [course.id],
      placementIds: [sameCourse.id],
      periodId: period.id,
    });
  }

  /**
   * Course conflicts are judged by the school's student-level rule
   * (`student-rule.ts`): conflicting courses may share a column when a student
   * can still take every set of mutually conflicting courses in distinct
   * columns. The draft is added to the grid for this test; courses with
   * sections still to place count with every column they are allowed, so a
   * half-built grid only reports what no completion could repair.
   */
  const proposed = [
    ...(ignorePlacementId ? others : data.placements),
    {
      id: "__draft_column_test__",
      courseId: draft.courseId,
      teacherId: draft.teacherId,
      periodId: draft.periodId,
      section: draft.section,
    },
  ];
  const columnModel = studentMasks(data, proposed);
  const courseNode = columnModel.model.index.get(course.id);
  if (courseNode !== undefined) {
    const failing = firstStudentRuleFailure(columnModel.model, columnModel.masks, [courseNode]);
    if (failing) {
      const ids = failing.map((node) => columnModel.model.courseIds[node]);
      const named = ids.map((id) => courses.get(id)).filter((item): item is Course => Boolean(item));
      const names = named.map((item) => item.name);
      issues.push({
        key: `column:${period.id}:${sortedIds(ids).join("~")}`,
        kind: "Column conflict",
        title:
          names.length === 2
            ? `${course.name} conflicts with ${names.find((name) => name !== course.name) ?? names[0]} in ${period.label}`
            : `${course.name} cannot share ${period.label} with ${names.filter((name) => name !== course.name).join(", ")}`,
        detail:
          names.length === 2
            ? `${course.name} and ${courseLabel(named.find((item) => item.id !== course.id))} are defined as conflicting, so they cannot run in the same column. ${names.find((name) => name !== course.name)} is currently placed in ${period.label}. Move one of them to another period, turn on the override beside this pair in the course editor to let them share a column, or edit the conflict rule.`
            : `${names.join(", ")} all conflict with one another. With these placements there are not enough different ${period.label}-free columns for a student to take all of them, so one of them must move.`,
        courseIds: ids,
        placementIds: others
          .filter((placement) => placement.periodId === period.id && ids.includes(placement.courseId))
          .map((placement) => placement.id),
        periodId: period.id,
      });
    }
  }

  for (const partnerId of course.shareWith ?? []) {
    const partner = courses.get(partnerId);
    if (!partner || Math.max(0, Math.floor(partner.sections)) === 0) continue;
    const partnerPeriods = new Set(
      others.filter((placement) => placement.courseId === partnerId).map((placement) => placement.periodId),
    );
    // Nothing to check until the partner is on the grid somewhere.
    if (partnerPeriods.size === 0 || partnerPeriods.has(period.id)) continue;
    issues.push({
      key: `share-column:${course.id}:${partnerId}:${period.id}`,
      kind: "Shared column",
      title: `${course.name} must share a column with ${partner.name}`,
      detail: `${course.name} is set to share a column with ${partner.name}, but ${partner.name} meets in ${[
        ...partnerPeriods,
      ]
        .map((id) => periodLabel(data, id))
        .join(", ")}. Move one of them so both sit in the same column.`,
      courseIds: [course.id, partnerId],
      placementIds: others
        .filter((placement) => placement.courseId === partnerId)
        .map((placement) => placement.id),
      periodId: period.id,
    });
  }

  if (data.settings.prepHardColumnCheck) {
    const freeInColumn = data.teachers.filter(
      (item) =>
        !others.some(
          (placement) => placement.teacherId === item.id && placement.periodId === period.id,
        ),
    );
    if (freeInColumn.some((item) => item.id === teacher.id) && freeInColumn.length <= 1) {
      issues.push({
        key: `prep-column-min:${period.id}`,
        kind: "PREP column rule",
        title: `${period.label} would have no teacher on PREP`,
        detail: `The hard PREP column rule keeps at least one teacher free in every column. ${teacher.name} is the last one free in ${period.label}, so this class needs another period or teacher.`,
        courseIds: [course.id],
        teacherId: teacher.id,
        periodId: period.id,
      });
    }
  }

  // Load is measured in columns: teaching a fall class and a spring class in the
  // same cells the year fills one period, not two.
  const teachingColumns = new Set(
    others.filter((placement) => placement.teacherId === teacher.id).map((placement) => placement.periodId),
  );
  const alreadyInColumn = cellMates.length > 0;
  const load = teachingColumns.size + (alreadyInColumn ? 0 : 1);
  const previousLoad = teachingColumns.size;
  const limit = teachingLimit(data, teacher.id);
  if (load > limit) {
    issues.push({
      key: `load:${teacher.id}`,
      kind: "PREP protection",
      title: `${teacher.name} would lose their PREP period`,
      detail: `${teacher.name} already teaches ${previousLoad} of ${activePeriods(data).length} periods. Every teacher keeps at least ${
        data.settings.minPrepPerTeacher
      } free column${data.settings.minPrepPerTeacher === 1 ? "" : "s"}, so ${course.name} needs another teacher or another period.`,
      courseIds: [course.id],
      teacherId: teacher.id,
    });
  }

  return dedupeIssues(issues);
}

export function dedupeIssues(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    if (seen.has(issue.key)) return false;
    seen.add(issue.key);
    return true;
  });
}

/** Every rule violation in the current grid, one issue per problem pair. */
/**
 * Rules that can only be judged across the whole grid, not one cell at a time.
 *
 * These exist because a limit or a meeting count can be lowered after classes
 * are already placed. `checkPlacement` guards the moment a class is put down;
 * nothing re-read the whole grid, so a teacher could sit above their limit, or
 * a course could hold more classes than it meets, with the badge still green.
 *
 * A grade coverage gap is only an error once every meeting has been placed:
 * while a schedule is half-built, "grade 9 has no class in P3" is just the work
 * still to do, and reporting 40 of those would bury the real problems.
 */
function gridIssues(data: PlannerData): Issue[] {
  const issues: Issue[] = [];
  const knownTeachers = teacherIndex(data);
  const periods = new Set(data.settings.periods.map((period) => period.id));

  /*
   * Unknown references are reported by `checkPlacement` for every placement,
   * which this function is called from; repeating them here would double every
   * dangling class in the list.
   */

  // 2. Two class entries sharing an id. `checkPlacement` ignores the entry with
  //    the id it is checking, so a duplicate id hides whatever the other entry
  //    clashes with. Imported files are the usual source.
  const idCounts = new Map<string, number>();
  for (const placement of data.placements) {
    idCounts.set(placement.id, (idCounts.get(placement.id) ?? 0) + 1);
  }
  for (const [id, count] of idCounts) {
    if (count < 2) continue;
    issues.push({
      key: `duplicate-id:${id}`,
      kind: "Duplicate class entry",
      title: `${count} classes share the same internal id`,
      detail: `${count} entries on the grid use the id “${id}”. Their clashes cannot be checked reliably, because each one is skipped when the other is examined. This comes from an imported or damaged file; remove one of the duplicates, then review the grid again.`,
      courseIds: [],
    });
  }

  // 3. Teaching beyond the current limit, measured in columns the way the
  //    solver measures it. Catches a maxLoad lowered after the grid was built.
  const columns = new Map<string, Set<string>>();
  for (const placement of data.placements) {
    if (!knownTeachers.has(placement.teacherId) || !periods.has(placement.periodId)) continue;
    const used = columns.get(placement.teacherId) ?? new Set<string>();
    used.add(placement.periodId);
    columns.set(placement.teacherId, used);
  }
  for (const teacher of data.teachers) {
    const used = columns.get(teacher.id);
    if (!used) continue;
    const limit = teachingLimit(data, teacher.id);
    if (used.size > limit) {
      issues.push({
        key: `overload:${teacher.id}`,
        kind: "Teacher overloaded",
        title: `${teacher.name} is scheduled for ${used.size} periods, but their limit is ${limit}`,
        detail: `${teacher.name} teaches in ${used.size} of ${activePeriods(data).length} periods. Their maximum load is ${teacher.maxLoad}, and the ${Math.max(1, data.settings.minPrepPerTeacher)} free PERIOD${
          Math.max(1, data.settings.minPrepPerTeacher) === 1 ? "" : "S"
        } the school requires leaves room for ${limit}. Move one class to another teacher, or raise the limit and lower the PREP requirement.`,
        courseIds: [],
        teacherId: teacher.id,
      });
    }
  }

  // 4. More classes on the grid than the course meets. Lowering "meetings per
  //    week" used to leave the extra classes in place, invisible to the audit.
  const placedCount = new Map<string, number>();
  for (const placement of data.placements) {
    placedCount.set(placement.courseId, (placedCount.get(placement.courseId) ?? 0) + 1);
  }
  for (const course of data.courses) {
    const count = placedCount.get(course.id) ?? 0;
    const sections = Math.max(0, Math.floor(course.sections));
    if (count > sections) {
      issues.push({
        key: `extra-meetings:${course.id}`,
        kind: "Extra meetings",
        title: `${course.name} has ${count} classes on the grid but meets ${sections} time${sections === 1 ? "" : "s"}`,
        detail: `${course.name} is set to ${sections} meeting${sections === 1 ? "" : "s"} a week, yet ${count} classes are placed. This usually follows lowering the meeting count with classes already on the grid. Remove the extra classes, or raise the count back to ${count}.`,
        courseIds: [course.id],
      });
    }
  }

  /*
   * 5. Grade coverage, judged only when no placeable class is still missing.
   *    Counting raw placements against raw sections was wrong in both
   *    directions: adding a catalog course with no staff raised the total and
   *    silently switched coverage off, while a course nobody can teach kept it
   *    switched off forever. "Placeable" means a course that has sections, at
   *    least one eligible teacher and at least one allowed period.
   */
  const placeableGap = data.courses.some((course) => {
    const sections = Math.max(0, Math.floor(course.sections));
    if (sections === 0 || course.staff.length === 0 || course.periods.length === 0) return false;
    return (placedCount.get(course.id) ?? 0) < sections;
  });
  if (data.placements.length > 0 && !placeableGap) {
    for (const gap of gradeCoverageGaps(data, data.placements)) {
      const period = data.settings.periods.find((item) => item.id === gap.periodId);
      issues.push({
        key: `coverage:${gap.periodId}:${gap.grade}`,
        kind: "Grade uncovered",
        title: `Grade ${gap.grade} has no class in ${period?.label ?? gap.periodId}`,
        detail: `The grid is complete, but no course open to grade ${gap.grade} meets in ${period?.label ?? gap.periodId}. Those students would have nowhere to go. Add a class for that grade in this period, or mark the period closed.`,
        courseIds: [],
        periodId: gap.periodId,
      });
    }
  }

  return issues;
}

/**
 * Enabled columns where an offered grade has no class.
 *
 * Shared by the grid audit and the builder so they never disagree about what
 * counts as a grade gap: a grade is only judged when at least one running
 * course is open to it, and it needs a class in every enabled column.
 */
export function gradeCoverageGaps(
  data: PlannerData,
  placements: Placement[] = data.placements,
): { grade: number; periodId: string }[] {
  const courses = courseIndex(data);
  const gaps: { grade: number; periodId: string }[] = [];
  for (const period of activePeriods(data)) {
    const here = placements.filter((placement) => placement.periodId === period.id);
    for (const grade of data.settings.grades) {
      const offered = data.courses.some(
        (course) => course.sections > 0 && course.grades.includes(grade),
      );
      if (!offered) continue;
      const taught = here.some((placement) => courses.get(placement.courseId)?.grades.includes(grade));
      if (!taught) gaps.push({ grade, periodId: period.id });
    }
  }
  return gaps;
}

export function auditSchedule(data: PlannerData): Issue[] {
  const issues: Issue[] = [];
  if (data.settings.prepHardColumnCheck) {
    for (const issue of prepColumnIssues(data, data.placements)) {
      issues.push(issue);
    }
  }
  for (const placement of data.placements) {
    const found = checkPlacement(
      data,
      {
        courseId: placement.courseId,
        teacherId: placement.teacherId,
        periodId: placement.periodId,
        section: placement.section,
      },
      placement.id,
    );
    for (const issue of found) {
      issues.push({
        ...issue,
        placementIds: [...(issue.placementIds ?? []), placement.id],
      });
    }
  }
  for (const issue of gridIssues(data)) issues.push(issue);
  return dedupeIssues(issues);
}

export interface GradeCoverage {
  periodId: string;
  grades: { grade: number; courses: string[] }[];
}

export function gradeCoverage(data: PlannerData): GradeCoverage[] {
  const courses = courseIndex(data);
  return activePeriods(data).map((period) => ({
    periodId: period.id,
    grades: data.settings.grades.map((grade) => ({
      grade,
      courses: data.placements
        .filter((placement) => placement.periodId === period.id)
        .map((placement) => courses.get(placement.courseId))
        .filter((course): course is Course => Boolean(course?.grades.includes(grade)))
        .map((course) => course.id),
    })),
  }));
}

export function coverageCount(data: PlannerData, placements: Placement[] = data.placements): number {
  const courses = courseIndex(data);
  let count = 0;
  for (const period of activePeriods(data)) {
    const here = placements.filter((placement) => placement.periodId === period.id);
    for (const grade of data.settings.grades) {
      if (
        here.some((placement) => courses.get(placement.courseId)?.grades.includes(grade))
      ) {
        count += 1;
      }
    }
  }
  return count;
}

export function teacherLoads(data: PlannerData, placements: Placement[] = data.placements): Map<string, number> {
  const loads = new Map<string, number>();
  for (const teacher of data.teachers) loads.set(teacher.id, 0);
  const columns = new Map<string, Set<string>>();
  for (const placement of placements) {
    const used = columns.get(placement.teacherId) ?? new Set<string>();
    used.add(placement.periodId);
    columns.set(placement.teacherId, used);
  }
  for (const [teacherId, used] of columns) loads.set(teacherId, used.size);
  return loads;
}

export interface ScheduleMetrics {
  placed: number;
  total: number;
  coverage: number;
  coverageTotal: number;
  conflicts: number;
  loadLow: number;
  loadHigh: number;
}

export function scheduleMetrics(data: PlannerData, placements: Placement[]): ScheduleMetrics {
  const loads = [...teacherLoads(data, placements).values()];
  const used = loads.filter((value) => value > 0);
  return {
    placed: placements.length,
    total: totalSections(data),
    coverage: coverageCount(data, placements),
    coverageTotal: activePeriods(data).length * data.settings.grades.length,
    conflicts: auditFor(data, placements).length,
    loadLow: used.length ? Math.min(...used) : 0,
    loadHigh: used.length ? Math.max(...used) : 0,
  };
}

/** Audit a hypothetical placement set (used for snapshots). */
export function auditFor(data: PlannerData, placements: Placement[]): Issue[] {
  return auditSchedule({ ...data, placements });
}

/**
 * Problems that no arrangement can solve, such as a group of mutually
 * conflicting courses larger than the number of available periods.
 */
export function structuralIssues(data: PlannerData): Issue[] {
  const issues: Issue[] = [];
  const courses = data.courses.filter((course) => course.sections > 0);

  for (const course of courses) {
    if (course.periods.length === 0) {
      issues.push({
        key: `no-periods:${course.id}`,
        kind: "Course rule gap",
        title: `${course.name} has no allowed periods`,
        detail: "Give the course at least one period in its catalog definition.",
        courseIds: [course.id],
      });
    }
    if (course.staff.length === 0) {
      issues.push({
        key: `no-staff:${course.id}`,
        kind: "Course rule gap",
        title: `${course.name} has no eligible staff`,
        detail: "Add at least one teacher to the course so it can be scheduled.",
        courseIds: [course.id],
      });
    }
    if (course.grades.length === 0 && course.department !== NON_STUDENT_DEPARTMENT) {
      // A duty block (TOSA, dean, testing support) is deliberately grade-free:
      // it is a teacher's time, not a class students enrol in. Asking for a
      // grade would force a fake one and inflate that column's coverage.
      issues.push({
        key: `no-grades:${course.id}`,
        kind: "Course rule gap",
        title: `${course.name} is open to no grades`,
        detail: "Select at least one grade that may take this course.",
        courseIds: [course.id],
      });
    }
    if (course.pinnedPeriod) {
      const pinned = data.settings.periods.find((period) => period.id === course.pinnedPeriod);
      if (!pinned) {
        issues.push({
          key: `pin-missing:${course.id}`,
          kind: "Course rule gap",
          title: `${course.name} is fixed to a period that no longer exists`,
          detail: "Choose a fixed period again, or clear it.",
          courseIds: [course.id],
        });
      } else if (!pinned.enabled) {
        issues.push({
          key: `pin-disabled:${course.id}`,
          kind: "Course rule gap",
          title: `${course.name} is fixed to ${pinned.label}, which is switched off`,
          detail: `Turn ${pinned.label} on in Planner settings or clear the course's fixed period.`,
          courseIds: [course.id],
          periodId: pinned.id,
        });
      } else if (!course.periods.includes(pinned.id)) {
        issues.push({
          key: `pin-not-allowed:${course.id}`,
          kind: "Course rule gap",
          title: `${course.name} is fixed to ${pinned.label}, but that period is not allowed for it`,
          detail: "Add the period to the course's allowed periods, or choose a different fixed period.",
          courseIds: [course.id],
          periodId: pinned.id,
        });
      }
      if (course.sections > 1) {
        issues.push({
          key: `pin-sections:${course.id}`,
          kind: "Course rule gap",
          title: `${course.name} meets ${course.sections} times but is fixed to one period`,
          detail: "A fixed period only works for a single meeting. Set meetings to 1 or clear the fixed period.",
          courseIds: [course.id],
        });
      }
    }

    if (course.periods.length > 0 && course.sections > course.periods.length) {
      issues.push({
        key: `sections-over-periods:${course.id}`,
        kind: "Section count",
        title: `${course.name} needs ${course.sections} periods but only allows ${course.periods.length}`,
        detail: `Each section must meet in a different period. Allow more periods or reduce the section count to ${course.periods.length}.`,
        courseIds: [course.id],
      });
    }
  }

  /**
   * Shared-column rules can contradict each other before any search happens.
   * Say so plainly rather than letting the generator run out of options.
   */
  for (const course of courses) {
    /*
     * A shared-column link needs a class on both sides. If the partner has no
     * meetings, there is no column for this course to share, and the rule can
     * never be met — report it instead of quietly dropping the link from the
     * checks below.
     */
    for (const partnerId of course.shareWith ?? []) {
      const partner = data.courses.find((item) => item.id === partnerId);
      if (!partner) {
        issues.push({
          key: `share-missing:${course.id}:${partnerId}`,
          kind: "Impossible share rule",
          title: `${course.name} must share a column with a course that no longer exists`,
          detail: "The shared-column link points at a course that is not in the catalog. Remove the link, or restore the course it refers to.",
          courseIds: [course.id],
        });
        continue;
      }
      if (Math.max(0, partner.sections) > 0) continue;
      issues.push({
        key: `share-empty:${course.id}:${partner.id}`,
        kind: "Impossible share rule",
        title: `${course.name} must share a column with ${partner.name}, but ${partner.name} meets 0 times`,
        detail: `A shared-column link puts both classes in the same period. ${partner.name} has no meetings on the grid, so there is nothing to share. Give ${partner.name} at least one meeting, or remove the shared-column link.`,
        courseIds: [course.id, partner.id],
      });
    }
    const partners = (course.shareWith ?? [])
      .map((id) => courses.find((item) => item.id === id))
      .filter((item): item is Course => item !== undefined && Math.max(0, item.sections) > 0);
    if (partners.length === 0) continue;
    const meetingCount = Math.max(1, Math.floor(course.sections));
    const smallestPartner = Math.min(...partners.map((partner) => Math.max(1, Math.floor(partner.sections))));
    if (meetingCount > smallestPartner) {
      const tight = partners.filter((partner) => partner.sections < meetingCount);
      issues.push({
        key: `share-count:${course.id}`,
        kind: "Impossible share rule",
        title: `${course.name} meets ${meetingCount} times but must share a column with a course that meets ${smallestPartner}`,
        detail: `Every ${course.name} class needs ${tight
          .map((partner) => partner.name)
          .join(" and ")} in its column, but ${tight.length === 1 ? "that course meets" : "those courses meet"} fewer times. Reduce ${course.name}'s meetings or add meetings to the shared course.`,
        courseIds: [course.id, ...tight.map((partner) => partner.id)],
      });
    }
  }

  for (const cluster of shareClusters(data.courses)) {
    const ids = cluster.courses.map((course) => course.id);
    for (let i = 0; i < cluster.courses.length; i += 1) {
      for (let j = i + 1; j < cluster.courses.length; j += 1) {
        if (!coursesConflict(cluster.courses[i], cluster.courses[j])) continue;
        // An explicit override already permits the shared column.
        if (pairAllowed(cluster.courses[i], cluster.courses[j])) continue;
        // Opposite semesters can share one cell, satisfying both rules at once.
        if (oppositeTerms(cluster.courses[i].term, cluster.courses[j].term)) continue;
        issues.push({
          key: `share-conflict:${cluster.courses[i].id}:${cluster.courses[j].id}`,
          kind: "Impossible share rule",
          title: `${cluster.courses[i].name} cannot both share a column and conflict with ${cluster.courses[j].name}`,
          detail: "A course cannot meet in the same column as a course it is defined to conflict with. Remove the conflict rule or the shared-column link.",
          courseIds: [cluster.courses[i].id, cluster.courses[j].id],
        });
      }
    }

    const pins = new Set(
      cluster.courses.map((course) => course.pinnedPeriod).filter((id): id is string => Boolean(id)),
    );
    if (pins.size > 1) {
      issues.push({
        key: `share-pins:${cluster.key}`,
        kind: "Impossible share rule",
        title: `${cluster.courses.map((course) => course.code).join(" and ")} are fixed to different periods but must share a column`,
        detail: "Clear one of the fixed periods, or remove the shared-column link.",
        courseIds: ids,
      });
    }

    /*
     * Sharing a column puts these classes in the same period. If only one
     * teacher is eligible for both, that teacher is in two rooms at once, and no
     * amount of searching can fix it. Say it before the search starts instead
     * of reporting a generic "no slot available".
     */
    for (let i = 0; i < cluster.courses.length; i += 1) {
      for (let j = i + 1; j < cluster.courses.length; j += 1) {
        const a = cluster.courses[i];
        const b = cluster.courses[j];
        // Opposite semesters never meet, so one teacher may hold both.
        if (oppositeTerms(a.term, b.term)) continue;
        const onlyA = a.staff.length === 1 ? a.staff[0] : null;
        const onlyB = b.staff.length === 1 ? b.staff[0] : null;
        if (!onlyA || !onlyB || onlyA !== onlyB) continue;
        const teacher = data.teachers.find((item) => item.id === onlyA);
        issues.push({
          key: `share-teacher:${a.id}:${b.id}`,
          kind: "Impossible share rule",
          title: `${a.name} and ${b.name} share a column but only ${teacher?.name ?? "one teacher"} can teach both`,
          detail: `${a.name} and ${b.name} are set to meet in the same column, which puts them in the same period. ${teacher?.name ?? "That teacher"} is the only eligible teacher for both, so one person would be needed in two rooms at once. Add another eligible teacher to one of the courses, or remove the shared-column link and let them sit in different columns.`,
          courseIds: [a.id, b.id],
        });
      }
    }

    if (cluster.courses.every((course) => course.periods.length > 0)) {
      const common = cluster.courses
        .map((course) => new Set(course.periods))
        .reduce((shared, next) => new Set([...shared].filter((id) => next.has(id))));
      if (common.size === 0) {
        issues.push({
          key: `share-periods:${cluster.key}`,
          kind: "Impossible share rule",
          title: `${cluster.courses.map((course) => course.code).join(" and ")} have no period in common`,
          detail: "Courses that must share a column need at least one period both are allowed to meet in. Widen their period rules.",
          courseIds: ids,
        });
      }
    }
  }

  // Hard capacity ceiling. A year class always needs its own teacher-column
  // slot; a fall class and a spring class may share one, so the optimistic
  // ceiling pairs as many semester meetings as possible. Anything above that
  // cannot be timetabled no matter how the columns are arranged.
  if (data.teachers.length > 0 && courses.length > 0) {
    const meetings = courses.reduce((sum, course) => sum + Math.max(1, course.sections), 0);
    const fall = courses
      .filter((course) => course.term === "F")
      .reduce((sum, course) => sum + Math.max(1, course.sections), 0);
    const spring = courses
      .filter((course) => course.term === "S")
      .reduce((sum, course) => sum + Math.max(1, course.sections), 0);
    const shared = Math.min(fall, spring);
    const needed = meetings - shared;
    const capacity = data.teachers.reduce((sum, teacher) => sum + teachingLimit(data, teacher.id), 0);
    if (needed > capacity) {
      issues.push({
        key: "teacher-capacity",
        kind: "Not enough teaching time",
        title: `${needed} teacher-slots are needed, but the staff can cover ${capacity}`,
        detail: `With ${data.teachers.length} teacher${data.teachers.length === 1 ? "" : "s"} and ${activePeriods(data).length} periods, the most the week can hold is ${capacity} teacher-slots. A fall and a spring course can share one cell, but even pairing every semester meeting leaves ${needed} slots needed. Add a teacher, enable another period, lower a section count, or raise a teacher's load.`,
        courseIds: [],
      });
    }
  }

  /*
   * The hard PREP column range can be impossible on arithmetic alone. Every
   * teacher not teaching in a column is on PREP, so PREP summed over the week is
   * teachers × columns − teaching slots. Shared fall/spring cells only reduce
   * the slots used, so using the raw meeting count gives a lower bound: if that
   * lower bound already exceeds max × columns, no arrangement can stay inside
   * the range and saying so is the honest answer.
   */
  if (data.settings.prepHardColumnCheck) {
    const columns = activePeriods(data).length;
    const teachers = data.teachers.length;
    const meetings = totalSections(data);
    const max = data.settings.maxPrepPerColumn;
    if (columns > 0 && teachers > 0 && max > 0) {
      const leastPrep = teachers * columns - meetings;
      if (leastPrep > max * columns) {
        issues.push({
          key: "prep-range-impossible",
          kind: "Impossible PREP range",
          title: `The PREP column range cannot be met: at least ${leastPrep} free teacher-periods must fall into ${columns} columns, but the cap allows ${max * columns}`,
          detail: `${teachers} teachers × ${columns} periods is ${teachers * columns} slots, and ${meetings} are taken by classes, so at least ${leastPrep} are free. With at most ${max} free per column, the range can hold ${max * columns}. Raise "Most teachers on PREP in one column" to at least ${Math.ceil(leastPrep / columns)}, add classes, or turn the hard check off.`,
          courseIds: [],
        });
      }
    }
  }

  /*
   * Maximal cliques of mutually conflicting courses, judged on the rule the
   * search uses: under student-level conflicts every course in a clique needs a
   * distinct column that is allowed for it — counted in courses, not meetings,
   * because a two-section course can sit its sections opposite other courses.
   * Edges skip opposite terms, pairs the school allowed, and overrides the
   * search may not spend (only a pinned one).
   */
  const runningCourses = courses;
  const conflictEdge = (a: Course, b: Course) =>
    coursesConflict(a, b) &&
    !oppositeTerms(a.term, b.term) &&
    !searchMayShareColumn(a, b, data.placements);
  const present = new Map(runningCourses.map((course) => [course.id, course]));
  const active = activePeriods(data);
  const columnBit = new Map(active.map((period, index) => [period.id, 1 << index]));
  const model = buildStudentRuleModel(
    runningCourses.map((course) => course.id),
    (a, b) => {
      const first = present.get(a);
      const second = present.get(b);
      return Boolean(first && second && conflictEdge(first, second));
    },
  );
  const masks = runningCourses.map((course) => {
    let mask = 0;
    for (const periodId of course.pinnedPeriod ? [course.pinnedPeriod] : course.periods) {
      mask |= columnBit.get(periodId) ?? 0;
    }
    return mask;
  });
  for (const clique of model.cliques) {
    let union = 0;
    for (const node of clique) union |= masks[node];
    if (popcount(union) >= clique.length && cliqueMatchable(clique, masks)) continue;
    const members = clique.map((node) => present.get(model.courseIds[node])!);
    const ids = sortedIds(members.map((item) => item.id));
    const columns = bitsOfMask(union, active).length;
    issues.push({
      key: `clique:${ids.join("~")}`,
      kind: "Impossible conflict group",
      title: `${members.map((item) => item.code).join(", ")} cannot be separated into conflict-free columns`,
      detail: `${members.map((item) => item.name).join(", ")} all conflict with one another, so a student taking them needs a different column for each. They need ${members.length} columns, but only ${columns} period${columns === 1 ? " is" : "s are"} allowed across them, and no arrangement gives each course its own. Remove a conflict rule or widen the period rules.`,
      courseIds: ids,
    });
  }

  return dedupeIssues(issues);
}

function bitsOfMask(mask: number, active: { id: string }[]): string[] {
  const result: string[] = [];
  for (let index = 0; index < active.length; index += 1) {
    if (mask & (1 << index)) result.push(active[index].id);
  }
  return result;
}

/** Human readable summary of an issue list, used in the conflict sheet. */
export function groupIssues(issues: Issue[]): { kind: string; issues: Issue[] }[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const list = groups.get(issue.kind) ?? [];
    list.push(issue);
    groups.set(issue.kind, list);
  }
  return [...groups.entries()].map(([kind, list]) => ({ kind, issues: list }));
}

export function emptyCell(data: PlannerData, periodId: string, teacherId: string): boolean {
  return !data.placements.some(
    (placement) => placement.periodId === periodId && placement.teacherId === teacherId,
  );
}

export function occupancy(data: PlannerData): Map<string, Placement> {
  return new Map(
    data.placements.map((placement) => [
      cellKey(placement.periodId, placement.teacherId),
      placement,
    ]),
  );
}


export interface PrepRow {
  teacherId: string;
  teaching: number;
  preps: number;
  limit: number;
  prepPeriodIds: string[];
}

/** Teaching load and free columns for every teacher. */
export function prepRows(data: PlannerData, placements: Placement[] = data.placements): PrepRow[] {
  return data.teachers.map((teacher) => {
    const mine = placements.filter((placement) => placement.teacherId === teacher.id);
    const taken = new Set(mine.map((placement) => placement.periodId));
    return {
      teacherId: teacher.id,
      teaching: taken.size,
      preps: activePeriods(data).filter((period) => !taken.has(period.id)).length,
      limit: teachingLimit(data, teacher.id),
      prepPeriodIds: activePeriods(data)
        .filter((period) => !taken.has(period.id))
        .map((period) => period.id),
    };
  });
}

/** Teachers on PREP in each column. */
export function prepColumns(data: PlannerData, placements: Placement[] = data.placements): { periodId: string; onPrep: string[] }[] {
  return activePeriods(data).map((period) => ({
    periodId: period.id,
    onPrep: data.teachers
      .filter(
        (teacher) => !placements.some((placement) => placement.teacherId === teacher.id && placement.periodId === period.id),
      )
      .map((teacher) => teacher.id),
  }));
}

/**
 * Columns outside the configured PREP range.
 *
 * With the hard rule off the range is advisory: only the maximum is reported,
 * because a minimum is a scheduling constraint the generator must respect.
 * With it on, both bounds block.
 */
export function prepColumnIssues(
  data: PlannerData,
  placements: Placement[] = data.placements,
): Issue[] {
  const issues: Issue[] = [];
  const { min, max } = prepColumnBounds(data);
  const hard = data.settings.prepHardColumnCheck;
  const limit = Number.isFinite(max) ? String(max) : "any";

  for (const column of prepColumns(data, placements)) {
    const count = column.onPrep.length;
    const below = hard && count < min;
    const above = count > max;
    if (!below && !above) continue;

    const label = periodLabel(data, column.periodId);
    issues.push({
      key: `prep-column:${column.periodId}`,
      kind: hard ? "PREP column rule" : "PREP balance",
      title: below
        ? `${label} has ${count} teacher${count === 1 ? "" : "s"} on PREP, below the minimum of ${min}`
        : `${count} teachers are on PREP in ${label}`,
      detail: below
        ? `The PREP range is ${min}–${limit} teachers per column. Move a class out of ${label}, or lower the minimum in Planner settings.`
        : `The PREP range is ${min}–${limit} teachers per column. Move a class into this period or spread the preps out.`,
      courseIds: [],
      periodId: column.periodId,
    });
  }
  return issues;
}

/** Advisory when the hard rule is off; the same checks are blocking when it is on. */
export function prepAdvice(data: PlannerData, placements: Placement[] = data.placements): Issue[] {
  return prepColumnIssues(data, placements);
}

/** Teachers who still need a free column, honouring locked PREP periods. */
export function prepShortfall(data: PlannerData, placements: Placement[] = data.placements): string[] {
  return prepRows(data, placements)
    .filter((row) => row.preps < Math.max(1, data.settings.minPrepPerTeacher))
    .map((row) => row.teacherId);
}

export function teachingPeriodsFor(data: PlannerData, teacherId: string): string[] {
  return teachingPeriods(data, teacherId);
}
