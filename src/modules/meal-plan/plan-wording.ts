import { toAustralian } from '../cookbookai/recipe-localise';

/**
 * Australian wording for meal plan text ("yoghurt", "capsicum", "plain
 * flour"), the same rule Savi's recipes use. Every list of names is changed
 * the same way, so an ingredient reads the same wherever it is shown.
 */
type MealText = {
  title?: string;
  description?: string;
  ingredients?: string[];
  inventoryMatches?: string[];
  missingIngredients?: string[];
};

const words = (list?: string[]) => (Array.isArray(list) ? list.map((name) => toAustralian(name)) : list);

export function localiseMeal<T extends MealText>(meal: T): T {
  return {
    ...meal,
    title: meal.title ? toAustralian(meal.title) : meal.title,
    description: meal.description ? toAustralian(meal.description) : meal.description,
    ingredients: words(meal.ingredients),
    inventoryMatches: words(meal.inventoryMatches),
    missingIngredients: words(meal.missingIngredients),
  };
}

export function localiseDays<D extends { meals?: MealText[] }>(days: D[]): D[] {
  return (days ?? []).map((day) => ({ ...day, meals: (day.meals ?? []).map(localiseMeal) }));
}
