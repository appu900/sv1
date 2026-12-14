import { laterSlotStarts, localDay, localTimeOnDay, slotAt } from './time-slots';

const MEL = 'Australia/Melbourne'; // UTC+11 in December (AEDT)
const PER = 'Australia/Perth'; // UTC+8, no DST

describe('discovery time slots (shop timezone)', () => {
  it('lunch 11:00–13:30 and dinner 16:30–19:00, end exclusive', () => {
    expect(slotAt(new Date('2026-12-01T23:59:00Z'), MEL)).toBeNull(); // 10:59
    expect(slotAt(new Date('2026-12-02T00:00:00Z'), MEL)).toBe('LUNCH'); // 11:00
    expect(slotAt(new Date('2026-12-02T02:29:00Z'), MEL)).toBe('LUNCH'); // 13:29
    expect(slotAt(new Date('2026-12-02T02:30:00Z'), MEL)).toBeNull(); // 13:30
    expect(slotAt(new Date('2026-12-02T05:30:00Z'), MEL)).toBe('DINNER'); // 16:30
    expect(slotAt(new Date('2026-12-02T07:59:00Z'), MEL)).toBe('DINNER'); // 18:59
    expect(slotAt(new Date('2026-12-02T08:00:00Z'), MEL)).toBeNull(); // 19:00
  });

  it('uses the shop’s timezone, not the server’s', () => {
    const at = new Date('2026-12-02T03:30:00Z'); // Melbourne 14:30, Perth 11:30
    expect(slotAt(at, MEL)).toBeNull();
    expect(slotAt(at, PER)).toBe('LUNCH');
    expect(slotAt(at, 'Not/AZone')).toBeNull(); // falls back to Melbourne
  });

  it('local day for the daily cap', () => {
    expect(localDay(new Date('2026-12-01T14:00:00Z'), MEL)).toBe('2026-12-02'); // 01:00 next day
    expect(localDay(new Date('2026-12-01T14:00:00Z'), PER)).toBe('2026-12-01'); // 22:00
  });

  it('wall time on the same local day, across a DST change', () => {
    expect(localTimeOnDay(new Date('2026-12-01T21:00:00Z'), MEL, 11 * 60).toISOString()).toBe(
      '2026-12-02T00:00:00.000Z',
    );
    // 5 Apr 2026: Melbourne leaves daylight time at 03:00 (UTC+11 → UTC+10)
    expect(localTimeOnDay(new Date('2026-04-04T20:00:00Z'), MEL, 16 * 60 + 30).toISOString()).toBe(
      '2026-04-05T06:30:00.000Z',
    );
  });

  it('later slot starts today and tomorrow, only while collection is still open', () => {
    const morning = new Date('2026-12-01T22:00:00Z'); // Melbourne 09:00 on 2 Dec
    expect(laterSlotStarts(morning, MEL, new Date('2026-12-02T09:00:00Z'))).toEqual([
      { slot: 'LUNCH', at: new Date('2026-12-02T00:00:00Z') },
      { slot: 'DINNER', at: new Date('2026-12-02T05:30:00Z') },
    ]);
    expect(laterSlotStarts(morning, MEL, new Date('2026-12-02T03:00:00Z'))).toEqual([
      { slot: 'LUNCH', at: new Date('2026-12-02T00:00:00Z') },
    ]);
    const midLunch = new Date('2026-12-02T01:00:00Z'); // 12:00
    expect(laterSlotStarts(midLunch, MEL, new Date('2026-12-03T00:00:00Z')).map((s) => s.slot)).toEqual(['DINNER']);
    expect(laterSlotStarts(new Date('2026-12-02T09:00:00Z'), MEL, new Date('2026-12-03T00:00:00Z'))).toEqual([]);
    // 20:00, collecting tomorrow until 18:00: tomorrow's lunch and dinner
    expect(laterSlotStarts(new Date('2026-12-02T09:00:00Z'), MEL, new Date('2026-12-03T07:00:00Z'))).toEqual([
      { slot: 'LUNCH', at: new Date('2026-12-03T00:00:00Z') },
      { slot: 'DINNER', at: new Date('2026-12-03T05:30:00Z') },
    ]);
  });
});
