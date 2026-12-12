import { adviceFor, keepDaysFromAdvice, leftoverUseBy } from './leftover-dates';

describe('leftover dates', () => {
  it('reads the period from a recipe\'s storage advice', () => {
    expect(keepDaysFromAdvice('Store in an airtight container and use within 3 days.')).toBe(3);
    expect(keepDaysFromAdvice('Store in an airtight container and keep for up to 1 months.')).toBe(30);
    expect(keepDaysFromAdvice('Keeps for 2 weeks')).toBe(14);
    expect(keepDaysFromAdvice('2-3 days in the fridge')).toBe(2);
    expect(keepDaysFromAdvice('Freeze for up to 3 months')).toBe(90);
  });

  it('returns null when the advice names no period', () => {
    expect(keepDaysFromAdvice('Best eaten fresh.')).toBeNull();
    expect(keepDaysFromAdvice('')).toBeNull();
    expect(keepDaysFromAdvice(undefined)).toBeNull();
    expect(keepDaysFromAdvice('0 days')).toBeNull();
  });

  it('uses freezer advice only for the freezer', () => {
    const recipe = { fridgeKeepTime: 'within 3 days', freezeKeepTime: 'up to 1 months' };
    expect(adviceFor('freezer', recipe)).toBe('up to 1 months');
    expect(adviceFor('fridge', recipe)).toBe('within 3 days');
    expect(adviceFor('pantry', recipe)).toBe('within 3 days');
    expect(adviceFor('fridge', null)).toBeUndefined();
  });

  it('dates a leftover from the advice, else by where it is stored', () => {
    const from = new Date('2026-12-08T00:00:00Z');
    expect(leftoverUseBy('fridge', 'use within 4 days', from).toISOString()).toBe('2026-12-12T00:00:00.000Z');
    expect(leftoverUseBy('fridge', undefined, from).toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(leftoverUseBy('freezer', 'Best eaten fresh.', from).toISOString()).toBe('2027-03-08T00:00:00.000Z');
    expect(leftoverUseBy('pantry', null, from).toISOString()).toBe('2026-12-09T00:00:00.000Z');
    expect(leftoverUseBy(undefined, null, from).toISOString()).toBe('2026-12-11T00:00:00.000Z');
  });
});
