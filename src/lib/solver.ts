import type { Course, Placement, PlannerData } from "./types";
import { activePeriods, cellKey, prepColumnBounds, teachingLimit, teachingPeriods } from "./types";
import {
  courseIndex,
  coverageCount,
  dedupeIssues,
  periodLabel,
  sortedIds,
  structuralIssues,
  teacherLoads,
  type Issue,
} from "./rules";

export interface UnplacedReport {
  courseId: string;
  section: number;
  reasons: string[];
  blockerCourseIds: string[];
}

export interface SolveResult {
  placements: Placement[];
  unplaced: UnplacedReport[];
  structural: Issue[];
  coverage: number;
  coverageTotal: number;
  totalSections: number;
  complete: boolean;
  /** False when the hard PREP column rule could not be satisfied. */
  prepRuleMet: boolean;
  prepColumnsOff: string[];
  attempts: number;
  seed: number;
  elapsedMs: number;
}

interface Candidate {
  teacherId: string;
  periodId: string;
}

interface SectionRef {
  course: Course;
  section: number;
  candidates: Candidate[];
}

interface AttemptResult {
  placements: Placement[];
  selected: (Candidate | null)[];
  placed: number;
  complete: boolean;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Columns whose PREP count falls outside the configured range. */
export function prepSpread(data: PlannerData, placements: Placement[]): number {
  const { min, max } = prepColumnBounds(data);
  const floor = data.settings.prepHardColumnCheck ? min : 0;
  return activePeriods(data).filter((period) => {
    const onPrep = data.teachers.filter(
      (teacher) => !placements.some((placement) => placement.teacherId === teacher.id && placement.periodId === period.id),
    ).length;
    return onPrep < floor || onPrep > max;
  }).length;
}

export function conflictGraph(data: PlannerData): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  for (const course of data.courses) graph.set(course.id, new Set());
  const valid = new Set(data.courses.map((course) => course.id));
  for (const course of data.courses) {
    for (const other of course.conflicts) {
      if (!valid.has(other) || other === course.id) continue;
      graph.get(course.id)?.add(other);
      graph.get(other)?.add(course.id);
    }
  }
  return graph;
}

function buildSections(data: PlannerData, graph: Map<string, Set<string>>): SectionRef[] {
  const sections: SectionRef[] = [];
  for (const course of data.courses) {
    const count = Math.max(0, Math.floor(course.sections));
    const candidates: Candidate[] = [];
    const allowedPeriods = course.pinnedPeriod ? [course.pinnedPeriod] : course.periods;
    for (const periodId of allowedPeriods) {
      for (const teacherId of course.staff) {
        const teacher = data.teachers.find((item) => item.id === teacherId);
        if (!teacher) continue;
        if (teacher.unavailable.includes(periodId)) continue;
        if (!teachingPeriods(data, teacherId).includes(periodId)) continue;
        candidates.push({ teacherId, periodId });
      }
    }
    for (let section = 1; section <= count; section += 1) {
      sections.push({ course, section, candidates });
    }
  }
  // Courses with more conflicts first, tight domains first; randomness is added per attempt.
  return sections.sort((a, b) => {
    const conflictDelta =
      (graph.get(b.course.id)?.size ?? 0) - (graph.get(a.course.id)?.size ?? 0);
    if (conflictDelta !== 0) return conflictDelta;
    return a.candidates.length - b.candidates.length;
  });
}

function runAttempt(
  data: PlannerData,
  sections: SectionRef[],
  graph: Map<string, Set<string>>,
  rng: () => number,
  deadline: number,
): AttemptResult {
  const total = sections.length;
  const maxLoad = new Map(data.teachers.map((teacher) => [teacher.id, teachingLimit(data, teacher.id)]));
  const courseById = courseIndex(data);

  const selected = new Array<Candidate | null>(total).fill(null);
  const usedCells = new Set<string>();
  const coursePeriods = new Map<string, Set<string>>();
  const teacherLoad = new Map<string, number>();
  const periodCourses = new Map<string, Set<string>>(data.settings.periods.map((p) => [p.id, new Set<string>()]));
  let nodes = 0;
  let deepest = 0;
  let bestPartial: (Candidate | null)[] = [...selected];

  const domain = (index: number): Candidate[] => {
    const ref = sections[index];
    const takenPeriods = coursePeriods.get(ref.course.id);
    const result: Candidate[] = [];
    for (const candidate of ref.candidates) {
      if (usedCells.has(cellKey(candidate.periodId, candidate.teacherId))) continue;
      if ((teacherLoad.get(candidate.teacherId) ?? 0) >= (maxLoad.get(candidate.teacherId) ?? 0)) continue;
      if (takenPeriods?.has(candidate.periodId)) continue;
      const conflicts = graph.get(ref.course.id);
      const inPeriod = periodCourses.get(candidate.periodId);
      let blocked = false;
      if (conflicts && inPeriod) {
        for (const otherId of inPeriod) {
          if (conflicts.has(otherId)) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) continue;
      result.push(candidate);
    }
    return result;
  };

  const valueScore = (ref: SectionRef, candidate: Candidate): number => {
    const inPeriod = periodCourses.get(candidate.periodId) ?? new Set<string>();
    let newGrades = 0;
    for (const grade of ref.course.grades) {
      const covered = [...inPeriod].some((id) => courseById.get(id)?.grades.includes(grade));
      if (!covered) newGrades += 1;
    }
    const load = teacherLoad.get(candidate.teacherId) ?? 0;
    return newGrades * 8 - load * 1.4 - inPeriod.size * 0.6 + rng() * 2.4;
  };

  const place = (index: number, candidate: Candidate) => {
    const ref = sections[index];
    selected[index] = candidate;
    usedCells.add(cellKey(candidate.periodId, candidate.teacherId));
    if (!coursePeriods.has(ref.course.id)) coursePeriods.set(ref.course.id, new Set());
    coursePeriods.get(ref.course.id)!.add(candidate.periodId);
    teacherLoad.set(candidate.teacherId, (teacherLoad.get(candidate.teacherId) ?? 0) + 1);
    periodCourses.get(candidate.periodId)!.add(ref.course.id);
  };

  const unplace = (index: number, candidate: Candidate) => {
    const ref = sections[index];
    selected[index] = null;
    usedCells.delete(cellKey(candidate.periodId, candidate.teacherId));
    coursePeriods.get(ref.course.id)?.delete(candidate.periodId);
    teacherLoad.set(candidate.teacherId, Math.max(0, (teacherLoad.get(candidate.teacherId) ?? 1) - 1));
    periodCourses.get(candidate.periodId)?.delete(ref.course.id);
  };

  const dfs = (remaining: number[], depth: number): boolean => {
    nodes += 1;
    if (nodes > 60000 || Date.now() > deadline) return false;
    if (depth > deepest) {
      deepest = depth;
      bestPartial = [...selected];
    }
    if (remaining.length === 0) return true;

    let pickIndex = -1;
    let pickDomain: Candidate[] | null = null;
    for (const index of remaining) {
      const options = domain(index);
      if (options.length === 0) return false;
      if (
        !pickDomain ||
        options.length < pickDomain.length ||
        (options.length === pickDomain.length && rng() < 0.2)
      ) {
        pickIndex = index;
        pickDomain = options;
        if (options.length === 1) break;
      }
    }
    if (!pickDomain || pickIndex < 0) return false;

    const rest = remaining.filter((index) => index !== pickIndex);
    const ref = sections[pickIndex];
    const ordered = pickDomain
      .map((candidate) => ({ candidate, score: valueScore(ref, candidate) }))
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.candidate);

    for (const candidate of ordered) {
      place(pickIndex, candidate);
      if (dfs(rest, depth + 1)) return true;
      unplace(pickIndex, candidate);
    }
    return false;
  };

  const order = sections.map((_, index) => index);
  const solved = dfs(order, 0);
  const resultSelected = solved ? selected : bestPartial;
  const placements: Placement[] = [];
  resultSelected.forEach((candidate, index) => {
    if (!candidate) return;
    const ref = sections[index];
    placements.push({
      id: `gen-${ref.course.id}-${ref.section}`,
      courseId: ref.course.id,
      teacherId: candidate.teacherId,
      periodId: candidate.periodId,
      section: ref.section,
    });
  });
  return {
    placements,
    selected: resultSelected,
    placed: placements.length,
    complete: solved && placements.length === total,
  };
}

function partialSchedule(
  data: PlannerData,
  sections: SectionRef[],
  graph: Map<string, Set<string>>,
  rng: () => number,
): (Candidate | null)[] {
  const selected = new Array<Candidate | null>(sections.length).fill(null);
  const usedCells = new Set<string>();
  const coursePeriods = new Map<string, Set<string>>();
  const teacherLoad = new Map<string, number>();
  const periodCourses = new Map<string, Set<string>>(data.settings.periods.map((p) => [p.id, new Set<string>()]));
  const maxLoad = new Map(data.teachers.map((teacher) => [teacher.id, teachingLimit(data, teacher.id)]));

  sections.forEach((ref, index) => {
    const options = ref.candidates.filter((candidate) => {
      if (usedCells.has(cellKey(candidate.periodId, candidate.teacherId))) return false;
      if ((teacherLoad.get(candidate.teacherId) ?? 0) >= (maxLoad.get(candidate.teacherId) ?? 0)) return false;
      if (coursePeriods.get(ref.course.id)?.has(candidate.periodId)) return false;
      const inPeriod = periodCourses.get(candidate.periodId);
      const conflicts = graph.get(ref.course.id);
      if (!inPeriod || !conflicts) return true;
      for (const id of inPeriod) if (conflicts.has(id)) return false;
      return true;
    });
    if (options.length === 0) return;
    options.sort((a, b) => {
      const loadA = teacherLoad.get(a.teacherId) ?? 0;
      const loadB = teacherLoad.get(b.teacherId) ?? 0;
      return loadA - loadB + (rng() - 0.5);
    });
    const pick = options[0];
    selected[index] = pick;
    usedCells.add(cellKey(pick.periodId, pick.teacherId));
    if (!coursePeriods.has(ref.course.id)) coursePeriods.set(ref.course.id, new Set());
    coursePeriods.get(ref.course.id)!.add(pick.periodId);
    teacherLoad.set(pick.teacherId, (teacherLoad.get(pick.teacherId) ?? 0) + 1);
    periodCourses.get(pick.periodId)!.add(ref.course.id);
  });
  return selected;
}

function explainUnplaced(
  data: PlannerData,
  sections: SectionRef[],
  selected: (Candidate | null)[],
  index: number,
): UnplacedReport {
  const ref = sections[index];
  const course = ref.course;
  const graph = conflictGraph(data);
  const courseById = courseIndex(data);
  const placementByCell = new Map<string, Placement>();
  selected.forEach((candidate, sectionIndex) => {
    if (!candidate) return;
    const sectionRef = sections[sectionIndex];
    placementByCell.set(cellKey(candidate.periodId, candidate.teacherId), {
      id: `partial-${sectionIndex}`,
      courseId: sectionRef.course.id,
      teacherId: candidate.teacherId,
      periodId: candidate.periodId,
      section: sectionRef.section,
    });
  });
  const byPeriod = new Map<string, Placement[]>();
  for (const placement of placementByCell.values()) {
    const list = byPeriod.get(placement.periodId) ?? [];
    list.push(placement);
    byPeriod.set(placement.periodId, list);
  }
  const loads = teacherLoads({ ...data, placements: [...placementByCell.values()] });
  const teachers = new Map(data.teachers.map((teacher) => [teacher.id, teacher]));
  const reasons: string[] = [];
  const blockers = new Set<string>();
  const conflictSet = graph.get(course.id) ?? new Set<string>();

  for (const periodId of course.pinnedPeriod ? [course.pinnedPeriod] : course.periods) {
    const inPeriod = byPeriod.get(periodId) ?? [];
    const conflicting = inPeriod.filter((placement) => conflictSet.has(placement.courseId));
    if (conflicting.length) {
      for (const placement of conflicting) {
        blockers.add(placement.courseId);
        reasons.push(
          `${periodLabel(data, periodId)} already holds ${courseLabel(courseById.get(placement.courseId))}, which is a defined conflict.`,
        );
      }
      continue;
    }
    const eligible = course.staff
      .map((id) => teachers.get(id))
      .filter((teacher): teacher is NonNullable<typeof teacher> => Boolean(teacher))
      .filter((teacher) => !teacher.unavailable.includes(periodId));
    if (eligible.length === 0) {
      reasons.push(
        `${periodLabel(data, periodId)} has no eligible teacher: every listed teacher is unavailable then.`,
      );
      continue;
    }
    const busy = eligible.filter((teacher) =>
      inPeriod.some((placement) => placement.teacherId === teacher.id),
    );
    if (busy.length === eligible.length) {
      for (const teacher of busy) {
        const placement = inPeriod.find((item) => item.teacherId === teacher.id);
        if (placement) blockers.add(placement.courseId);
      }
      const names = inPeriod
        .filter((placement) => busy.some((teacher) => teacher.id === placement.teacherId))
        .map((placement) => courseLabel(courseById.get(placement.courseId)))
        .join(", ");
      reasons.push(
        `${periodLabel(data, periodId)} has every eligible teacher booked (${names}).`,
      );
      continue;
    }
    const atLimit = eligible.filter(
      (teacher) => (loads.get(teacher.id) ?? 0) >= teacher.maxLoad,
    );
    if (atLimit.length === eligible.length) {
      reasons.push(
        `Every eligible teacher is at their period limit: ${atLimit.map((teacher) => teacher.name).join(", ")}.`,
      );
    }
  }

  if (course.pinnedPeriod && reasons.length > 0) {
    reasons.unshift(
      `${course.name} is fixed to ${periodLabel(data, course.pinnedPeriod)}, so it cannot move to another column.`,
    );
  }

  if (reasons.length === 0) {
    reasons.push(
      "No conflict-free slot was available within the current teacher loads and period rules. Move a nearby class or widen this course's rules.",
    );
  }

  return {
    courseId: course.id,
    section: ref.section,
    reasons: [...new Set(reasons)].slice(0, 4),
    blockerCourseIds: [...blockers],
  };
}

function courseLabel(course: Course | undefined): string {
  return course ? `${course.code} ${course.name}` : "another course";
}

export function generateSchedule(data: PlannerData, seed = 1): SolveResult {
  const started = Date.now();
  const graph = conflictGraph(data);
  const sections = buildSections(data, graph);
  const deadline = started + 1400;
  const attempts = 24;
  type Scored = { attempt: AttemptResult; coverage: number; loadRange: number; prepSpread: number };
  let best: Scored | null = null;
  let hardBest: Scored | null = null;
  let used = 0;
  const targetCoverage = activePeriods(data).length * data.settings.grades.length;
  const hard = data.settings.prepHardColumnCheck;

  const better = (current: Scored, incumbent: Scored | null): boolean => {
    if (!incumbent) return true;
    if (current.attempt.placed !== incumbent.attempt.placed) {
      return current.attempt.placed > incumbent.attempt.placed;
    }
    if (current.coverage !== incumbent.coverage) return current.coverage > incumbent.coverage;
    if (current.prepSpread !== incumbent.prepSpread) return current.prepSpread < incumbent.prepSpread;
    return current.loadRange < incumbent.loadRange;
  };

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (Date.now() > deadline && best) break;
    used += 1;
    const rng = mulberry32(seed * 7919 + attempt * 104729 + 17);
    const result = runAttempt(data, sections, graph, rng, deadline);
    const coverage = coverageCount(data, result.placements);
    const loads = [...teacherLoads(data, result.placements).values()].filter((value) => value > 0);
    const loadRange = loads.length ? Math.max(...loads) - Math.min(...loads) : 0;
    const current: Scored = {
      attempt: result,
      coverage,
      loadRange,
      prepSpread: prepSpread(data, result.placements),
    };
    if (better(current, best)) best = current;
    if (current.prepSpread === 0 && better(current, hardBest)) hardBest = current;
    const winner = hard ? hardBest : best;
    if (
      winner &&
      winner.attempt.complete &&
      winner.coverage === targetCoverage &&
      (!hard || winner.prepSpread === 0)
    ) {
      break;
    }
  }

  if (hard) best = hardBest ?? best;

  const chosen: AttemptResult = best?.attempt ?? {
    placements: [],
    selected: new Array(sections.length).fill(null),
    placed: 0,
    complete: false,
  };
  const partial =
    chosen.placed > 0 ? chosen.selected : partialSchedule(data, sections, graph, mulberry32(seed + 99));
  const doneKeys = new Set(
    chosen.placements.map((placement) => `${placement.courseId}#${placement.section}`),
  );
  const unplaced: UnplacedReport[] = [];
  sections.forEach((ref, index) => {
    if (doneKeys.has(`${ref.course.id}#${ref.section}`)) return;
    const report = explainUnplaced(data, sections, partial, index);
    if (!unplaced.some((item) => item.courseId === report.courseId && item.section === report.section)) {
      unplaced.push(report);
    }
  });

  const coverage = coverageCount(data, chosen.placements);
  const chosenSpread = prepSpread(data, chosen.placements);
  return {
    prepRuleMet: !data.settings.prepHardColumnCheck || chosenSpread === 0,
    prepColumnsOff: data.settings.prepHardColumnCheck
      ? activePeriods(data)
          .filter((period) => {
            const onPrep = data.teachers.filter(
              (teacher) =>
                !chosen.placements.some(
                  (placement) => placement.teacherId === teacher.id && placement.periodId === period.id,
                ),
            ).length;
            const { min, max } = prepColumnBounds(data);
            return onPrep < min || onPrep > max;
          })
          .map((period) => period.id)
      : [],
    placements: chosen.placements,
    unplaced,
    structural: structuralIssues(data),
    coverage,
    coverageTotal: activePeriods(data).length * data.settings.grades.length,
    totalSections: sections.length,
    complete: unplaced.length === 0 && chosen.placements.length === sections.length,
    attempts: used,
    seed,
    elapsedMs: Date.now() - started,
  };
}

/** Turn issues from structural checks into short popup lines. */
export function blockerLines(issues: Issue[]): string[] {
  return dedupeIssues(issues).map((issue) => {
    const names = sortedIds(issue.courseIds);
    void names;
    return issue.detail;
  });
}
