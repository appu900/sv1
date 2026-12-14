import { SaversDiscoveryTime } from '../../../database/schemas/savers-preferences.schema';

/** SPEC §9: discovery pushes only inside these local windows (the shop's timezone), [start, end). */
export const SLOTS: ReadonlyArray<{ slot: SaversDiscoveryTime; start: number; end: number }> = [
  { slot: 'LUNCH', start: 11 * 60, end: 13 * 60 + 30 },
  { slot: 'DINNER', start: 16 * 60 + 30, end: 19 * 60 },
];

export const DEFAULT_TZ = 'Australia/Melbourne';

interface LocalParts {
  year: number;
  month: number;
  day: number;
  minutes: number;
}

function validTz(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

export function localParts(at: Date, tz: string | null | undefined): LocalParts {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: validTz(tz),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, x.value]));
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** `yyyy-mm-dd` of `at` in the timezone: the daily-cap day. */
export function localDay(at: Date, tz: string | null | undefined): string {
  const p = localParts(at, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** The slot `at` falls in, in the timezone, or null. */
export function slotAt(at: Date, tz: string | null | undefined): SaversDiscoveryTime | null {
  const m = localParts(at, tz).minutes;
  return SLOTS.find((s) => m >= s.start && m < s.end)?.slot ?? null;
}

/** The UTC instant of a wall-clock time on the same local day as `ref` (DST-safe: re-checks the offset). */
export function localTimeOnDay(ref: Date, tz: string | null | undefined, minutes: number): Date {
  const p = localParts(ref, tz);
  const wall = Date.UTC(p.year, p.month - 1, p.day, Math.floor(minutes / 60), minutes % 60);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const lp = localParts(new Date(guess), tz);
    const seen = Date.UTC(lp.year, lp.month - 1, lp.day, Math.floor(lp.minutes / 60), lp.minutes % 60);
    const diff = wall - seen;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/**
 * Slot starts after `now` on the shop's current and next local day that are still before `until` (collection end),
 * so a listing published after dinner for tomorrow is announced at tomorrow's lunch or dinner.
 */
export function laterSlotStarts(
  now: Date,
  tz: string | null | undefined,
  until: Date,
): Array<{ slot: SaversDiscoveryTime; at: Date }> {
  const out: Array<{ slot: SaversDiscoveryTime; at: Date }> = [];
  const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
  for (const ref of [now, tomorrow]) {
    for (const s of SLOTS) {
      const at = localTimeOnDay(ref, tz, s.start);
      if (at.getTime() > now.getTime() && at.getTime() < until.getTime()) out.push({ slot: s.slot, at });
    }
  }
  return out;
}
