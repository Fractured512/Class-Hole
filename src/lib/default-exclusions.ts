/**
 * The school's course conflict groups, and the exceptions granted so far.
 *
 * ## What a group means
 *
 * Each group is read as the sentence the school wrote over the top of it:
 * **"the following courses may not share a column."** Every pair of courses on a
 * group's list conflicts, in both directions — except for the three groups the
 * school narrowed to their first course (see `rule` below).
 *
 * A group lists courses, not meetings. A course running two sections does not
 * count twice as a conflicting course: under the school's "second section"
 * rule its two sections may sit opposite other courses.
 *
 * The numbering ("Group 1", "Group 2", …) is the order the school wrote them in.
 * It carries no other meaning.
 *
 * ## Support courses
 *
 * The school defined the "Support" suffix: it is an *additional* course that
 * gives extra instruction in the subject named before it, taken by students who
 * also take that subject. So a support course conflicts with the subject(s) it
 * accompanies — see `SUPPORT_COURSES`.
 *
 * ## Exceptions
 *
 * A group is a starting rule, not the last word. The school corrects it as they
 * iterate — a pair that turns out to be fine together, or a pair that is not.
 * Those corrections live in `ALLOWED_PAIRS`, each with the reason it was given,
 * and are subtracted from the group's pairs by `derivedConflictPairs()`. Every
 * exception is visible in the conflict-check screen and in this file, so a
 * correction is never buried inside a shortened course list.
 *
 * The one exception with no alternative reading: the two Spanish levels and
 * Span. Nat. Spk. are courses a student picks *one* of, so they may share a
 * column — the school said so when the first draft was reviewed.
 */

export interface ConflictGroup {
  /** "Group 3" — writing order only. */
  label: string;
  /**
   * Catalog codes. A course code repeated on one list is one course.
   * With `rule: "all"` (the default) every pair conflicts unless listed in
   * `ALLOWED_PAIRS`. With `rule: "first"` only the first course conflicts with
   * the courses after it; those courses may share columns with each other.
   */
  codes: string[];
  /**
   * "all" (default): the courses may not share columns with one another.
   * "first": only the first course (the ELD, Leadership or other hub course)
   * may not share a column with the courses that follow; the courses that
   * follow may share columns with each other.
   */
  rule?: "all" | "first";
}

/**
 * The groups verbatim, with code spellings normalised to the catalog.
 *
 * The source listed "Span. Nat. Spk." twice in group 5 (one course) and wrote
 * "Govt.Econ." where the catalog has `GOVTECON`; `unknownGroupCodes()` reports
 * any code that does not resolve, so a typo is visible rather than dropped.
 */
export const CONFLICT_GROUPS: ConflictGroup[] = [
  {
    label: "Group 1",
    codes: ["ENG9", "SPAN1", "ETHNIC", "HEALTH", "AGSCI1", "EARTH", "ALG1", "PREALG"],
  },
  {
    label: "Group 2",
    codes: ["HENG910", "SPAN1", "ETHNIC", "HEALTH", "AGSCI1", "EARTH", "ALG1"],
  },
  {
    label: "Group 3",
    codes: ["ENG10", "WHIST", "GEOM", "DRIVER", "SPAN2", "SPANNAT", "BIO", "AGBIO", "GEOSUP"],
  },
  {
    label: "Group 4",
    codes: ["HENG910", "WHIST", "GEOM", "DRIVER", "SPAN2", "SPANNAT", "AGBIO"],
  },
  {
    label: "Group 5",
    codes: ["ENG11", "USHIST", "CHEM", "ALG2", "SPANNAT", "AGCHEM"],
  },
  {
    label: "Group 6",
    codes: ["ENGL85", "ENGL1000", "SEM", "PHYS", "ADVAG", "STATS", "CHEM", "AGCHEM", "SPANNAT"],
  },
  {
    label: "Group 7",
    codes: ["SEM", "PHYS", "ADVAG", "STATS", "ENG12", "GOVTECON", "GVFIN", "HSLEAD"],
  },
  {
    label: "Group 8",
    // The school: "treat these groups as having the first course (leadership,
    // eld) not share columns with the courses that follow." The first course is
    // the hub; the courses after it may share columns with each other.
    rule: "first",
    codes: [
      "HSELDL",
      "ENG9",
      "ENG10",
      "ENG11",
      "ENG12",
      "ALG1",
      "PREALG",
      "GEOM",
      "ALG2",
      "WHIST",
      "USHIST",
      "GOVTECON",
      "GVFIN",
    ],
  },
  {
    label: "Group 9",
    codes: ["HENG910", "WHIST", "GEOM", "DRIVER", "SPAN2", "SPANNAT", "BIO"],
  },
  {
    label: "Group 10",
    // First course only: HS Leadership against each course that follows.
    rule: "first",
    codes: [
      "HSLEAD",
      "ENGL85",
      "ENGL1000",
      "HENG910",
      "HENG1112",
      "GEOM",
      "ALG1",
      "ALG2",
      "USHIST",
      "WHIST",
      "GOVTECON",
      "GVFIN",
      "SPAN1",
      "SPAN2",
      "SPANNAT",
    ],
  },
  {
    label: "Group 11",
    // First course only: HS ELD H against each course that follows.
    rule: "first",
    codes: [
      "HSELDH",
      "ENG9",
      "ENG10",
      "ENG11",
      "ENG12",
      "ALG1",
      "PREALG",
      "GEOM",
      "ALG2",
      "WHIST",
      "USHIST",
      "GOVTECON",
      "GVFIN",
    ],
  },
];

export interface AllowedPair {
  pair: [string, string];
  /** Why the school allowed this pair to share a column. */
  note: string;
}

/**
 * Pairs that may share a column even though they sit on a group together.
 *
 * These are corrections and clarifications from the school, kept as data with
 * their reason. Removing an entry here puts the conflict back on.
 */
export const ALLOWED_PAIRS: AllowedPair[] = [
  {
    pair: ["ETHNIC", "HEALTH"],
    note: "The school corrected this pair: they do not conflict.",
  },
  {
    pair: ["ALG1", "PREALG"],
    note: "The school allowed Algebra 1 and Pre-Algebra in the same column (Group 1 change).",
  },
  {
    pair: ["SPAN1", "SPAN2"],
    note: "A student takes one Spanish course.",
  },
  {
    pair: ["SPAN1", "SPANNAT"],
    note: "A student takes one Spanish course.",
  },
  {
    pair: ["SPAN2", "SPANNAT"],
    note: "A student takes one Spanish course.",
  },
  {
    pair: ["AGSCI1", "EARTH"],
    note: "A student takes Ag. Sci. 1 or Earth Science.",
  },
  {
    pair: ["AGBIO", "BIO"],
    note: "A student picks Biology or Ag. Biology (Group 3 change).",
  },
  {
    pair: ["AGCHEM", "CHEM"],
    note: "A student takes Chemistry or Ag. Chemistry.",
  },
  {
    pair: ["ADVAG", "PHYS"],
    note: "A student takes Physics or Adv. Sust. Ag.",
  },
  {
    pair: ["ENG10", "HENG910"],
    note: "A student takes English 10 or Honors English 9/10.",
  },
  {
    pair: ["ENG11", "HENG1112"],
    note: "A student takes English 11 or Honors English 11/12.",
  },
  {
    pair: ["ENG12", "HENG1112"],
    note: "A student takes English 12 or Honors English 11/12.",
  },
  {
    pair: ["ALG2", "STATS"],
    note: "A student takes Statistics or Algebra 2.",
  },
  {
    pair: ["GOVTECON", "GVFIN"],
    note: "A student takes Govt./Econ. or Govt./Finance.",
  },
];

export interface StatedConflict {
  pair: [string, string];
  /** The school's words. */
  note: string;
}

/**
 * Conflicts the school stated outright that do not fall out of any group.
 *
 * Groups cover most of the list. A few pairs belong to no group together but
 * the school said they conflict, so they are recorded here explicitly rather
 * than by bending a group. Both directions are applied, like every other pair.
 *
 * Empty at the moment: the one pair that lived here, English 9 + Honors
 * English 9/10, was withdrawn by the school — "I can see those being placed in
 * the same column depending on staffing." They share no group, so removing the
 * entry removes the conflict. (Earth Science still conflicts with both through
 * Groups 1 and 2.)
 */
export const STATED_CONFLICTS: StatedConflict[] = [];

/** Normalise a code for comparison: trimmed and upper-cased. */
function normalise(code: string): string {
  return code.trim().toUpperCase();
}

function pairKey(a: string, b: string): string {
  const [first, second] = a < b ? [a, b] : [b, a];
  return `${first}|${second}`;
}

const ALLOWED_KEYS = new Set(ALLOWED_PAIRS.map((entry) => pairKey(normalise(entry.pair[0]), normalise(entry.pair[1]))));

/** True when the school has allowed this pair to share a column. */
export function pairIsAllowed(a: string, b: string): boolean {
  return ALLOWED_KEYS.has(pairKey(normalise(a), normalise(b)));
}

/**
 * Every conflicting pair one group states, regardless of exceptions.
 *
 * An "all" group yields every pair of its courses. A "first" group yields one
 * pair per course that follows: the first course against that course.
 */
export function pairsInGroup(group: ConflictGroup): [string, string][] {
  const codes = [...new Set(group.codes.map(normalise))];
  const pairs = new Map<string, [string, string]>();
  if (group.rule === "first") {
    const [lead, ...rest] = codes;
    for (const other of rest) {
      if (other === lead) continue;
      const pair: [string, string] = lead < other ? [lead, other] : [other, lead];
      pairs.set(pairKey(lead, other), pair);
    }
  } else {
    const sorted = [...codes].sort();
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        pairs.set(pairKey(sorted[i], sorted[j]), [sorted[i], sorted[j]]);
      }
    }
  }
  return [...pairs.values()].sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));
}

/** A support course and the subject course(s) it accompanies. */
export interface SupportCourse {
  /** The course whose name carries the "Support" suffix. */
  code: string;
  /** The subject course(s) a student takes alongside it. */
  subjects: string[];
  /** Why these two conflict. */
  note: string;
}

/**
 * Support courses, and the subjects they are additional to.
 *
 * The school defined the suffix: "A 'support' suffix means that it is an
 * additional course meant to provide additional instruction for the given
 * subject prior to the suffix." A student takes both, so the two may not share
 * a column any more than any other pair a student must both attend.
 *
 * `GEOSUP` is already on Group 3 with `GEOM`; listing it here keeps the reason
 * in one place and `derivedConflictPairs()` deduplicates.
 *
 * `HSMATH` ("HS Math Support") is an elective. The school first named Algebra 1,
 * Algebra 2, Geometry and Statistics, then trimmed it: the lower courses have
 * dedicated support (Algebra Support, Geometry Support), so HS Math Support
 * conflicts only with Algebra 2 and Statistics — the two courses that do not.
 */
export const SUPPORT_COURSES: SupportCourse[] = [
  {
    code: "GEOSUP",
    subjects: ["GEOM"],
    note: "Geometry Support is taken only by students who also take Geometry, for extra Geometry instruction.",
  },
  {
    code: "ALGSUP",
    subjects: ["ALG1", "PREALG"],
    note: "Algebra Support is taken alongside Algebra 1 or Pre-Algebra, for extra instruction.",
  },
  {
    code: "MSUP7",
    subjects: ["MATH7"],
    note: "Math Support 7 is taken alongside Math 7, for extra instruction.",
  },
  {
    code: "MSUP8",
    subjects: ["MATH8"],
    note: "Math Support 8 is taken alongside Math 8, for extra instruction.",
  },
  {
    code: "HSMATH",
    subjects: ["ALG2", "STATS"],
    note: "HS Math Support is an elective. Algebra 1 and Geometry have their own support courses (Algebra Support, Geometry Support), so the school removed those conflicts and kept HS Math Support against Algebra 2 and Statistics only.",
  },
];

/** The pairs implied by the support courses, regardless of exceptions. */
export function supportPairs(links: SupportCourse[] = SUPPORT_COURSES): [string, string][] {
  const pairs = new Map<string, [string, string]>();
  for (const link of links) {
    const support = normalise(link.code);
    for (const subject of link.subjects) {
      const other = normalise(subject);
      if (support === other) continue;
      const pair: [string, string] = support < other ? [support, other] : [other, support];
      pairs.set(pairKey(support, other), pair);
    }
  }
  return [...pairs.values()].sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));
}

/**
 * Conflicts implied by the groups and the support courses, minus the allowed
 * pairs.
 *
 * Sorted and deduplicated so two runs always produce the same list.
 */
export function derivedConflictPairs(
  groups: ConflictGroup[] = CONFLICT_GROUPS,
  links: SupportCourse[] = SUPPORT_COURSES,
  stated: StatedConflict[] = STATED_CONFLICTS,
): [string, string][] {
  const pairs = new Map<string, [string, string]>();
  const add = (a: string, b: string) => {
    const key = pairKey(a, b);
    if (ALLOWED_KEYS.has(key)) return;
    const pair: [string, string] = a < b ? [a, b] : [b, a];
    pairs.set(key, pair);
  };
  for (const group of groups) {
    for (const [a, b] of pairsInGroup(group)) add(a, b);
  }
  for (const [a, b] of supportPairs(links)) add(a, b);
  for (const entry of stated) add(normalise(entry.pair[0]), normalise(entry.pair[1]));
  return [...pairs.values()].sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));
}

/**
 * The conflict list as the school has stated it: every pair from every group,
 * with the allowed pairs removed. This is the list the app applies.
 */
export const CONFIRMED_CONFLICT_PAIRS: [string, string][] = derivedConflictPairs();

/** Backwards-compatible name for the shipped pair list. */
export const DEFAULT_EXCLUSION_PAIRS = CONFIRMED_CONFLICT_PAIRS;

/** Group codes the catalog does not have, so a typo is visible rather than silent. */
export function unknownGroupCodes(knownCodes: Iterable<string>): string[] {
  const known = new Set([...knownCodes].map(normalise));
  const missing = new Set<string>();
  for (const group of CONFLICT_GROUPS) {
    for (const code of group.codes) {
      const clean = normalise(code);
      if (!known.has(clean)) missing.add(clean);
    }
  }
  return [...missing].sort();
}

/** Groups a course appears in, for provenance in the catalog editor. */
export function groupsForCourse(code: string): ConflictGroup[] {
  const wanted = normalise(code);
  return CONFLICT_GROUPS.filter((group) => group.codes.some((item) => normalise(item) === wanted));
}

/**
 * Courses on the same group as `code`, minus this course and the allowed pairs.
 *
 * This is the shortlist a person works from in the course editor, and it is the
 * exact list the group implies.
 */
export function conflictCandidates(code: string): string[] {
  const wanted = normalise(code);
  const found = new Set<string>();
  for (const group of CONFLICT_GROUPS) {
    for (const [a, b] of pairsInGroup(group)) {
      if (a !== wanted && b !== wanted) continue;
      const other = a === wanted ? b : a;
      if (pairIsAllowed(wanted, other)) continue;
      found.add(other);
    }
  }
  for (const link of SUPPORT_COURSES) {
    if (normalise(link.code) === wanted) {
      for (const subject of link.subjects) {
        if (!pairIsAllowed(wanted, subject)) found.add(normalise(subject));
      }
    } else if (link.subjects.some((subject) => normalise(subject) === wanted)) {
      if (!pairIsAllowed(wanted, link.code)) found.add(normalise(link.code));
    }
  }
  for (const entry of STATED_CONFLICTS) {
    const [a, b] = [normalise(entry.pair[0]), normalise(entry.pair[1])];
    if (a !== wanted && b !== wanted) continue;
    const other = a === wanted ? b : a;
    if (!pairIsAllowed(wanted, other)) found.add(other);
  }
  return [...found].sort();
}

/** A set of courses that all conflict with each other, and its column weight. */
export interface ConflictClique {
  codes: string[];
  /** Columns the clique requires: sum of the meetings of its members. */
  columns: number;
}

/**
 * The heaviest clique in a conflict graph where each course weighs its meetings.
 *
 * A conflict-free column holds at most one member of a clique, and a course with
 * two sections needs two columns of its own, so the clique's total meetings is a
 * hard lower bound on columns. On a group with no exceptions it is the whole
 * group, which is the demand the group states.
 *
 * Bron–Kerbosch with pivoting; graphs here are small (tens of nodes) so the exact
 * answer is cheap and there is no reason to approximate.
 */
export function heaviestClique(
  weights: Map<string, number>,
  edges: [string, string][],
): ConflictClique {
  const adjacency = new Map<string, Set<string>>();
  for (const code of weights.keys()) adjacency.set(code, new Set());
  for (const [a, b] of edges) {
    if (a === b || !adjacency.has(a) || !adjacency.has(b)) continue;
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  }
  const weightOf = (codes: string[]) => codes.reduce((sum, code) => sum + (weights.get(code) ?? 0), 0);

  let best: string[] = [];
  let bestWeight = 0;
  const expand = (current: string[], candidates: Set<string>, excluded: Set<string>, currentWeight: number) => {
    if (candidates.size === 0 && excluded.size === 0) {
      if (currentWeight > bestWeight) {
        bestWeight = currentWeight;
        best = [...current];
      }
      return;
    }
    let pivot = "";
    let most = -1;
    for (const node of [...candidates, ...excluded]) {
      let count = 0;
      for (const other of candidates) if (adjacency.get(node)?.has(other)) count += 1;
      if (count > most) {
        most = count;
        pivot = node;
      }
    }
    const options = [...candidates].filter((node) => !adjacency.get(pivot)?.has(node));
    for (const node of options) {
      const neighbours = adjacency.get(node) ?? new Set<string>();
      expand(
        [...current, node],
        new Set([...candidates].filter((other) => neighbours.has(other))),
        new Set([...excluded].filter((other) => neighbours.has(other))),
        currentWeight + (weights.get(node) ?? 0),
      );
      candidates.delete(node);
      excluded.add(node);
    }
  };
  expand([], new Set(weights.keys()), new Set(), 0);
  return { codes: best.sort(), columns: weightOf(best) };
}

export interface GroupDemand {
  label: string;
  /** The group's rule: all pairs, or only the first course against the rest. */
  rule: "all" | "first";
  /** Courses on the group that run at least one meeting. */
  running: string[];
  /** Weekly meetings of the running courses (a two-section course meets twice). */
  meetings: number;
  /**
   * The largest set of mutually conflicting courses on the group. Under the
   * school's second-section rule each course needs at least one column of its
   * own (a second section sits opposite another course), and a student taking
   * the set needs that many columns — so this is the number of columns the
   * group demands, counted in courses, not meetings.
   */
  columns: number;
  /** The members of that set, for the explanation. */
  blockedBy: string[];
  available: number;
  exceeds: boolean;
}

/** How many columns each group needs on its own, against the week's periods. */
export function groupDemand(
  courses: { code: string; sections: number }[],
  available: number,
  groups: ConflictGroup[] = CONFLICT_GROUPS,
): GroupDemand[] {
  const meetings = new Map(
    courses
      .filter((course) => Math.max(0, Math.floor(course.sections)) > 0)
      .map((course) => [normalise(course.code), Math.max(1, Math.floor(course.sections))]),
  );
  return groups.map((group) => {
    const codes = [...new Set(group.codes.map(normalise))];
    const live = codes.filter((code) => meetings.has(code));
    // One unit per course: the group is a list of courses, not of meetings.
    const weights = new Map(live.map((code) => [code, 1]));
    const edges = pairsInGroup(group).filter(([a, b]) => !ALLOWED_KEYS.has(pairKey(a, b)));
    const clique = heaviestClique(weights, edges);
    return {
      label: group.label,
      rule: group.rule ?? "all",
      running: live,
      meetings: live.reduce((sum, code) => sum + (meetings.get(code) ?? 1), 0),
      columns: clique.columns,
      blockedBy: clique.codes,
      available,
      exceeds: clique.columns > available,
    };
  });
}

/**
 * The heaviest conflict clique across the whole list at once, for a whole-week
 * feasibility statement before any scheduling is attempted. Counted in courses:
 * a two-section course is one conflicting course, not two.
 */
export function wholeListDemand(
  courses: { code: string; sections: number }[],
  pairs: [string, string][] = CONFIRMED_CONFLICT_PAIRS,
): ConflictClique {
  const weights = new Map(
    courses
      .filter((course) => Math.max(0, Math.floor(course.sections)) > 0)
      .map((course) => [normalise(course.code), 1]),
  );
  return heaviestClique(weights, pairs);
}
