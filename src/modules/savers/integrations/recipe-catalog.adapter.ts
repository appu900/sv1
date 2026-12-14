import { Injectable } from '@nestjs/common';
import { RecipeService } from '../../recipe/recipe.service';
import { RecipeCatalog, RecipeSummaryLite } from './ports';

@Injectable()
export class RecipeCatalogAdapter implements RecipeCatalog {
  constructor(private readonly recipes: RecipeService) {}

  async summaries(country?: string): Promise<RecipeSummaryLite[]> {
    const rows = await this.recipes.findSummaries(country);
    return rows.map((r) => ({
      id: String(r._id),
      title: r.title,
      heroImageUrl: r.heroImageUrl ?? null,
      ingredientIds: (r.unsubstitutableIngredientIds ?? []).map(String),
    }));
  }
}
