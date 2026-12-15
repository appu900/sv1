import { fallbackPriceInLocalCurrency } from './fallback-pricing.util';

/**
 * ONE RATE EVERYWHERE (client deck 8 Dec, recheck 14 Dec 2026).
 *
 * Food saved is turned into money and CO2 at one rate per country, whichever
 * screen shows it: the Track total from cooked meals, the weekly check-in,
 * chef and group totals. The rates live in the active survey settings
 * (`countryRates[].costPerGram`, `calculationConstants.co2PerGram`), which the
 * admin panel edits; the figures below are only the fall-back when those
 * settings cannot be read.
 *
 * Australia is A$14.64 per kg and CO2 is 1.9 kg per kg of food. Both are the
 * original Saveful app's rates: they are what the bulk of stored history
 * already used. The rebuilt app had drifted to three money rates (per-
 * ingredient AI prices on cooked meals, A$4 per kg on check-ins, A$8 per kg
 * as a fall-back) and three CO2 rates (AI per ingredient, 2.5, 2.1).
 */
export const CO2_KG_PER_KG_FOOD_SAVED = 1.9;

export const DEFAULT_COST_PER_GRAM: Record<string, number> = {
  IN: 0.015,
  AU: 0.01464,
  NZ: 0.005,
  US: 0.003,
  GB: 0.0035,
  CA: 0.004,
  CN: 0.02,
  JP: 0.4,
  KR: 3.0,
  SG: 0.004,
  AE: 0.012,
  DE: 0.003,
  FR: 0.003,
};

const COUNTRY_TO_CODE: Record<string, string> = {
  AU: 'AU',
  Australia: 'AU',
  IN: 'IN',
  India: 'IN',
  US: 'US',
  USA: 'US',
  'United States': 'US',
  GB: 'GB',
  UK: 'GB',
  'United Kingdom': 'GB',
  NZ: 'NZ',
  'New Zealand': 'NZ',
  CA: 'CA',
  Canada: 'CA',
  CN: 'CN',
  China: 'CN',
  JP: 'JP',
  Japan: 'JP',
  KR: 'KR',
  'South Korea': 'KR',
  SG: 'SG',
  Singapore: 'SG',
  AE: 'AE',
  UAE: 'AE',
  'United Arab Emirates': 'AE',
  DE: 'DE',
  Germany: 'DE',
  FR: 'FR',
  France: 'FR',
};

export type CountryRateLike = {
  countryCode: string;
  countryName?: string;
  costPerGram: number;
  currencySymbol?: string;
  isActive?: boolean;
};

// Display symbols match the app's getCurrencySymbol (src/common/utils/currency.ts).
const COUNTRY_CURRENCY_SYMBOLS: Record<string, string> = {
  IN: '₹',
  AU: 'A$',
  NZ: 'NZ$',
  US: '$',
  GB: '£',
  CA: 'C$',
  CN: '¥',
  JP: '¥',
  KR: '₩',
  SG: 'S$',
  AE: 'AED',
  DE: '€',
  FR: '€',
};

export function countryToSurveyCode(country?: string | null): string | null {
  if (!country) return null;
  const trimmed = country.trim();
  if (!trimmed) return null;
  if (COUNTRY_TO_CODE[trimmed]) return COUNTRY_TO_CODE[trimmed];
  if (COUNTRY_TO_CODE[trimmed.toUpperCase()]) {
    return COUNTRY_TO_CODE[trimmed.toUpperCase()];
  }
  const lower = trimmed.toLowerCase();
  for (const [key, code] of Object.entries(COUNTRY_TO_CODE)) {
    if (key.toLowerCase() === lower) return code;
  }
  return null;
}

export function getCurrencySymbol(country?: string | null): string {
  const code = countryToSurveyCode(country);
  if (code && COUNTRY_CURRENCY_SYMBOLS[code]) return COUNTRY_CURRENCY_SYMBOLS[code];
  return '$';
}

export function resolveCurrencySymbol(
  country?: string | null,
  countryRates?: CountryRateLike[] | null,
): string {
  const code = countryToSurveyCode(country);
  const activeRates = (countryRates || []).filter(
    (r) => r && (r.isActive === undefined || r.isActive),
  );

  if (activeRates.length > 0) {
    if (code) {
      const byCode = activeRates.find(
        (r) => (r.countryCode || '').toUpperCase() === code,
      );
      if (byCode?.currencySymbol) return byCode.currencySymbol;
    }

    const byName = activeRates.find(
      (r) =>
        (r.countryName || '').toLowerCase() === (country || '').toLowerCase(),
    );
    if (byName?.currencySymbol) return byName.currencySymbol;
  }

  return getCurrencySymbol(country);
}

export function resolveCostPerGram(
  country: string | null | undefined,
  countryRates?: CountryRateLike[] | null,
): number | null {
  const code = countryToSurveyCode(country);
  const activeRates = (countryRates || []).filter(
    (r) => r && (r.isActive === undefined || r.isActive) && Number(r.costPerGram) > 0,
  );

  if (code && activeRates.length > 0) {
    const byCode = activeRates.find(
      (r) => (r.countryCode || '').toUpperCase() === code,
    );
    if (byCode) return Number(byCode.costPerGram);

    const byName = activeRates.find(
      (r) =>
        (r.countryName || '').toLowerCase() === (country || '').toLowerCase(),
    );
    if (byName) return Number(byName.costPerGram);
  }

  if (code && DEFAULT_COST_PER_GRAM[code] != null) {
    return DEFAULT_COST_PER_GRAM[code];
  }

  return null;
}

export function moneySavedFromFoodGrams(
  foodSavedInGrams: number,
  country: string,
  countryRates?: CountryRateLike[] | null,
): number {
  const grams = Math.max(0, Number(foodSavedInGrams) || 0);
  if (grams <= 0) return 0;

  const costPerGram = resolveCostPerGram(country, countryRates);
  if (costPerGram != null && costPerGram > 0) {
    return Math.round(grams * costPerGram * 100) / 100;
  }

  return fallbackPriceInLocalCurrency(grams, country);
}

/** The parts of the survey settings that hold the rates. */
export type RateSettings = {
  countryRates?: CountryRateLike[] | null;
  calculationConstants?: { co2PerGram?: number | null } | null;
};

/** Kg of CO2 per kg of food saved: the settings' figure, else the default. */
export function co2KgPerKgFood(settings?: RateSettings | null): number {
  const configured = Number(settings?.calculationConstants?.co2PerGram);
  return Number.isFinite(configured) && configured > 0 ? configured : CO2_KG_PER_KG_FOOD_SAVED;
}

export function co2SavedInGramsFromFood(
  foodSavedInGrams: number,
  settings?: RateSettings | null,
): number {
  const grams = Math.max(0, Number(foodSavedInGrams) || 0);
  return Math.round(grams * co2KgPerKgFood(settings));
}

/**
 * Money and CO2 for an amount of food saved, at the one rate. Every screen's
 * figures come from here, so they always agree with each other.
 */
export function savingsForFoodGrams(
  foodSavedInGrams: number,
  country: string,
  settings?: RateSettings | null,
): { money: number; co2Grams: number } {
  return {
    money: moneySavedFromFoodGrams(foodSavedInGrams, country, settings?.countryRates),
    co2Grams: co2SavedInGramsFromFood(foodSavedInGrams, settings),
  };
}

/** The one rate as "per kg" figures, for pricing a meal ingredient by ingredient. */
export function flatImpactRates(
  country: string,
  settings?: RateSettings | null,
): { pricePerKg: number; co2eKgPerKg: number } {
  const costPerGram = resolveCostPerGram(country, settings?.countryRates);
  return {
    pricePerKg:
      costPerGram != null && costPerGram > 0
        ? costPerGram * 1000
        : fallbackPriceInLocalCurrency(1000, country),
    co2eKgPerKg: co2KgPerKgFood(settings),
  };
}
