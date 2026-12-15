import {
  CO2_KG_PER_KG_FOOD_SAVED,
  countryToSurveyCode,
  moneySavedFromFoodGrams,
  co2SavedInGramsFromFood,
  co2KgPerKgFood,
  flatImpactRates,
  savingsForFoodGrams,
  resolveCostPerGram,
  DEFAULT_COST_PER_GRAM,
  getCurrencySymbol,
  resolveCurrencySymbol,
} from './impact-pricing.util';

describe('impact-pricing.util', () => {
  const surveyRates = [
    { countryCode: 'AU', countryName: 'Australia', costPerGram: 0.004, currencySymbol: 'A$', isActive: true },
    { countryCode: 'US', countryName: 'United States', costPerGram: 0.003, currencySymbol: '$', isActive: true },
    { countryCode: 'IN', countryName: 'India', costPerGram: 0.015, currencySymbol: '₹', isActive: true },
  ];

  describe('countryToSurveyCode', () => {
    it('maps Australia / AU', () => {
      expect(countryToSurveyCode('Australia')).toBe('AU');
      expect(countryToSurveyCode('AU')).toBe('AU');
    });

    it('maps Australia case-insensitively', () => {
      expect(countryToSurveyCode('australia')).toBe('AU');
      expect(countryToSurveyCode('au')).toBe('AU');
    });

    it('maps United States', () => {
      expect(countryToSurveyCode('United States')).toBe('US');
      expect(countryToSurveyCode('US')).toBe('US');
    });
  });

  describe('getCurrencySymbol / resolveCurrencySymbol', () => {
    it('returns A$ for Australia even when stored as a full name', () => {
      expect(getCurrencySymbol('Australia')).toBe('A$');
      expect(getCurrencySymbol('AU')).toBe('A$');
      expect(getCurrencySymbol('australia')).toBe('A$');
    });

    it('uses survey config symbol when present', () => {
      expect(resolveCurrencySymbol('Australia', surveyRates)).toBe('A$');
      expect(resolveCurrencySymbol('AU', surveyRates)).toBe('A$');
    });

    it('does not fall back to rupee for Australia', () => {
      expect(resolveCurrencySymbol('Australia', [])).toBe('A$');
      expect(getCurrencySymbol('Australia')).not.toBe('₹');
    });
  });

  describe('resolveCostPerGram', () => {
    it('uses survey rate for AU', () => {
      expect(resolveCostPerGram('Australia', surveyRates)).toBe(0.004);
    });

    it('falls back to DEFAULT_COST_PER_GRAM when rates missing', () => {
      expect(resolveCostPerGram('Australia', [])).toBe(DEFAULT_COST_PER_GRAM.AU);
      expect(resolveCostPerGram('United States', null)).toBe(DEFAULT_COST_PER_GRAM.US);
    });
  });

  describe('moneySavedFromFoodGrams', () => {
    it('AU 3000g → $12.00 (0.004/g)', () => {
      expect(moneySavedFromFoodGrams(3000, 'Australia', surveyRates)).toBe(12);
    });

    it('US 3000g → $9.00 (0.003/g)', () => {
      expect(moneySavedFromFoodGrams(3000, 'United States', surveyRates)).toBe(9);
    });

    it('uses the default rate (A$14.64 per kg) when survey rates are unavailable', () => {
      expect(moneySavedFromFoodGrams(3000, 'Australia', null)).toBe(43.92);
    });

    it('uses fallback $/kg for unknown country with no default code', () => {
      expect(moneySavedFromFoodGrams(2000, 'Atlantis', null)).toBe(10);
    });

    it('returns 0 for empty food', () => {
      expect(moneySavedFromFoodGrams(0, 'Australia', surveyRates)).toBe(0);
    });
  });

  describe('co2SavedInGramsFromFood', () => {
    it('uses 1.9 kg of CO2 per kg of food when no setting is given', () => {
      expect(CO2_KG_PER_KG_FOOD_SAVED).toBe(1.9);
      expect(co2SavedInGramsFromFood(3000)).toBe(5700);
    });

    it('uses the figure from the survey settings when there is one', () => {
      expect(co2SavedInGramsFromFood(3000, { calculationConstants: { co2PerGram: 2.5 } })).toBe(7500);
      expect(co2KgPerKgFood({ calculationConstants: { co2PerGram: 0 } })).toBe(1.9);
      expect(co2KgPerKgFood(null)).toBe(1.9);
    });
  });

  describe('one rate everywhere (client deck 8 Dec, recheck 14 Dec 2026)', () => {
    const settings = {
      countryRates: [
        { countryCode: 'AU', countryName: 'Australia', costPerGram: 0.01464, currencySymbol: 'A$', isActive: true },
        { countryCode: 'NZ', countryName: 'New Zealand', costPerGram: 0.005, currencySymbol: 'NZ$', isActive: true },
      ],
      calculationConstants: { co2PerGram: 1.9 },
    };

    it("gives the client's worked example: 319.31 kg is about A$4,675", () => {
      const { money, co2Grams } = savingsForFoodGrams(319310, 'AU', settings);
      expect(money).toBe(4674.7);
      expect(co2Grams).toBe(606689);
    });

    it('is the same per kg for a small check-in as for a lifetime total', () => {
      const small = savingsForFoodGrams(3900, 'Australia', settings);
      const large = savingsForFoodGrams(319310, 'Australia', settings);
      expect(small.money / 3.9).toBeCloseTo(14.64, 2);
      expect(large.money / 319.31).toBeCloseTo(14.64, 2);
      expect(small.co2Grams / 3900).toBeCloseTo(1.9, 3);
      expect(large.co2Grams / 319310).toBeCloseTo(1.9, 3);
    });

    it('prices a cooked meal at the same rates as a check-in', () => {
      const perKg = flatImpactRates('AU', settings);
      expect(perKg.pricePerKg).toBeCloseTo(14.64, 6);
      expect(perKg.co2eKgPerKg).toBe(1.9);
      // 600 g of food, either way.
      expect(Math.round(0.6 * perKg.pricePerKg * 100) / 100).toBe(savingsForFoodGrams(600, 'AU', settings).money);
    });

    it("uses each country's own money rate and the one CO2 rate", () => {
      const nz = savingsForFoodGrams(2000, 'New Zealand', settings);
      expect(nz.money).toBe(10);
      expect(nz.co2Grams).toBe(3800);
    });

    it('falls back to the built-in rates when the settings cannot be read', () => {
      expect(savingsForFoodGrams(1000, 'AU', null)).toEqual({ money: 14.64, co2Grams: 1900 });
      expect(flatImpactRates('Australia', null)).toEqual({ pricePerKg: 14.64, co2eKgPerKg: 1.9 });
    });

    it('gives nothing for no food', () => {
      expect(savingsForFoodGrams(0, 'AU', settings)).toEqual({ money: 0, co2Grams: 0 });
    });
  });
});
