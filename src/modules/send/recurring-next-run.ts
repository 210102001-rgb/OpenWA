import { RecurringPeriod } from './entities/recurring-schedule.entity';

/**
 * Next-occurrence computation for Fonnte-style recurring schedules, timezone-correct via the
 * Intl APIs (no date library dependency). All period matching happens on LOCAL calendar dates
 * in the schedule's timezone; each candidate local date + timeOfDay is converted back to a UTC
 * instant with a two-pass offset refinement so DST transitions land correctly.
 */

export interface RecurringScheduleSpec {
  period: RecurringPeriod;
  daysOfWeek?: number[] | null;
  dayOfMonth?: number | null;
  timeOfDay: string; // 'HH:mm'
  timezone: string;
  fromDate?: string | Date | null;
  toDate?: string | Date | null;
  createdAt?: Date | null;
}

interface LocalDate {
  year: number;
  month: number; // 1–12
  day: number; // 1–31
}

const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Iteration ceiling: covers an annually schedule plus a fromDate up to ~2 years out. */
const MAX_CANDIDATE_DAYS = 800;

export function assertValidTimeZone(timezone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new Error(`Invalid timezone '${timezone}'`);
  }
}

function parseTimeOfDay(timeOfDay: string): { hour: number; minute: number } {
  const match = TIME_OF_DAY_PATTERN.exec(timeOfDay ?? '');
  if (!match) {
    throw new Error(`Invalid timeOfDay '${timeOfDay}': expected HH:mm (00:00-23:59)`);
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/** Normalize a stored date bound to 'YYYY-MM-DD' (Date inputs read in UTC, as stored). */
function toDateString(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    if (!DATE_PATTERN.test(value)) {
      throw new Error(`Invalid date '${value}': expected YYYY-MM-DD`);
    }
    return value;
  }
  return value.toISOString().slice(0, 10);
}

function formatDate({ year, month, day }: LocalDate): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

function parseDateString(value: string): LocalDate {
  const [year, month, day] = value.split('-').map(Number);
  return { year, month, day };
}

function addDays(date: LocalDate, offset: number): LocalDate {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + offset));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, day: utc.getUTCDate() };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function weekdayOf(date: LocalDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

/** Local calendar parts of an instant in `timeZone`. */
function localParts(instant: Date, timeZone: string): LocalDate & { hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string): number => Number(parts.find(p => p.type === type)?.value ?? '0');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/** Convert a local wall-clock date+time in `timeZone` to the corresponding UTC instant. */
function zonedTimeToUtc(date: LocalDate, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(date.year, date.month - 1, date.day, hour, minute, 0);
  const offsetAt = (instantMs: number): number => {
    const parts = localParts(new Date(instantMs), timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - instantMs;
  };
  let result = guess - offsetAt(guess);
  // Refine once: near a DST transition the offset at the guess can differ from the offset at
  // the result; the second pass pins the instant to the intended wall-clock time.
  const refinedOffset = offsetAt(result);
  if (guess - refinedOffset !== result) {
    result = guess - refinedOffset;
  }
  return new Date(result);
}

function matchesPeriod(spec: RecurringScheduleSpec, candidate: LocalDate, annuallyAnchor: LocalDate): boolean {
  switch (spec.period) {
    case 'daily':
      return true;
    case 'weekly':
      return (spec.daysOfWeek ?? []).includes(weekdayOf(candidate));
    case 'monthly': {
      const dayOfMonth = spec.dayOfMonth ?? 1;
      return candidate.day === Math.min(dayOfMonth, daysInMonth(candidate.year, candidate.month));
    }
    case 'annually':
      return (
        candidate.month === annuallyAnchor.month &&
        candidate.day === Math.min(annuallyAnchor.day, daysInMonth(candidate.year, candidate.month))
      );
  }
}

/**
 * The next occurrence strictly after `after`, or null when the schedule has none (past
 * `toDate`, or no matching day within the search horizon). Occurrences before `fromDate`
 * (local date) are skipped; an occurrence exactly at `after` does not count.
 */
export function computeNextRun(spec: RecurringScheduleSpec, after: Date): Date | null {
  assertValidTimeZone(spec.timezone);
  const { hour, minute } = parseTimeOfDay(spec.timeOfDay);
  const from = toDateString(spec.fromDate);
  const to = toDateString(spec.toDate);

  // Annually anchor: fromDate's month/day, else the creation local date, else `after`'s.
  const anchorSource = from ? parseDateString(from) : localParts(spec.createdAt ?? after, spec.timezone);

  const start = localParts(after, spec.timezone);
  for (let offset = 0; offset <= MAX_CANDIDATE_DAYS; offset++) {
    const candidate = addDays(start, offset);
    const candidateStr = formatDate(candidate);
    if (from && candidateStr < from) continue;
    if (to && candidateStr > to) return null; // candidate dates only increase from here
    if (!matchesPeriod(spec, candidate, anchorSource)) continue;
    const instant = zonedTimeToUtc(candidate, hour, minute, spec.timezone);
    if (instant.getTime() > after.getTime()) {
      return instant;
    }
  }
  return null;
}
