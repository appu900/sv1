import { localiseDays, localiseMeal } from './plan-wording';

describe('meal plan wording', () => {
  const meal = {
    slot: 'breakfast',
    title: 'Greek Yogurt & Berry Parfait',
    description: 'Creamy yogurt with a savory twist and bell pepper',
    ingredients: ['Greek yogurt', 'Berries', 'All-purpose flour'],
    inventoryMatches: ['Greek yogurt'],
    missingIngredients: ['Berries', 'All-purpose flour'],
    estimatedNutrition: { kcal: 300 },
  };

  it('uses Australian spelling and ingredient names', () => {
    const fixed = localiseMeal(meal);
    expect(fixed.title).toBe('Greek Yoghurt & Berry Parfait');
    expect(fixed.description).toBe('Creamy yoghurt with a savoury twist and capsicum');
    expect(fixed.ingredients).toEqual(['Greek yoghurt', 'Berries', 'Plain flour']);
  });

  it('changes every list the same way, so names still match across them', () => {
    const fixed = localiseMeal(meal);
    const listed = new Set([...fixed.inventoryMatches, ...fixed.missingIngredients]);
    expect(fixed.ingredients.every((name) => listed.has(name))).toBe(true);
  });

  it('keeps everything else about the meal', () => {
    const fixed = localiseMeal(meal);
    expect(fixed.slot).toBe('breakfast');
    expect(fixed.estimatedNutrition).toEqual({ kcal: 300 });
    expect(meal.title).toBe('Greek Yogurt & Berry Parfait');
  });

  it('copes with a meal that has no lists', () => {
    expect(localiseMeal({ title: 'Toast' })).toEqual({
      title: 'Toast',
      description: undefined,
      ingredients: undefined,
      inventoryMatches: undefined,
      missingIngredients: undefined,
    });
  });

  it('fixes every meal of every day', () => {
    const days = localiseDays([{ dayNumber: 1, meals: [meal, { title: 'Chili beans' }] }]);
    expect(days[0].dayNumber).toBe(1);
    expect(days[0].meals.map((m) => m.title)).toEqual(['Greek Yoghurt & Berry Parfait', 'Chilli beans']);
  });
});
