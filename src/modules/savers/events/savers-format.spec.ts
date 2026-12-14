import { clip, formatAbn, formatDay, formatMoney, formatTime, formatWindow } from './savers-format';

describe('savers-format', () => {
  it('money in the order currency (en-AU)', () => {
    expect(formatMoney(1200, 'AUD')).toBe('$12.00');
    expect(formatMoney(5, 'AUD')).toBe('$0.05');
    expect(formatMoney(null, 'AUD')).toBe('$0.00');
    expect(formatMoney(1000, 'NZD')).toMatch(/NZ\$10\.00|NZD\s?10\.00/);
    expect(formatMoney(100, 'XXX1')).toBe('XXX1 1.00');
  });

  it('times in the shop timezone, incl. daylight saving and midnight-crossing windows', () => {
    const start = new Date('2026-11-30T04:00:00Z'); // AEDT +11
    expect(formatTime(start, 'Australia/Melbourne')).toBe('3:00 pm');
    expect(formatTime(new Date('2026-06-01T02:30:00Z'), 'Australia/Melbourne')).toBe('12:30 pm'); // AEST +10
    expect(formatTime(start, 'Australia/Perth')).toBe('12:00 pm');
    expect(formatDay(start, 'Australia/Melbourne')).toBe('Mon 30 Nov');
    expect(formatWindow(start, new Date('2026-11-30T06:00:00Z'), 'Australia/Melbourne')).toBe(
      'Mon 30 Nov, 3:00 pm – 5:00 pm',
    );
    expect(
      formatWindow(new Date('2026-11-30T12:00:00Z'), new Date('2026-11-30T14:00:00Z'), 'Australia/Melbourne'),
    ).toBe('Mon 30 Nov, 11:00 pm – Tue 1 Dec, 1:00 am');
    expect(formatTime(start, 'Not/AZone')).toBe('3:00 pm'); // falls back to Melbourne
  });

  it('ABN grouping and clipping', () => {
    expect(formatAbn('51824753556')).toBe('51 824 753 556');
    expect(formatAbn(null)).toBeNull();
    expect(formatAbn('123')).toBe('123');
    expect(clip('a'.repeat(200))).toHaveLength(170);
    expect(clip('short')).toBe('short');
  });
});
