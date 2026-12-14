import { Inject, Injectable, Logger } from '@nestjs/common';
import { INGREDIENT_MATCHER, IngredientMatcher, RECIPE_CATALOG, RecipeCatalog } from '../integrations/ports';

export interface MealIdea {
  recipeId: string;
  title: string;
  heroImageUrl: string | null;
}

export const MAX_MEAL_IDEAS = 3;

/**
 * Recipes for a food name (C06B meal ideas; V4 post-collection): the name is resolved with
 * `IngredientsService.findExistingByName`, then up to 3 recipe summaries (RecipeService, cached) that list that
 * ingredient. No match → []. Never calls AI. Never fails the caller (errors → [] + a warning).
 */
@Injectable()
export class MealIdeasService {
  private readonly logger = new Logger('SaversMealIdeas');

  constructor(
    @Inject(INGREDIENT_MATCHER) private readonly matcher: IngredientMatcher,
    @Inject(RECIPE_CATALOG) private readonly recipes: RecipeCatalog,
  ) {}

  async forFoodName(name: string, country?: string | null): Promise<MealIdea[]> {
    return this.forFoodNames([name], country);
  }

  /** Recipes using any of the names (first names first), de-duplicated, at most `limit`. */
  async forFoodNames(names: string[], country?: string | null, limit = MAX_MEAL_IDEAS): Promise<MealIdea[]> {
    try {
      const ids: string[] = [];
      for (const n of names) {
        const hit = await this.matcher.match(n);
        if (hit && !ids.includes(hit.ingredientId)) ids.push(hit.ingredientId);
      }
      return this.forIngredientIds(ids, country, limit);
    } catch (e) {
      this.logger.warn(`meal ideas lookup failed: ${(e as Error).message}`);
      return [];
    }
  }

  async forIngredientIds(
    ingredientIds: string[],
    country?: string | null,
    limit = MAX_MEAL_IDEAS,
  ): Promise<MealIdea[]> {
    if (ingredientIds.length === 0) return [];
    try {
      const summaries = await this.recipes.summaries(country ?? undefined);
      const out: MealIdea[] = [];
      for (const id of ingredientIds) {
        for (const r of summaries) {
          if (out.length >= limit) return out;
          if (r.ingredientIds.includes(id) && !out.some((o) => o.recipeId === r.id)) {
            out.push({ recipeId: r.id, title: r.title, heroImageUrl: r.heroImageUrl });
          }
        }
      }
      return out;
    } catch (e) {
      this.logger.warn(`meal ideas lookup failed: ${(e as Error).message}`);
      return [];
    }
  }
}
