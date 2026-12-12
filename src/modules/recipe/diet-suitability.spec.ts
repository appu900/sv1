import { activeDietKeys, fitsDiets, unsuitableIngredientIds } from './diet-suitability';

const VEGAN = 'diet-vegan';
const DAIRY_FREE = 'diet-dairy-free';

describe('diet suitability', () => {
  it('lists the active diets in a stable order', () => {
    expect(activeDietKeys({ vegType: 'VEGAN', nutFree: true, dairyFree: true })).toEqual(['dairyFree', 'nutFree', 'vegan']);
    expect(activeDietKeys({ vegType: 'VEGETARIAN' })).toEqual(['vegetarian']);
    expect(activeDietKeys({ vegType: 'OMNI', glutenFree: false })).toEqual([]);
  });

  it('needs a tag for every active diet', () => {
    expect(fitsDiets([VEGAN, DAIRY_FREE], [VEGAN])).toBe(true);
    expect(fitsDiets([VEGAN, DAIRY_FREE], [VEGAN, DAIRY_FREE])).toBe(true);
    expect(fitsDiets([DAIRY_FREE], [VEGAN, DAIRY_FREE])).toBe(false);
  });

  it('treats an untagged ingredient as fitting no diet', () => {
    expect(fitsDiets([], [VEGAN])).toBe(false);
    expect(fitsDiets(undefined, [VEGAN])).toBe(false);
    expect(fitsDiets(null, [VEGAN])).toBe(false);
  });

  it('returns the ingredients to hide for a diet (eggs and chicken under Vegan)', () => {
    const ingredients = [
      { _id: 'broccoli', suitableDiets: [VEGAN, DAIRY_FREE] },
      { _id: 'eggs', suitableDiets: [DAIRY_FREE] },
      { _id: 'chicken', suitableDiets: ['diet-non-veg'] },
      { _id: 'mystery' },
    ];
    expect(unsuitableIngredientIds(ingredients, [VEGAN])).toEqual(['eggs', 'chicken', 'mystery']);
    expect(unsuitableIngredientIds(ingredients, [DAIRY_FREE])).toEqual(['chicken', 'mystery']);
    expect(unsuitableIngredientIds(ingredients, [])).toEqual([]);
  });
});
