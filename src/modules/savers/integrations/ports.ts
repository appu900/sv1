/**
 * Ports from Savers to the rest of sv1. Savers features inject these tokens; the adapters in this folder are the only
 * Savers code that calls existing sv1 services. Tests replace them with fakes.
 */

export const INGREDIENT_MATCHER = Symbol('SAVERS_INGREDIENT_MATCHER');
export const RECIPE_CATALOG = Symbol('SAVERS_RECIPE_CATALOG');
export const SAVERS_USERS = Symbol('SAVERS_USERS');

export interface IngredientMatch {
  ingredientId: string;
  name: string;
  /** The ingredient's category (My Kitchen grouping); null when unknown. */
  categoryId: string | null;
  heroImageUrl: string | null;
}

export interface IngredientMatcher {
  /** `IngredientsService.findExistingByName` (case, plural and spacing ignored); null when nothing matches. */
  match(name: string): Promise<IngredientMatch | null>;
}

export interface RecipeSummaryLite {
  id: string;
  title: string;
  heroImageUrl: string | null;
  /** Ingredient ids the summary lists (`unsubstitutableIngredientIds`). */
  ingredientIds: string[];
}

export interface RecipeCatalog {
  /** `RecipeService.findSummaries(country)` (cached by RecipeService). */
  summaries(country?: string): Promise<RecipeSummaryLite[]>;
}

export interface SaversUserProfile {
  userId: string;
  name: string;
  email: string;
  country: string | null;
}

export interface SaversUsers {
  /** null when the user does not exist (deleted). */
  profile(userId: string): Promise<SaversUserProfile | null>;
}
