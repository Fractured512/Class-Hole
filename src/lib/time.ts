/** Helpers for period times. Times are stored as "HH:MM" (24-hour). */

export const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** Minutes since midnight, or null when the value is not a valid time. */
export function toMinutes(value: string): number | null {
  const match = TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Canonical storage form: "07:45". Returns null for invalid input. */
export function normalizeTime(value: string): string | null {
  const minutes = toMinutes(value);
  if (minutes === null) return null;
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Display form used on the grid: "7:45", so the header stays compact. */
export function formatTime(value: string): string {
  const minutes = toMinutes(value);
  if (minutes === null) return value;
  const hours = Math.floor(minutes / 60);
  const mins = String(minutes % 60).padStart(2, "0");
  return `${hours === 0 ? 12 : hours > 12 ? hours - 12 : hours}:${mins}`;
}

/** "7:45 – 8:30" with the stored values made readable. */
export function timeRange(start: string, end: string): string {
  return `${formatTime(start)}–${formatTime(end)}`;
}

/** Whole minutes between two valid times, or null. */
export function durationMinutes(start: string, end: string): number | null {
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (from === null || to === null) return null;
  return to - from;
}

export interface TimeProblem {
  periodId: string;
  message: string;
}

/**
 * Problems the settings editor should refuse to save: a missing or backwards
 * time, or two enabled columns running at the same time.
 */
export function periodTimeProblems(periods: { id: string; label: string; start: string; end: string; enabled: boolean }[]): TimeProblem[] {
  const problems: TimeProblem[] = [];
  const usable: { id: string; label: string; start: number; end: number; rawStart: string; rawEnd: string }[] = [];

  for (const period of periods) {
    if (!period.enabled) continue;
    const start = toMinutes(period.start);
    const end = toMinutes(period.end);
    if (start === null || end === null) {
      problems.push({ periodId: period.id, message: `${period.label} needs a start and end time, for example 7:45 and 8:30.` });
      continue;
    }
    if (end === start) {
      problems.push({ periodId: period.id, message: `${period.label} starts and ends at the same time.` });
      continue;
    }
    if (end < start) {
      problems.push({ periodId: period.id, message: `${period.label} ends before it starts.` });
      continue;
    }
    usable.push({ id: period.id, label: period.label, start, end, rawStart: period.start, rawEnd: period.end });
  }

  for (let i = 0; i < usable.length; i += 1) {
    for (let j = i + 1; j < usable.length; j += 1) {
      const a = usable[i];
      const b = usable[j];
      if (a.start < b.end && b.start < a.end) {
        problems.push({
          periodId: b.id,
          message: `${a.label} (${timeRange(a.rawStart, a.rawEnd)}) overlaps ${b.label} (${timeRange(b.rawStart, b.rawEnd)}).`,
        });
      }
    }
  }

  return problems;
}

/** Times that look out of order across the day, reported as advice rather than an error. */
export function periodOrderWarning(periods: { id: string; label: string; start: string; enabled: boolean }[]): string | null {
  let previous: { label: string; start: number } | null = null;
  for (const period of periods) {
    if (!period.enabled) continue;
    const start = toMinutes(period.start);
    if (start === null) continue;
    if (previous && start < previous.start) {
      return `${period.label} starts before ${previous.label}. Columns stay in this order unless you renumber the labels.`;
    }
    previous = { label: period.label, start };
  }
  return null;
}
