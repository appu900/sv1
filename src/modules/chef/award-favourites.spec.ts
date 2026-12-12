import { withFavouriteFlags } from './award-favourites';

describe('withFavouriteFlags', () => {
  const awards = {
    mostMeals: { id: 'matt', displayName: 'Matt Moran', isFavourited: false },
    mostFood: { id: 'kim', displayName: 'Kim Kitchen', isFavourited: false },
    mostCo2: { id: 'matt', displayName: 'Matt Moran', isFavourited: false },
    risingStar: null,
  };

  it('marks the chefs this person has favourited', () => {
    const marked = withFavouriteFlags(awards, new Set(['matt']));
    expect(marked.mostMeals?.isFavourited).toBe(true);
    expect(marked.mostCo2?.isFavourited).toBe(true);
    expect(marked.mostFood?.isFavourited).toBe(false);
    expect(marked.risingStar).toBeNull();
    expect(marked.mostMeals?.displayName).toBe('Matt Moran');
  });

  it('matches ids stored as objects', () => {
    const objectId = { toString: () => 'matt' };
    const marked = withFavouriteFlags(
      { mostMeals: { id: objectId, isFavourited: false } },
      new Set(['matt']),
    );
    expect(marked.mostMeals?.isFavourited).toBe(true);
  });

  it('leaves the shared awards untouched, so one person does not mark them for everyone', () => {
    withFavouriteFlags(awards, new Set(['matt', 'kim']));
    expect(awards.mostMeals.isFavourited).toBe(false);
    expect(awards.mostFood.isFavourited).toBe(false);
  });

  it('marks nothing for a person with no favourites', () => {
    const marked = withFavouriteFlags(awards, new Set());
    expect(marked.mostMeals?.isFavourited).toBe(false);
  });
});
