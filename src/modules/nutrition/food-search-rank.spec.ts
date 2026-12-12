import { coreTokens, formAdjustment, sameFood } from './food-search-rank';

describe('food search ranking', () => {
  it('reduces a name to what the food is', () => {
    expect(coreTokens('Bananas, raw')).toEqual(['banana']);
    expect(coreTokens('Bananas, dehydrated, or banana powder')).toEqual(['banana', 'dehydrated', 'banana', 'powder']);
    expect(coreTokens('Fresh tomatoes')).toEqual(['tomato']);
  });

  it('treats singular, plural and "raw" as the same food (deck p39: duplicates)', () => {
    expect(sameFood('banana', 'Bananas, raw')).toBe(true);
    expect(sameFood('Banana', 'bananas')).toBe(true);
    expect(sameFood('banana', 'banana chips')).toBe(false);
    expect(sameFood('chicken breast', 'chicken thigh')).toBe(false);
    expect(sameFood('', 'raw')).toBe(false);
  });

  it('puts the fresh food ahead of processed forms (deck p39: dehydrated banana first)', () => {
    const fresh = formAdjustment('banana', 'bananas raw');
    const plain = formAdjustment('banana', 'banana');
    const dehydrated = formAdjustment('banana', 'bananas dehydrated or banana powder');
    const chips = formAdjustment('banana', 'banana chips');
    expect(fresh).toBeGreaterThan(plain);
    expect(plain).toBeGreaterThan(dehydrated);
    expect(dehydrated).toBeLessThan(0);
    expect(chips).toBeLessThan(0);
  });

  it('does not penalise a processed form the person asked for', () => {
    expect(formAdjustment('dried apricots', 'apricots dried')).toBeGreaterThan(0);
    expect(formAdjustment('banana chips', 'banana chips')).toBeGreaterThan(0);
    expect(formAdjustment('orange juice', 'orange juice raw')).toBeGreaterThan(0);
  });
});
