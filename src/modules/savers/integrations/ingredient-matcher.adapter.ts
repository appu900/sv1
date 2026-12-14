import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Ingredient, IngredientDocument } from '../../../database/schemas/ingredient.schema';
import { RedisService } from '../../../redis/redis.service';
import { IngredientsService } from '../../ingredients/ingredients.service';
import { IngredientMatch, IngredientMatcher } from './ports';

const TTL_SECONDS = 6 * 60 * 60;

/**
 * `IngredientsService.findExistingByName`, cached in Redis per normalised name for 6 h (hits and misses).
 * findExistingByName reads every ingredient on each call, so the cache keeps offer views cheap.
 */
@Injectable()
export class IngredientMatcherAdapter implements IngredientMatcher {
  private readonly logger = new Logger('SaversIngredientMatcher');

  constructor(
    private readonly ingredients: IngredientsService,
    @InjectModel(Ingredient.name) private readonly ingredientModel: Model<IngredientDocument>,
    private readonly redis: RedisService,
  ) {}

  async match(name: string): Promise<IngredientMatch | null> {
    const norm = name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm) return null;
    const key = `savers:ingmatch:v1:${norm}`;
    try {
      const cached = await this.redis.get<{ hit: IngredientMatch | null }>(key);
      if (cached) return cached.hit;
    } catch {
      /* cache is best effort */
    }
    const found = await this.ingredients.findExistingByName(name);
    let hit: IngredientMatch | null = null;
    if (found) {
      const doc = await this.ingredientModel
        .findById(found._id, { categoryId: 1, heroImageUrl: 1 })
        .lean<{ categoryId?: Types.ObjectId; heroImageUrl?: string }>()
        .exec();
      hit = {
        ingredientId: String(found._id),
        name: found.name,
        categoryId: doc?.categoryId ? String(doc.categoryId) : null,
        heroImageUrl: doc?.heroImageUrl ?? null,
      };
    }
    await this.redis.set(key, { hit }, TTL_SECONDS).catch((e: Error) => this.logger.warn(`cache write: ${e.message}`));
    return hit;
  }
}
