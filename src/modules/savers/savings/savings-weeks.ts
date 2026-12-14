import { localDay, localParts } from '../nearby/time-slots';

export const SAVINGS_TZ = 'Australia/Melbourne';
export const WEEKS = 12;
const DAY_MS = 24 * 3600 * 1000;

/** Monday (`yyyy-mm-dd`, Melbourne) of the week `at` falls in. */
export function weekStart(at: Date): string {
  const p = localParts(at, SAVINGS_TZ);
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(); // 0 Sunday
  const back = (dow + 6) % 7;
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day) - back * DAY_MS);
  return monday.toISOString().slice(0, 10);
}

/** The last `WEEKS` week starts, oldest first, ending with the current week. */
export function lastWeekStarts(now: Date): string[] {
  const current = weekStart(now);
  const out: string[] = [];
  for (let i = WEEKS - 1; i >= 0; i--) {
    out.push(new Date(Date.parse(`${current}T00:00:00Z`) - i * 7 * DAY_MS).toISOString().slice(0, 10));
  }
  return out;
}

/** Earliest instant that can fall in the first of those weeks (a day of margin for the timezone). */
export function weeksFrom(now: Date): Date {
  return new Date(Date.parse(`${lastWeekStarts(now)[0]}T00:00:00Z`) - DAY_MS);
}

export { localDay };
