import type { Course, Placement, PlannerData, Teacher } from "./types";
import { activePeriods, cellKey, prepColumnBounds, teachingLimit, teachingPeriods } from "./types";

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

export function totalSections(data: PlannerData): number {
  return data.courses.reduce((sum, course) => sum + Math.max(0, course.sections), 0);
}

export function sortedIds(ids: string[]): string[] {
  return [...ids].sort();
}

function pairKey(prefix: string, a: string, b: string, periodId: string): string {
  return `${prefix}:${periodId}:${sortedIds([a, b]).join("~")}`;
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
  if (!course || !teacher || !period) return [];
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

  const sameCell = others.find(
    (placement) => placement.periodId === period.id && placement.teacherId === teacher.id,
  );
  if (sameCell) {
    const blocker = courses.get(sameCell.courseId);
    issues.push({
      key: `teacher-busy:${period.id}:${teacher.id}`,
      kind: "Teacher double-booked",
      title: `${teacher.name} already teaches ${blocker?.name ?? "another course"} in ${period.label}`,
      detail: `${course.name} cannot share a teacher with ${courseLabel(blocker)} in the same period. ${courseLabel(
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

  for (const other of others) {
    if (other.periodId !== period.id) continue;
    if (other.courseId === course.id) continue;
    if (!conflictsWith(course, other.courseId) && !conflictsWith(courses.get(other.courseId) ?? course, course.id)) {
      continue;
    }
    const blocker = courses.get(other.courseId);
    issues.push({
      key: pairKey("column", course.id, other.courseId, period.id),
      kind: "Column conflict",
      title: `${course.name} conflicts with ${blocker?.name ?? "another course"} in ${period.label}`,
      detail: `${course.name} and ${courseLabel(
        blocker,
      )} are defined as conflicting, so they cannot run in the same column. ${blocker?.name ?? "The other course"} is currently placed in ${period.label} with ${teacherName(
        teachers.get(other.teacherId),
      )}. Move one of them to another period, or edit the conflict rule.`,
      courseIds: [course.id, other.courseId],
      placementIds: [other.id],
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

  const load = others.filter((placement) => placement.teacherId === teacher.id).length;
  const limit = teachingLimit(data, teacher.id);
  if (load >= limit) {
    issues.push({
      key: `load:${teacher.id}`,
      kind: "PREP protection",
      title: `${teacher.name} would lose their PREP period`,
      detail: `${teacher.name} already teaches ${load} of ${activePeriods(data).length} periods. Every teacher keeps at least ${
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
  for (const placement of placements) {
    loads.set(placement.teacherId, (loads.get(placement.teacherId) ?? 0) + 1);
  }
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
    if (course.grades.length === 0) {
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

  // Greedy maximal cliques of mutually conflicting courses.
  const seenGroups = new Set<string>();
  for (const course of courses) {
    const clique: Course[] = [course];
    const candidates = courses
      .filter((other) => other.id !== course.id && conflictsWith(course, other.id))
      .sort(
        (a, b) =>
          b.conflicts.filter((id) => courses.some((item) => item.id === id)).length -
          a.conflicts.filter((id) => courses.some((item) => item.id === id)).length,
      );
    for (const candidate of candidates) {
      if (clique.every((member) => conflictsWith(member, candidate.id))) {
        clique.push(candidate);
      }
    }
    if (clique.length < 2) continue;
    const ids = sortedIds(clique.map((item) => item.id));
    const groupKey = ids.join("~");
    if (seenGroups.has(groupKey)) continue;
    seenGroups.add(groupKey);

    const pairIssues: string[] = [];
    const needed = clique.reduce((sum, member) => sum + Math.max(1, member.sections), 0);
    if (needed > activePeriods(data).length) {
      pairIssues.push(
        `These courses meet ${needed} times in total, but the day only has ${activePeriods(data).length} periods. Reduce the section count or remove a conflict rule.`,
      );
    }
    const periodIds = new Set<string>();
    for (const member of clique) for (const id of member.periods) periodIds.add(id);
    if (periodIds.size > 0 && needed > periodIds.size) {
      pairIssues.push(
        `The group needs ${needed} separate columns, but only ${periodIds.size} period${periodIds.size === 1 ? " is" : "s are"} allowed across these courses (${[...periodIds]
          .map((id) => data.settings.periods.find((period) => period.id === id)?.label ?? id)
          .join(", ")}). Widen the period rules so the group can spread across more columns.`,
      );
    } else if (periodIds.size > 0 && !hasDistinctPeriods(clique, [...periodIds])) {
      pairIssues.push(
        `Their allowed periods cannot give every meeting its own column. Widen the period rules so the group can spread out.`,
      );
    }
    if (pairIssues.length === 0) continue;
    issues.push({
      key: `clique:${groupKey}`,
      kind: "Impossible conflict group",
      title: `${clique.map((item) => item.code).join(", ")} cannot be separated into conflict-free columns`,
      detail: `${clique.map((item) => item.name).join(", ")} all conflict with one another. ${pairIssues.join(
        " ",
      )}`,
      courseIds: ids,
    });
  }

  return dedupeIssues(issues);
}

function hasDistinctPeriods(courses: Course[], periodIds: string[]): boolean {
  const meetings = courses.flatMap((course) =>
    Array.from({ length: Math.max(1, course.sections) }, () => course),
  );
  const match = new Map<string, number>();
  const tryAssign = (meetingIndex: number, visited: Set<string>): boolean => {
    e: for (const periodId of meetings[meetingIndex].periods) {
      if (!periodIds.includes(periodId) || visited.has(periodId)) continue;
      visited.add(periodId);
      const holder = match.get(periodId);
      if (holder === undefined) {
        match.set(periodId, meetingIndex);
        return true;
      }
      if (tryAssign(holder, visited)) {
        match.set(periodId, meetingIndex);
        return true;
      }
    }
    return false;
  };
  for (let index = 0; index < meetings.length; index += 1) {
    if (!tryAssign(index, new Set())) return false;
  }
  return true;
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
      teaching: mine.length,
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
