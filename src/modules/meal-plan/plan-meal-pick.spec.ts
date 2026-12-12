import { pickMealIndex, plainDayLabel, withPlainDayLabels } from './plan-meal-pick';

describe('meal plan day labels', () => {
  it('drops the weekday the AI made up', () => {
    const days = withPlainDayLabels([
      { dayNumber: 1, label: 'Day 1 — Monday', meals: [] },
      { dayNumber: 2, label: 'Day 2 — Tuesday', meals: [] },
    ]);
    expect(days.map((d) => d.label)).toEqual(['Day 1', 'Day 2']);
    expect(days[0].meals).toEqual([]);
  });

  it('numbers days by position when the number is missing or wrong', () => {
    const days = withPlainDayLabels([{ dayNumber: 0 }, { dayNumber: undefined as any }]);
    expect(days.map((d) => [d.dayNumber, d.label])).toEqual([
      [1, 'Day 1'],
      [2, 'Day 2'],
    ]);
  });

  it('labels a single day', () => {
    expect(plainDayLabel(9)).toBe('Day 9');
  });
});

describe('pickMealIndex', () => {
  const meals = [{ slot: 'breakfast' }, { slot: 'snack' }, { slot: 'dinner' }, { slot: 'snack' }];

  it('uses the first meal in the slot when no position is sent', () => {
    expect(pickMealIndex(meals, 'snack')).toBe(1);
  });

  it('uses the position when it is a meal in that slot', () => {
    expect(pickMealIndex(meals, 'snack', 3)).toBe(3);
  });

  it('ignores a position that points at another slot or nowhere', () => {
    expect(pickMealIndex(meals, 'snack', 2)).toBe(1);
    expect(pickMealIndex(meals, 'snack', 12)).toBe(1);
    expect(pickMealIndex(meals, 'snack', -1)).toBe(1);
    expect(pickMealIndex(meals, 'snack', 1.5)).toBe(1);
  });

  it('returns -1 when the day has no meal in the slot', () => {
    expect(pickMealIndex(meals, 'lunch')).toBe(-1);
    expect(pickMealIndex([], 'lunch', 0)).toBe(-1);
  });
});
