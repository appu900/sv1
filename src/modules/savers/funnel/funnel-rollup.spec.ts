import { melbourneDayRange } from './funnel-rollup.service';

describe('melbourneDayRange', () => {
  it('summer day (UTC+11)', () => {
    expect(melbourneDayRange('2026-12-02')).toEqual({
      start: new Date('2026-12-01T13:00:00Z'),
      end: new Date('2026-12-02T13:00:00Z'),
    });
  });
  it('the day daylight saving ends is 25 hours', () => {
    const { start, end } = melbourneDayRange('2026-04-05');
    expect(start).toEqual(new Date('2026-04-04T13:00:00Z'));
    expect(end).toEqual(new Date('2026-04-05T14:00:00Z'));
  });
});
