/**
 * The student-level conflict rule — the school's "second section" rule.
 *
 * A course conflict means "these two may not share a column", but the school
 * stated the purpose behind that rule:
 *
 *   "A conflict between two courses stops them sharing a column only if that
 *    would leave a student no way to take both."
 *
 * and then chose the **student-level** reading over the weaker pairwise one,
 * with Example B: Geometry and Geometry Support each run two sections; Biology
 * and English 10 run one. Put GEOM §1, GEOSUP §1 and BIO in P1 and GEOM §2,
 * GEOSUP §2 and ENG10 in P2. Every conflicting pair is split across the two
 * columns (pairwise passes), yet a student taking all four has only two
 * columns for four classes (student-level fails).
 *
 * Stated exactly, the rule is:
 *
 *   For every set of courses that all conflict with one another (a clique of
 *   the conflict graph), a student must be able to give each course in the set
 *   a different column, choosing each course's column from the columns where
 *   that course has a section.
 *
 * By Hall's marriage theorem that holds exactly when every subset of the set
 * has at least as many distinct columns between its courses as it has courses.
 * Because a subset of a clique is a clique, it is enough to test the maximal
 * cliques: for each one, match its courses to distinct columns with a small
 * augmenting-path matching.
 *
 * Two things a course conflict does *not* create an edge for here:
 *
 *   - opposite terms (a fall and a spring course never meet at the same time);
 *   - a pair the school has allowed to share a column (`pairAllowed`), or one
 *     the search may only pair once both sides are locked (`conflictGraph`
 *     already drops those).
 *
 * While a grid or a search is incomplete, a course's column set is not known
 * yet: a section that is not placed could still land in any column the course
 * allows. Callers therefore pass, per course, a mask of the columns the course
 * can be given: the columns it already occupies, plus — when it still has
 * sections to place — every column it is allowed to use. In a complete grid no
 * section is missing, so the mask is exactly the columns the course meets in,
 * and the test is the rule itself. On a partial grid the test is deliberately
 * optimistic: it prunes or reports only what no completion could repair.
 *
 * Columns are held in a bit mask, one bit per period (the day has at most ten).
 */

/** Columns fit in a 31-bit mask; the planner defines periods p0..p9 at most. */
export const MAX_RULE_COLUMNS = 30;

export interface StudentRuleModel {
  /** Node index → course id. Only courses with meetings are in the model. */
  courseIds: string[];
  /** Course id → node index. */
  index: Map<string, number>;
  /** Node index → the nodes it conflicts with (active edges only). */
  neighbours: Set<number>[];
  /** Maximal conflict cliques of size ≥ 2, largest first. */
  cliques: number[][];
  /** Node index → indexes into `cliques` of the cliques containing it. */
  cliquesOf: number[][];
}

/** Number of bits set in a non-negative column mask. */
export function popcount(mask: number): number {
  let m = mask - ((mask >> 1) & 0x55555555);
  m = (m & 0x33333333) + ((m >> 2) & 0x33333333);
  return (((m + (m >> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Position of the single bit `bit` (a positive power of two below 2^31). */
export function bitIndex(bit: number): number {
  return 31 - Math.clz32(bit);
}

/** Index of a one-hot BigInt bit. */
function bigBitIndex(bit: bigint): number {
  return bit.toString(2).length - 1;
}

/**
 * Every maximal clique of the active conflict graph, found with Bron–Kerbosch
 * and pivoting. The graphs here are one school's course list (tens of nodes),
 * where listing the maximal cliques is the simplest exact way to know every
 * set of courses that must each have their own column.
 */
export function buildStudentRuleModel(
  courseIds: string[],
  adjacent: (a: string, b: string) => boolean,
): StudentRuleModel {
  const n = courseIds.length;
  const index = new Map(courseIds.map((id, position) => [id, position]));
  const adjacency: bigint[] = new Array(n).fill(0n);
  const neighbours: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (!adjacent(courseIds[i], courseIds[j])) continue;
      adjacency[i] |= 1n << BigInt(j);
      adjacency[j] |= 1n << BigInt(i);
      neighbours[i].add(j);
      neighbours[j].add(i);
    }
  }

  const cliques: number[][] = [];
  const expand = (current: number[], P: bigint, X: bigint): void => {
    if (P === 0n && X === 0n) {
      if (current.length >= 2) cliques.push([...current]);
      return;
    }
    let pool = P | X;
    let pivot = -1;
    let best = -1;
    while (pool) {
      const bit = pool & -pool;
      pool ^= bit;
      const node = bigBitIndex(bit);
      let count = 0;
      let options = P & adjacency[node];
      while (options) {
        options &= options - 1n;
        count += 1;
      }
      if (count > best) {
        best = count;
        pivot = node;
      }
    }
    let candidates = pivot < 0 ? P : P & ~adjacency[pivot];
    while (candidates) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      const node = bigBitIndex(bit);
      expand([...current, node], P & adjacency[node], X & adjacency[node]);
      P &= ~bit;
      X |= bit;
    }
  };
  expand([], (1n << BigInt(n)) - 1n, 0n);

  cliques.sort((a, b) => b.length - a.length || a[0] - b[0]);
  const cliquesOf: number[][] = Array.from({ length: n }, () => []);
  cliques.forEach((clique, cliqueIndex) => {
    for (const node of clique) cliquesOf[node].push(cliqueIndex);
  });
  return { courseIds, index, neighbours, cliques, cliquesOf };
}

/** Scratch table for the matching below; this function never recurses into itself. */
const COLUMN_MATCH = new Int32Array(MAX_RULE_COLUMNS + 1);

/**
 * True when the courses of one clique can be given distinct columns, each from
 * its own mask. Kuhn's augmenting-path matching; cliques are small and the day
 * has at most ten columns, so it is a handful of operations.
 */
export function cliqueMatchable(clique: ArrayLike<number>, masks: ArrayLike<number>): boolean {
  const size = clique.length;
  if (size === 0) return true;
  let union = 0;
  for (let i = 0; i < size; i += 1) {
    const mask = masks[clique[i]];
    if (mask === 0) return false;
    union |= mask;
  }
  if (popcount(union) < size) return false;
  COLUMN_MATCH.fill(-1, 0, MAX_RULE_COLUMNS + 1);
  let seen = 0;
  const assign = (position: number): boolean => {
    let options = masks[clique[position]] & ~seen;
    while (options) {
      const bit = options & -options;
      options ^= bit;
      seen |= bit;
      const column = bitIndex(bit);
      if (COLUMN_MATCH[column] < 0 || assign(COLUMN_MATCH[column])) {
        COLUMN_MATCH[column] = position;
        return true;
      }
    }
    return false;
  };
  for (let position = 0; position < size; position += 1) {
    seen = 0;
    if (!assign(position)) return false;
  }
  return true;
}

/**
 * Null when the clique can be separated; otherwise the smallest set of its
 * courses that cannot be. That set is what a message should name: it is the
 * actual obstacle, not every course that happens to be on the same group.
 */
export function minimalFailingClique(clique: number[], masks: ArrayLike<number>): number[] | null {
  if (cliqueMatchable(clique, masks)) return null;
  let current = [...clique];
  for (const node of clique) {
    if (current.length <= 1) break;
    const without = current.filter((item) => item !== node);
    if (!cliqueMatchable(without, masks)) current = without;
  }
  return current;
}

/** Reusable stamps so an incremental check does not allocate per call. */
export interface CliqueStamp {
  marks: Int32Array;
  tick: number;
}

export function createCliqueStamp(model: StudentRuleModel): CliqueStamp {
  return { marks: new Int32Array(model.cliques.length), tick: 0 };
}

/**
 * Do all cliques (or only those touched by the nodes in `only`) still have a
 * matching under these masks?
 */
export function studentRuleHolds(
  model: StudentRuleModel,
  masks: ArrayLike<number>,
  only?: ArrayLike<number>,
  stamp?: CliqueStamp,
): boolean {
  if (!only) {
    for (const clique of model.cliques) {
      if (!cliqueMatchable(clique, masks)) return false;
    }
    return true;
  }
  const marks = stamp?.marks ?? new Int32Array(model.cliques.length);
  let tick = 1;
  if (stamp) {
    stamp.tick = (stamp.tick + 1) | 0;
    if (stamp.tick <= 0) {
      stamp.marks.fill(0);
      stamp.tick = 1;
    }
    tick = stamp.tick;
  }
  for (let i = 0; i < only.length; i += 1) {
    for (const cliqueIndex of model.cliquesOf[only[i]]) {
      if (marks[cliqueIndex] === tick) continue;
      marks[cliqueIndex] = tick;
      if (!cliqueMatchable(model.cliques[cliqueIndex], masks)) return false;
    }
  }
  return true;
}

/**
 * The smallest set of mutually conflicting courses that these masks leave no
 * room for, or null when the rule holds. `only` restricts the search to
 * cliques touched by those nodes.
 */
export function firstStudentRuleFailure(
  model: StudentRuleModel,
  masks: ArrayLike<number>,
  only?: ArrayLike<number>,
): number[] | null {
  if (!only) {
    for (const clique of model.cliques) {
      const failing = minimalFailingClique(clique, masks);
      if (failing) return failing;
    }
    return null;
  }
  const visited = new Set<number>();
  for (let i = 0; i < only.length; i += 1) {
    for (const cliqueIndex of model.cliquesOf[only[i]]) {
      if (visited.has(cliqueIndex)) continue;
      visited.add(cliqueIndex);
      const failing = minimalFailingClique(model.cliques[cliqueIndex], masks);
      if (failing) return failing;
    }
  }
  return null;
}

/** Union of the masks of a set of nodes. */
export function unionMask(nodes: ArrayLike<number>, masks: ArrayLike<number>): number {
  let union = 0;
  for (let i = 0; i < nodes.length; i += 1) union |= masks[nodes[i]];
  return union;
}

/** Bit positions present in a mask, lowest first. */
export function bitsOf(mask: number): number[] {
  const result: number[] = [];
  let rest = mask;
  while (rest) {
    const bit = rest & -rest;
    rest ^= bit;
    result.push(bitIndex(bit));
  }
  return result;
}
