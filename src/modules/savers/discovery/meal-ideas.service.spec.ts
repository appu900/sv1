import { MealIdeasService } from './meal-ideas.service';

const matcher = { match: jest.fn() };
const recipes = { summaries: jest.fn() };
const svc = new MealIdeasService(matcher, recipes);

describe('MealIdeasService', () => {
  beforeEach(() => jest.resetAllMocks());

  it('resolves the name, then up to 3 recipes listing that ingredient', async () => {
    matcher.match.mockResolvedValue({ ingredientId: 'i1', name: 'Carrot', categoryId: null, heroImageUrl: null });
    recipes.summaries.mockResolvedValue(
      [1, 2, 3, 4, 5].map((n) => ({
        id: `r${n}`,
        title: `R${n}`,
        heroImageUrl: null,
        ingredientIds: n === 1 ? [] : ['i1'],
      })),
    );
    const out = await svc.forFoodName('Carrots', 'AU');
    expect(out.map((r) => r.recipeId)).toEqual(['r2', 'r3', 'r4']);
    expect(recipes.summaries).toHaveBeenCalledWith('AU');
  });

  it('no match → [] without loading recipes', async () => {
    matcher.match.mockResolvedValue(null);
    expect(await svc.forFoodName('Mystery')).toEqual([]);
    expect(recipes.summaries).not.toHaveBeenCalled();
  });

  it('never throws: lookup errors → []', async () => {
    matcher.match.mockRejectedValue(new Error('db down'));
    expect(await svc.forFoodName('Carrots')).toEqual([]);
    matcher.match.mockResolvedValue({ ingredientId: 'i1', name: 'C', categoryId: null, heroImageUrl: null });
    recipes.summaries.mockRejectedValue(new Error('redis down'));
    expect(await svc.forFoodName('Carrots')).toEqual([]);
  });

  it('several names: de-duplicated recipes, first names first', async () => {
    matcher.match.mockImplementation((n: string) =>
      Promise.resolve({ ingredientId: n, name: n, categoryId: null, heroImageUrl: null }),
    );
    recipes.summaries.mockResolvedValue([
      { id: 'r1', title: 'R1', heroImageUrl: null, ingredientIds: ['b', 'a'] },
      { id: 'r2', title: 'R2', heroImageUrl: null, ingredientIds: ['b'] },
    ]);
    expect((await svc.forFoodNames(['a', 'b'])).map((r) => r.recipeId)).toEqual(['r1', 'r2']);
  });
});
