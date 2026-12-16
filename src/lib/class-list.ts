import type { Course, PlannerData, Teacher } from "./types";

/**
 * The school's class list, grouped the way the school wrote it: by teacher.
 *
 * This is deliberately *not* a timetable. It answers "who teaches what, and how
 * many meetings is that?" and says nothing about periods. A course with four
 * meetings appears once under its teacher with four meetings beside it, because
 * every meeting still has to be placed in the week.
 *
 * Grouping comes from the placements, not from `course.staff`: a course can
 * list several eligible teachers, but a class list needs one teacher per class.
 * A co-listed course shows the other eligible staff so the assignment remains
 * visible instead of looking like the only choice.
 */
export interface ClassListEntry {
  course: Course;
  /** Meetings the course runs, from the catalog. */
  sections: number;
  /** Meetings actually assigned to this teacher on the grid or class list. */
  placed: number;
  /** Other teachers who could also take this course. */
  sharedStaff: Teacher[];
}

export interface TeacherClassList {
  teacher: Teacher;
  entries: ClassListEntry[];
  /** Meetings assigned to this teacher, not counting the same class twice. */
  meetings: number;
  /** Grades represented in this teacher's classes. */
  grades: number[];
}

export interface ClassListModel {
  teachers: TeacherClassList[];
  /** Running courses with no teacher in the class list at all. */
  unassigned: ClassListEntry[];
  runningCourses: number;
  totalMeetings: number;
  unassignedMeetings: number;
  /** True when every class still carries the shipped layout's ids. */
  shipped: boolean;
}

function sortedGrades(grades: Iterable<number>): number[] {
  return [...new Set(grades)].filter((grade) => Number.isFinite(grade)).sort((a, b) => a - b);
}

/** "Grade 9", "Grades 7–8", "Grades 9–12", or "No grades". */
export function gradeRangeLabel(grades: number[]): string {
  const sorted = sortedGrades(grades);
  if (sorted.length === 0) return "No grades";
  if (sorted.length === 1) return `Grade ${sorted[0]}`;

  const ranges: string[] = [];
  let start = sorted[0];
  let previous = sorted[0];
  for (const grade of sorted.slice(1)) {
    if (grade === previous + 1) {
      previous = grade;
      continue;
    }
    ranges.push(start === previous ? `${start}` : `${start}–${previous}`);
    start = grade;
    previous = grade;
  }
  ranges.push(start === previous ? `${start}` : `${start}–${previous}`);
  return `Grade${sorted.length === 1 ? "" : "s"} ${ranges.join(", ")}`;
}

export function buildClassList(data: PlannerData): ClassListModel {
  const courses = new Map(data.courses.map((course) => [course.id, course]));
  const teacherById = new Map(data.teachers.map((teacher) => [teacher.id, teacher]));
  const running = data.courses.filter((course) => Math.max(0, Math.floor(course.sections)) > 0);

  /** Course -> teacher -> assigned meetings. */
  const assigned = new Map<string, Map<string, number>>();
  for (const placement of data.placements) {
    const course = courses.get(placement.courseId);
    if (!course || Math.max(0, Math.floor(course.sections)) === 0) continue;
    const byTeacher = assigned.get(course.id) ?? new Map<string, number>();
    byTeacher.set(placement.teacherId, (byTeacher.get(placement.teacherId) ?? 0) + 1);
    assigned.set(course.id, byTeacher);
  }

  const entryFor = (course: Course, teacherId: string, placed: number): ClassListEntry => ({
    course,
    sections: Math.max(0, Math.floor(course.sections)),
    placed,
    sharedStaff: course.staff
      .filter((id) => id !== teacherId)
      .map((id) => teacherById.get(id))
      .filter((teacher): teacher is Teacher => Boolean(teacher)),
  });

  const teachers = data.teachers.map((teacher) => {
    const entries: ClassListEntry[] = [];
    for (const course of running) {
      const placed = assigned.get(course.id)?.get(teacher.id) ?? 0;
      // A class list follows the actual assignment. Eligibility alone belongs in
      // the course editor, not under a teacher who is not teaching it.
      if (placed === 0) continue;
      entries.push(entryFor(course, teacher.id, placed));
    }
    entries.sort((a, b) => a.course.code.localeCompare(b.course.code));
    return {
      teacher,
      entries,
      meetings: entries.reduce((sum, entry) => sum + entry.placed, 0),
      grades: sortedGrades(entries.flatMap((entry) => entry.course.grades)),
    };
  });

  const unassigned = running
    .filter((course) => !assigned.has(course.id))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((course) => entryFor(course, "", 0));

  const totalMeetings = running.reduce(
    (sum, course) => sum + Math.max(0, Math.floor(course.sections)),
    0,
  );

  return {
    teachers,
    unassigned,
    runningCourses: running.length,
    totalMeetings,
    unassignedMeetings: unassigned.reduce((sum, entry) => sum + entry.sections, 0),
    shipped:
      data.placements.length > 0 &&
      data.placements.every((placement) => placement.id.startsWith("pl-default-")),
  };
}
