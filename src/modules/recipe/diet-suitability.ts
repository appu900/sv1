/**
 * Which ingredients fit a set of diets. Plain functions so they can be tested.
 *
 * An ingredient fits when it is tagged for every active diet. One with no
 * tags fits none: untagged used to count as suitable for everything, which
 * let yoghurt, salmon and pork through the Vegan filter (client deck,
 * 8 Dec 2026).
 */

export interface DietParams {
  vegType?: string;
  dairyFree?: boolean;
  nutFree?: boolean;
  glutenFree?: boolean;
  hasDiabetes?: boolean;
}

/** Keys of the active diets, sorted (they key the caches). */
export function activeDietKeys(params: DietParams): string[] {
  const keys: string[] = [];
  if (params.vegType === 'VEGAN') keys.push('vegan');
  else if (params.vegType === 'VEGETARIAN') keys.push('vegetarian');
  if (params.dairyFree) keys.push('dairyFree');
  if (params.nutFree) keys.push('nutFree');
  if (params.glutenFree) keys.push('glutenFree');
  if (params.hasDiabetes) keys.push('diabetes');
  return keys.sort();
}

export function fitsDiets(suitableDiets: readonly unknown[] | null | undefined, dietIds: readonly string[]): boolean {
  const suited = new Set((suitableDiets ?? []).map(id => String(id)));
  if (suited.size === 0) return false;
  return dietIds.every(id => suited.has(id));
}

/** Ids of the ingredients that break at least one of the diets. */
export function unsuitableIngredientIds(
  ingredients: readonly { _id: unknown; suitableDiets?: readonly unknown[] | null }[],
  dietIds: readonly string[],
): string[] {
  if (dietIds.length === 0) return [];
  return ingredients.filter(ing => !fitsDiets(ing.suitableDiets, dietIds)).map(ing => String(ing._id));
}
