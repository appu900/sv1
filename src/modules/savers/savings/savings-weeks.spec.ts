import { lastWeekStarts, weekStart } from './savings-weeks';

describe('My Savings weeks (Monday, Australia/Melbourne)', () => {
  it('week start is the Melbourne Monday', () => {
    expect(weekStart(new Date('2026-12-02T01:00:00Z'))).toBe('2026-11-30'); // Wed
    expect(weekStart(new Date('2026-11-29T13:00:00Z'))).toBe('2026-11-30'); // Mon 00:00 local
    expect(weekStart(new Date('2026-11-29T12:59:00Z'))).toBe('2026-11-23'); // Sun 23:59 local
  });

  it('twelve weeks, oldest first, ending this week', () => {
    const w = lastWeekStarts(new Date('2026-12-02T01:00:00Z'));
    expect(w).toHaveLength(12);
    expect(w[11]).toBe('2026-11-30');
    expect(w[0]).toBe('2026-09-14');
  });
});
