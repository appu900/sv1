import { NutritionService } from './nutrition.service';

/**
 * Sodium is carried from a food's nutrition facts into each logged entry and
 * the day's total. These rules need no database, so the service is built
 * without its collaborators.
 */
describe('NutritionService sodium', () => {
  const service = new (NutritionService as any)() as any;

  it('scales sodium with the amount eaten (per 100 g foods)', () => {
    // Bread at 400 mg per 100 g, two 40 g slices.
    const scaled = service.scaleNutrition({ kcal: 250, protein_g: 9, sodium_mg: 400 }, 80);
    expect(scaled.sodium_mg).toBe(320);
    expect(scaled.kcal).toBe(200);
  });

  it('scales sodium by servings (per serving foods)', () => {
    const scaled = service.scaleByServings({ kcal: 120, sodium_mg: 480 }, 1.5);
    expect(scaled.sodium_mg).toBe(720);
  });

  it('counts a food with no sodium figure as 0, not as missing', () => {
    expect(service.scaleNutrition({ kcal: 50 }, 100).sodium_mg).toBe(0);
    expect(service.scaleByServings({ kcal: 50 }, 2).sodium_mg).toBe(0);
  });

  it('takes sodium from a quick-add entry when it is given', () => {
    expect(service.resolveFromFreeform('Soup', { kcal: 180, sodium_mg: 890 }).sodium_mg).toBe(890);
    expect(service.resolveFromFreeform('Apple', { kcal: 80 }).sodium_mg).toBe(0);
  });

  it("adds sodium into the day's total, ignoring older entries without it", () => {
    const totals = service.recomputeTotals([
      { computed: { kcal: 200, protein_g: 7, carbs_g: 30, fat_g: 3, fiber_g: 2, sodium_mg: 320 } },
      { computed: { kcal: 180, protein_g: 6, carbs_g: 20, fat_g: 5, fiber_g: 3, sodium_mg: 890.4 } },
      { computed: { kcal: 95, protein_g: 0, carbs_g: 25, fat_g: 0, fiber_g: 4 } },
      {},
    ]);
    expect(totals.sodium_mg).toBe(1210.4);
    expect(totals.kcal).toBe(475);
  });
});
