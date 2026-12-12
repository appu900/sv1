import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import { Recipe, RecipeDocument } from '../../database/schemas/recipe.schema';
import { FrameworkCategory, FrameworkCategoryDocument } from '../../database/schemas/framework-category.schema';
import { Ingredient, IngredientDocument } from '../../database/schemas/ingredient.schema';
import { DietCategory, DietCategoryDocument } from '../../database/schemas/diet.schema';
import { CreateRecipeDto } from './dto/create-recipe.dto';
import { UpdateRecipeDto } from './dto/update-recipe.dto';
import { RedisService } from '../../redis/redis.service';
import {
  HeroImageAsset,
  ImageUploadService,
} from '../image-upload/image-upload.service';
import { normalizeCountry } from '../../utils/countries.util';
import { ChefProfileSyncService } from '../chef/chef-profile-sync.service';
import {
  ChefLookupService,
  PublicRecipeChef,
} from '../chef/chef-lookup.service';
import { DataVersionService } from '../data-version/data-version.service';
import { activeDietKeys, DietParams, fitsDiets, unsuitableIngredientIds } from './diet-suitability';

export interface SummaryHeroImage {
  base: string;
  variants: Record<string, string>;
  width: number;
  height: number;
  thumbhash: string;
}

export interface RecipeSummary {
  _id: string;
  title: string;
  heroImageUrl?: string;
  heroImage?: SummaryHeroImage;
  order: number;
  frameworkCategoryIds: string[];
  cuisineIds: string[];
  variantTags: string[];
  sticker?: {
    id: string;
    imageUrl: string;
  };
  unsubstitutableIngredientIds: string[];
}

@Injectable()
export class RecipeService implements OnModuleInit {
  private readonly CACHE_TTL = 1200; // 20 minutes
  private readonly CACHE_KEY_ALL = 'recipes:all';
  private readonly CACHE_KEY_SINGLE = 'recipes:single';
  private readonly CACHE_KEY_CATEGORY = 'recipes:category';
  private readonly CACHE_KEY_SUMMARIES = 'recipes:summaries:v2';
  private readonly CACHE_GENERATION_KEY = 'cache:gen:recipes';
  private readonly summaryRefreshes = new Map<
    string,
    Promise<RecipeSummary[]>
  >();

  constructor(
    @InjectModel(Recipe.name) private recipeModel: Model<RecipeDocument>,
    @InjectModel(FrameworkCategory.name) private frameworkCategoryModel: Model<FrameworkCategoryDocument>,
    @InjectModel(Ingredient.name) private ingredientModel: Model<IngredientDocument>,
    @InjectModel(DietCategory.name) private dietCategoryModel: Model<DietCategoryDocument>,
    private readonly redisService: RedisService,
    private readonly imageUploadService: ImageUploadService,
    @Optional() private readonly chefProfileSync?: ChefProfileSyncService,
    @Optional() private readonly chefLookup?: ChefLookupService,
    @Optional() private readonly dataVersion?: DataVersionService,
  ) {}

  async onModuleInit() {
    try {
      await this.redisService.delByPattern('recipes:*');
      await this.redisService.delByPattern('dietary:*');
      console.log('[RecipeService] All recipe/dietary caches flushed on startup');
    } catch (e) {
      console.warn('[RecipeService] Could not flush recipe caches on startup:', e?.message);
    }

    try {
      await this.recipeModel.updateMany(
        { $or: [{ stickerId: '' }, { sponsorId: '' }] },
        { $unset: { stickerId: 1, sponsorId: 1 } },
      );
    } catch (e) {
      console.warn('[RecipeService] Could not run ObjectId field cleanup:', e?.message);
    }
  }


  private processComponents(components: any[]): any[] {
    if (!Array.isArray(components) || components.length === 0) {
      throw new BadRequestException('At least one component wrapper is required');
    }

    return components.map((wrapper, wrapperIndex) => {
      const componentArray = Array.isArray(wrapper.component)
        ? wrapper.component
        : Array.isArray((wrapper as any).components)
        ? (wrapper as any).components
        : [];

      if (componentArray.length === 0) {
        throw new BadRequestException(
          `Component wrapper ${wrapperIndex} must have at least one component`
        );
      }

      return {
        prepShortDescription: wrapper.prepShortDescription,
        prepLongDescription: wrapper.prepLongDescription,
        variantTags: wrapper.variantTags || [],
        stronglyRecommended: wrapper.stronglyRecommended || false,
        choiceInstructions: wrapper.choiceInstructions,
        buttonText: wrapper.buttonText,
        component: componentArray.map((comp: any, compIndex: number) => {
          if (!comp.componentTitle || comp.componentTitle.trim() === '') {
            throw new BadRequestException(
              `Component title is required for wrapper ${wrapperIndex}, component ${compIndex}`
            );
          }

          return {
            componentTitle: comp.componentTitle,
            componentInstructions: comp.componentInstructions,
            includedInVariants: comp.includedInVariants || [],

            requiredIngredients: (comp.requiredIngredients || []).map(
              (reqIng: any, reqIndex: number) => {
                if (!reqIng.recommendedIngredient || !Types.ObjectId.isValid(reqIng.recommendedIngredient)) {
                  throw new BadRequestException(
                    `Invalid ingredient ID in wrapper ${wrapperIndex}, component ${compIndex}, required ingredient ${reqIndex}: "${reqIng.recommendedIngredient}"`
                  );
                }
                return {
                  recommendedIngredient: new Types.ObjectId(
                    reqIng.recommendedIngredient,
                  ),
                  quantity: reqIng.quantity,
                  preparation: reqIng.preparation,

                  alternativeIngredients: (
                    reqIng.alternativeIngredients || []
                  ).map((altIng: any, altIndex: number) => {
                    if (!altIng.ingredient || !Types.ObjectId.isValid(altIng.ingredient)) {
                      throw new BadRequestException(
                        `Invalid alternative ingredient ID in wrapper ${wrapperIndex}, component ${compIndex}, required ingredient ${reqIndex}, alternative ${altIndex}: "${altIng.ingredient}"`
                      );
                    }
                    return {
                      ingredient: new Types.ObjectId(altIng.ingredient),
                      inheritQuantity: altIng.inheritQuantity || false,
                      inheritPreparation: altIng.inheritPreparation || false,
                      quantity: altIng.quantity,
                      preparation: altIng.preparation,
                    };
                  }),
                };
              },
            ),

            optionalIngredients: (comp.optionalIngredients || []).map(
              (optIng: any, optIndex: number) => {
                if (!optIng.ingredient || !Types.ObjectId.isValid(optIng.ingredient)) {
                  throw new BadRequestException(
                    `Invalid optional ingredient ID in wrapper ${wrapperIndex}, component ${compIndex}, optional ingredient ${optIndex}: "${optIng.ingredient}"`
                  );
                }
                return {
                  ingredient: new Types.ObjectId(optIng.ingredient),
                  quantity: optIng.quantity,
                  preparation: optIng.preparation,
                };
              },
            ),

            componentSteps: (comp.componentSteps || []).map((step: any) => ({
              stepInstructions: step.stepInstructions,
              hackOrTipIds: (step.hackOrTipIds || [])
                .filter((id: string) => id && Types.ObjectId.isValid(id))
                .map((id: string) => new Types.ObjectId(id)),
              alwaysShow: step.alwaysShow || false,
              relevantIngredients: (step.relevantIngredients || [])
                .filter((id: string) => id && Types.ObjectId.isValid(id))
                .map((id: string) => new Types.ObjectId(id)),
            })),
          };
        }),
      };
    });
  }

  async create(
    createRecipeDto: CreateRecipeDto,
    heroImageFile?: Express.Multer.File,
  ): Promise<Recipe> {
    try {
      let heroImageUrl: string | undefined;
      let heroImage: HeroImageAsset | undefined;
      if (heroImageFile) {
        heroImage = await this.imageUploadService.uploadImageWithVariants(
          heroImageFile,
          'recipes',
        );
        heroImageUrl = heroImage.base;
      }

      const processedComponents = this.processComponents(
        createRecipeDto.components,
      );
      if (processedComponents?.length) {
        const firstWrapper = processedComponents[0] as any;
        const firstComp = Array.isArray(firstWrapper?.component)
          ? firstWrapper.component[0]
          : undefined;
        console.log('RecipeService.processedComponents count:', processedComponents.length);
        console.log('RecipeService.firstWrapper keys:', Object.keys(firstWrapper || {}));
        if (firstComp) {
          console.log('RecipeService.firstComponent keys:', Object.keys(firstComp));
        }
      }

      const validFrameworkCategories = createRecipeDto.frameworkCategories
        .filter(id => id && Types.ObjectId.isValid(id))
        .map(id => new Types.ObjectId(id));
      
      if (validFrameworkCategories.length === 0) {
        throw new BadRequestException('At least one valid framework category is required');
      }

      const validCuisines = (createRecipeDto.cuisines || [])
        .filter(id => id && Types.ObjectId.isValid(id))
        .map(id => new Types.ObjectId(id));

      const recipeData: any = {
        ...createRecipeDto,
        heroImageUrl: heroImageUrl || createRecipeDto.heroImageUrl,
        ...(heroImage ? { heroImage } : {}),
        hackOrTipIds: (createRecipeDto.hackOrTipIds || [])
          .filter(id => id && Types.ObjectId.isValid(id))
          .map(id => new Types.ObjectId(id)),
        chefIds: (createRecipeDto.chefIds || [])
          .filter(id => id && Types.ObjectId.isValid(id))
          .map(id => new Types.ObjectId(id)),
        frameworkCategories: validFrameworkCategories,
        cuisines: validCuisines,
        useLeftoversIn: (createRecipeDto.useLeftoversIn || [])
          .filter(id => id && Types.ObjectId.isValid(id))
          .map(id => new Types.ObjectId(id)),
        stickerId: createRecipeDto.stickerId && Types.ObjectId.isValid(createRecipeDto.stickerId)
          ? new Types.ObjectId(createRecipeDto.stickerId)
          : undefined,
        sponsorId: createRecipeDto.sponsorId && Types.ObjectId.isValid(createRecipeDto.sponsorId)
          ? new Types.ObjectId(createRecipeDto.sponsorId)
          : undefined,
        components: processedComponents,
      };

      const recipe = new this.recipeModel(recipeData);
      const savedRecipe = await recipe.save();

      try {
        const firstWrapper: any = (savedRecipe.components || [])[0];
        const firstComp: any = Array.isArray(firstWrapper?.component)
          ? firstWrapper.component[0]
          : undefined;
        console.log('SavedRecipe.components length:', savedRecipe.components?.length || 0);
        if (firstWrapper) {
          console.log('SavedRecipe.firstWrapper keys:', Object.keys(firstWrapper));
        }
        if (firstComp) {
          console.log('SavedRecipe.firstComponent keys:', Object.keys(firstComp));
          console.log('SavedRecipe.firstComponent requiredIngredients length:', firstComp.requiredIngredients?.length || 0);
          console.log('SavedRecipe.firstComponent optionalIngredients length:', firstComp.optionalIngredients?.length || 0);
          console.log('SavedRecipe.firstComponent componentSteps length:', firstComp.componentSteps?.length || 0);
        }
      } catch (e) {
        console.log('SavedRecipe debug logging failed:', e?.message);
      }

      await this.invalidateRecipeCaches({
        recipeId: savedRecipe._id?.toString?.() || String(savedRecipe._id),
        frameworkCategoryIds: recipeData.frameworkCategories || [],
      });

      void this.chefProfileSync?.syncChefs(recipeData.chefIds || []);

      return savedRecipe;
    } catch (error) {
      throw new BadRequestException(
        `Failed to create recipe: ${error.message}`,
      );
    }
  }

  async findSummaries(country?: string): Promise<RecipeSummary[]> {
    const normalizedCountry = normalizeCountry(country);
    const cacheKey = normalizedCountry
      ? `${this.CACHE_KEY_SUMMARIES}:country:${normalizedCountry.toLowerCase()}`
      : this.CACHE_KEY_SUMMARIES;

    try {
      const cached =
        await this.redisService.get<RecipeSummary[]>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch {
    }

    const activeRefresh = this.summaryRefreshes.get(cacheKey);
    if (activeRefresh) {
      return activeRefresh;
    }

    const refresh = this.refreshRecipeSummaries(cacheKey, normalizedCountry);
    this.summaryRefreshes.set(cacheKey, refresh);
    try {
      return await refresh;
    } finally {
      if (this.summaryRefreshes.get(cacheKey) === refresh) {
        this.summaryRefreshes.delete(cacheKey);
      }
    }
  }

  private async refreshRecipeSummaries(
    cacheKey: string,
    country?: string,
  ): Promise<RecipeSummary[]> {
    const lockKey = `${cacheKey}:lock`;
    const lockToken = randomUUID();
    const lockTtlSeconds = 15;
    let hasLock = false;

    try {
      hasLock = await this.redisService.setIfAbsent(
        lockKey,
        lockToken,
        lockTtlSeconds,
      );
    } catch {
      return this.loadAndCacheRecipeSummaries(cacheKey, country);
    }

    if (!hasLock) {
      const deadline = Date.now() + 16_000;
      while (Date.now() < deadline) {
        await this.delay(250);
        try {
          const cached =
            await this.redisService.get<RecipeSummary[]>(cacheKey);
          if (cached) {
            return cached;
          }
          hasLock = await this.redisService.setIfAbsent(
            lockKey,
            lockToken,
            lockTtlSeconds,
          );
          if (hasLock) {
            break;
          }
        } catch {
          return this.loadAndCacheRecipeSummaries(cacheKey, country);
        }
      }
    }

    try {
      return await this.loadAndCacheRecipeSummaries(cacheKey, country);
    } finally {
      if (hasLock) {
        try {
          await this.redisService.releaseLock(lockKey, lockToken);
        } catch {
        }
      }
    }
  }

  private async loadAndCacheRecipeSummaries(
    cacheKey: string,
    country?: string,
  ): Promise<RecipeSummary[]> {
    const matchQuery = await this.publicRecipeMatch(
      country ? { countries: country } : {},
    );

    const generationAtStart = await this.getRecipeCacheGeneration();

    try {
      const recipes = await this.recipeModel
        .find(matchQuery)
        .select(
          '_id title heroImageUrl heroImage order frameworkCategories cuisines ' +
            'stickerId components.variantTags ' +
            'components.component.requiredIngredients.recommendedIngredient ' +
            'components.component.requiredIngredients.alternativeIngredients.ingredient',
        )
        .populate('stickerId', 'imageUrl')
        .sort({ order: 1 })
        .lean()
        .exec();
      const summaries = recipes.map((recipe) =>
        this.mapRecipeSummary(recipe),
      );

      await this.setRecipeCacheIfCurrent(cacheKey, summaries, generationAtStart);
      return summaries;
    } catch (error) {
      throw new BadRequestException(
        `Failed to fetch recipe summaries: ${error.message}`,
      );
    }
  }

  private mapRecipeSummary(recipe: any): RecipeSummary {
    const categoryIds: string[] = (recipe.frameworkCategories || [])
      .map((value: unknown) => this.summaryId(value))
      .filter((value: string) => Boolean(value));
    const cuisineIds: string[] = (recipe.cuisines || [])
      .map((value: unknown) => this.summaryId(value))
      .filter((value: string) => Boolean(value));
    const variantTags = new Set<string>();
    const unsubstitutableIngredientIds = new Set<string>();

    for (const wrapper of recipe.components || []) {
      for (const tag of wrapper.variantTags || []) {
        if (typeof tag === 'string' && tag.trim()) {
          variantTags.add(tag.trim());
        }
      }
      for (const component of wrapper.component || []) {
        for (const required of component.requiredIngredients || []) {
          if ((required.alternativeIngredients || []).length === 0) {
            const ingredientId = this.summaryId(
              required.recommendedIngredient,
            );
            if (ingredientId) {
              unsubstitutableIngredientIds.add(ingredientId);
            }
          }
        }
      }
    }

    const stickerId = this.summaryId(recipe.stickerId);
    const stickerImage =
      recipe.stickerId &&
      typeof recipe.stickerId === 'object' &&
      typeof recipe.stickerId.imageUrl === 'string'
        ? recipe.stickerId.imageUrl
        : '';

    return {
      _id: this.summaryId(recipe._id),
      title: typeof recipe.title === 'string' ? recipe.title : '',
      ...(typeof recipe.heroImageUrl === 'string' && recipe.heroImageUrl
        ? { heroImageUrl: recipe.heroImageUrl }
        : {}),
      ...(recipe.heroImage?.base
        ? { heroImage: this.summaryHeroImage(recipe.heroImage) }
        : {}),
      order: Number.isFinite(recipe.order) ? recipe.order : 0,
      frameworkCategoryIds: Array.from(new Set(categoryIds)),
      cuisineIds: Array.from(new Set(cuisineIds)),
      variantTags: Array.from(variantTags),
      ...(stickerId && stickerImage
        ? { sticker: { id: stickerId, imageUrl: stickerImage } }
        : {}),
      unsubstitutableIngredientIds: Array.from(unsubstitutableIngredientIds),
    };
  }

  private summaryHeroImage(heroImage: any): SummaryHeroImage {
    return {
      base: String(heroImage.base),
      variants:
        heroImage.variants && typeof heroImage.variants === 'object'
          ? { ...heroImage.variants }
          : {},
      width: Number.isFinite(heroImage.width) ? heroImage.width : 0,
      height: Number.isFinite(heroImage.height) ? heroImage.height : 0,
      thumbhash:
        typeof heroImage.thumbhash === 'string' ? heroImage.thumbhash : '',
    };
  }

  private summaryId(value: unknown): string {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (value instanceof Types.ObjectId) return value.toHexString();
    if (Buffer.isBuffer(value)) return value.toString('hex');
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (typeof obj.$oid === 'string') return obj.$oid;
      if (obj._id && obj._id !== value) return this.summaryId(obj._id);
    }
    const result = String(value);
    return result === '[object Object]' ? '' : result;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async publicRecipeMatch(
    extra: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const match: Record<string, unknown> = { isActive: true, ...extra };
    if (!this.chefLookup) return match;

    const publishedChefUserIds =
      await this.chefLookup.getPublishedChefUserIds();
    const andClause = Array.isArray(match.$and)
      ? [...(match.$and as unknown[])]
      : [];
    andClause.push({
      $or: [
        { chefIds: { $exists: false } },
        { chefIds: null },
        { chefIds: { $size: 0 } },
        { chefIds: { $in: publishedChefUserIds } },
      ],
    });
    match.$and = andClause;
    return match;
  }

  private async assertRecipePubliclyVisible(recipe: {
    isActive?: boolean;
    chefIds?: unknown[];
  }): Promise<void> {
    if (recipe.isActive === false) {
      throw new NotFoundException('Recipe not found');
    }
    if (!this.chefLookup) return;
    const visible = await this.chefLookup.isRecipePubliclyVisible(
      recipe.chefIds as any,
    );
    if (!visible) {
      throw new NotFoundException('Recipe not found');
    }
  }

  /**
   * Adds the attributed chef's public card. Resolved per request rather than
   * stored in the recipe cache so chef profile edits show up immediately.
   */
  private async withPublicChef(
    recipe: Recipe,
  ): Promise<Recipe & { chef: PublicRecipeChef | null }> {
    let chef: PublicRecipeChef | null = null;
    if (this.chefLookup) {
      try {
        chef = await this.chefLookup.getPublicChefForRecipe(
          (recipe as any).chefIds,
        );
      } catch (error: any) {
        console.error('Error resolving recipe chef:', error?.message);
      }
    }
    return { ...(recipe as any), chef };
  }

  private async returnCachedIfPublic(
    cacheKey: string,
    cached: Recipe | null | undefined,
  ): Promise<Recipe | null> {
    if (!cached) return null;
    try {
      await this.assertRecipePubliclyVisible(cached as any);
      return cached;
    } catch (error) {
      if (error instanceof NotFoundException) {
        await this.redisService.del(cacheKey).catch(() => undefined);
        throw error;
      }
      throw error;
    }
  }

  private async invalidateRecipeSummaryCaches(): Promise<void> {
    try {
      await this.redisService.delByPattern(`${this.CACHE_KEY_SUMMARIES}*`);
    } catch (error) {
      console.warn(
        'Failed clearing recipe summary caches:',
        error?.message,
      );
    }
  }

  private async getRecipeCacheGeneration(): Promise<number> {
    try {
      const value = await this.redisService.get<number | string>(
        this.CACHE_GENERATION_KEY,
      );
      const parsed = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    } catch {
      return 0;
    }
  }

  private async setRecipeCacheIfCurrent(
    key: string,
    value: unknown,
    generationAtStart: number,
  ): Promise<void> {
    try {
      const current = await this.getRecipeCacheGeneration();
      if (current !== generationAtStart) {
        return;
      }
      await this.redisService.set(key, value, this.CACHE_TTL);
    } catch {
     
    }
  }

 
  private async invalidateRecipeCaches(_options?: {
    recipeId?: string;
    frameworkCategoryIds?: Array<string | { toString(): string }>;
  }): Promise<void> {
    try {
      this.summaryRefreshes.clear();
      try {
        await this.redisService.incr(this.CACHE_GENERATION_KEY);
      } catch (error) {
        console.warn(
          'Failed bumping recipe cache generation:',
          error?.message,
        );
      }

      await this.redisService.delByPattern('recipes:*');
      await this.redisService.delByPattern('dietary:*');
    } catch (error) {
      console.warn(
        'Failed clearing recipe caches:',
        error?.message,
      );
    }
    await this.dataVersion?.bump('recipes');
  }

  async findAll(country?: string): Promise<Recipe[]> {
    country = normalizeCountry(country);
    const cacheKey = country
      ? `${this.CACHE_KEY_ALL}:country:${country.toLowerCase()}`
      : this.CACHE_KEY_ALL;

    try {
      const cached = await this.redisService.get<Recipe[]>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (error) {
      console.error('Error reading cached recipes, clearing cache:', error.message);
      await this.redisService.del(cacheKey);
    }

    const generationAtStart = await this.getRecipeCacheGeneration();

    try {
     
      const matchQuery = await this.publicRecipeMatch(
        country ? { countries: country } : {},
      );

      const recipes = await this.recipeModel
        .find(matchQuery)
        .populate('hackOrTipIds', 'title type shortDescription')
        .populate('chefIds', 'name email role')
        .populate('stickerId', 'title imageUrl description')
        .populate('frameworkCategories', 'name imageUrl')
        .populate('cuisines', 'title imageUrl')
        .populate('sponsorId', 'title logo logoBlackAndWhite broughtToYouBy tagline')
        .populate('useLeftoversIn', 'title heroImageUrl')
        .populate({
          path: 'components.component.requiredIngredients.recommendedIngredient',
          model: 'Ingredient',
          select: 'name averageWeight',
        })
        .populate({
          path: 'components.component.requiredIngredients.alternativeIngredients.ingredient',
          model: 'Ingredient',
          select: 'name averageWeight',
        })
        .populate({
          path: 'components.component.optionalIngredients.ingredient',
          model: 'Ingredient',
          select: 'name averageWeight',
        })
        .populate({
          path: 'components.component.componentSteps.hackOrTipIds',
          model: 'HackOrTip',
          select: 'title type shortDescription',
        })
        .populate({
          path: 'components.component.componentSteps.relevantIngredients',
          model: 'Ingredient',
          select: 'name averageWeight',
        })
        .sort({ order: 1 })
        .lean()
        .exec();

      await this.setRecipeCacheIfCurrent(cacheKey, recipes, generationAtStart);

      return recipes;
    } catch (error) {
      console.error('Error fetching recipes from database:', error);
      throw new BadRequestException(
        `Failed to fetch recipes: ${error.message}`,
      );
    }
  }

  
  async findOne(id: string): Promise<Recipe & { chef: PublicRecipeChef | null }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid recipe ID format');
    }

    const cacheKey = `${this.CACHE_KEY_SINGLE}:${id}`;
    try {
      const cached = await this.redisService.get<Recipe>(cacheKey);
      const visibleCached = await this.returnCachedIfPublic(cacheKey, cached);
      if (visibleCached) {
        return this.withPublicChef(visibleCached);
      }
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      console.error('Error reading cached recipe, clearing cache:', error.message);
      await this.redisService.del(cacheKey);
    }

    const generationAtStart = await this.getRecipeCacheGeneration();

    const recipe = await this.recipeModel
      .findById(id)
      .populate('hackOrTipIds', 'title type shortDescription')
      .populate('chefIds', 'name email role')
      .populate('stickerId', 'title imageUrl description')
      .populate('frameworkCategories', 'name imageUrl')
        .populate('cuisines', 'title imageUrl')
      .populate('sponsorId', 'title logo logoBlackAndWhite broughtToYouBy tagline')
      .populate('useLeftoversIn', 'title heroImageUrl')
      .populate({
        path: 'components.component.requiredIngredients.recommendedIngredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.requiredIngredients.alternativeIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.optionalIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.componentSteps.hackOrTipIds',
        model: 'HackOrTip',
        select: 'title type shortDescription',
      })
      .populate({
        path: 'components.component.componentSteps.relevantIngredients',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .lean()
      .exec();

    if (!recipe) {
      throw new NotFoundException(`Recipe with ID ${id} not found`);
    }

    await this.assertRecipePubliclyVisible(recipe as any);

    await this.setRecipeCacheIfCurrent(cacheKey, recipe, generationAtStart);

    return this.withPublicChef(recipe);
  }


  async findBySlug(
    slug: string,
  ): Promise<Recipe & { chef: PublicRecipeChef | null }> {
    if (!slug || typeof slug !== 'string') {
      throw new BadRequestException('Slug is required');
    }

    const cacheKey = `recipes:slug:${slug}`;
    try {
      const cached = await this.redisService.get<Recipe>(cacheKey);
      const visibleCached = await this.returnCachedIfPublic(cacheKey, cached);
      if (visibleCached) {
        return this.withPublicChef(visibleCached);
      }
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      console.error('Error reading cached recipe by slug, clearing cache:', error.message);
      await this.redisService.del(cacheKey);
    }

    const generationAtStart = await this.getRecipeCacheGeneration();

    const titlePattern = slug
      .split('-')
      .map(token => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[\\s\\-]+');

    const recipe = await this.recipeModel
      .findOne(
        await this.publicRecipeMatch({
          title: { $regex: new RegExp(`^${titlePattern}$`, 'i') },
        }),
      )
      .populate('hackOrTipIds', 'title type shortDescription')
      .populate('chefIds', 'name email role')
      .populate('stickerId', 'title imageUrl description')
      .populate('frameworkCategories', 'name imageUrl')
        .populate('cuisines', 'title imageUrl')
      .populate('sponsorId', 'title logo logoBlackAndWhite broughtToYouBy tagline')
      .populate('useLeftoversIn', 'title heroImageUrl')
      .populate({
        path: 'components.component.requiredIngredients.recommendedIngredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.requiredIngredients.alternativeIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.optionalIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.componentSteps.hackOrTipIds',
        model: 'HackOrTip',
        select: 'title type shortDescription',
      })
      .populate({
        path: 'components.component.componentSteps.relevantIngredients',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .lean()
      .exec();

    if (!recipe) {
      throw new NotFoundException(`Recipe with slug "${slug}" not found`);
    }

    await this.assertRecipePubliclyVisible(recipe as any);

    await this.setRecipeCacheIfCurrent(cacheKey, recipe, generationAtStart);

    return this.withPublicChef(recipe);
  }

  async findByFrameworkCategory(categoryId: string, country?: string): Promise<Recipe[]> {
    if (!Types.ObjectId.isValid(categoryId)) {
      throw new BadRequestException('Invalid category ID format');
    }
    country = normalizeCountry(country);

    const cacheKey = country
      ? `${this.CACHE_KEY_CATEGORY}:${categoryId}:country:${country.toLowerCase()}`
      : `${this.CACHE_KEY_CATEGORY}:${categoryId}`;
    try {
      const cached = await this.redisService.get<Recipe[]>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (error) {
      console.error('Error reading cached recipes by category, clearing cache:', error.message);
      await this.redisService.del(cacheKey);
    }

    const generationAtStart = await this.getRecipeCacheGeneration();

    const matchQuery = await this.publicRecipeMatch({
      frameworkCategories: new Types.ObjectId(categoryId),
      ...(country ? { countries: country } : {}),
    });

    const recipes = await this.recipeModel
      .find(matchQuery)
      .populate('hackOrTipIds', 'title type shortDescription')
      .populate('chefIds', 'name email role')
      .populate('stickerId', 'title imageUrl description')
      .populate('frameworkCategories', 'name imageUrl')
        .populate('cuisines', 'title imageUrl')
      .populate('sponsorId', 'title logo logoBlackAndWhite broughtToYouBy tagline')
      .populate({
        path: 'components.component.requiredIngredients.recommendedIngredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.optionalIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .sort({ order: 1 })
      .lean()
      .exec();

    await this.setRecipeCacheIfCurrent(cacheKey, recipes, generationAtStart);

    return recipes;
  }

  /** Every ingredient id in the same group as `ingredientId`, itself included. */
  private async ingredientGroupIds(ingredientId: string): Promise<Types.ObjectId[]> {
    const id = new Types.ObjectId(ingredientId);
    const self = await this.ingredientModel
      .findById(id)
      .select('primaryIngredientId')
      .lean<{ primaryIngredientId?: Types.ObjectId | null }>();
    const primaryId = self?.primaryIngredientId || id;
    const members = await this.ingredientModel
      .find({ $or: [{ _id: primaryId }, { primaryIngredientId: primaryId }] })
      .select('_id')
      .lean<Array<{ _id: Types.ObjectId }>>();
    const ids = new Map<string, Types.ObjectId>([[String(id), id]]);
    members.forEach((member) => ids.set(String(member._id), member._id));
    return Array.from(ids.values());
  }

  async findByIngredient(ingredientId: string, country?: string): Promise<Recipe[]> {
    if (!Types.ObjectId.isValid(ingredientId)) {
      throw new BadRequestException('Invalid ingredient ID format');
    }
    country = normalizeCountry(country);

    const cacheKey = country
      ? `recipes:ingredient:${ingredientId}:country:${country.toLowerCase()}`
      : `recipes:ingredient:${ingredientId}`;
    try {
      const cached = await this.redisService.get<Recipe[]>(cacheKey);
      if (cached) {
        return cached;
      }
    } catch (error) {
      console.error('Error reading cached recipes by ingredient, clearing cache:', error.message);
      await this.redisService.del(cacheKey);
    }

    const generationAtStart = await this.getRecipeCacheGeneration();

    // Grouped duplicates ("Tomato" / "Tomatoes") count as one ingredient.
    const groupIds = { $in: await this.ingredientGroupIds(ingredientId) };

    const ingredientConditions = [
      { 'components.component.requiredIngredients.recommendedIngredient': groupIds },
      { 'components.component.requiredIngredients.alternativeIngredients.ingredient': groupIds },
      { 'components.component.optionalIngredients.ingredient': groupIds },
    ];

    const matchQuery = await this.publicRecipeMatch(
      country
        ? {
            $and: [{ $or: ingredientConditions }, { countries: country }],
          }
        : { $or: ingredientConditions },
    );

    const recipes = await this.recipeModel
      .find(matchQuery)
      .populate('hackOrTipIds', 'title type shortDescription')
      .populate('chefIds', 'name email role')
      .populate('stickerId', 'title imageUrl description')
      .populate('frameworkCategories', 'name imageUrl')
        .populate('cuisines', 'title imageUrl')
      .populate('sponsorId', 'title logo logoBlackAndWhite broughtToYouBy tagline')
      .populate('useLeftoversIn', 'title heroImageUrl')
      .populate({
        path: 'components.component.requiredIngredients.recommendedIngredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.requiredIngredients.alternativeIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.optionalIngredients.ingredient',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .populate({
        path: 'components.component.componentSteps.hackOrTipIds',
        model: 'HackOrTip',
        select: 'title type shortDescription',
      })
      .populate({
        path: 'components.component.componentSteps.relevantIngredients',
        model: 'Ingredient',
        select: 'name averageWeight',
      })
      .sort({ order: 1 })
      .lean()
      .exec();

    await this.setRecipeCacheIfCurrent(cacheKey, recipes, generationAtStart);

    return recipes;
  }


  async update(
    id: string,
    updateRecipeDto: UpdateRecipeDto,
    heroImageFile?: Express.Multer.File,
  ): Promise<Recipe> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid recipe ID format');
    }

    const existingRecipe = await this.recipeModel.findById(id);
    if (!existingRecipe) {
      throw new NotFoundException(`Recipe with ID ${id} not found`);
    }

    try {
      let heroImageUrl = updateRecipeDto.heroImageUrl;
      let heroImage: HeroImageAsset | undefined;
      if (heroImageFile) {
        heroImage = await this.imageUploadService.uploadImageWithVariants(
          heroImageFile,
          'recipes',
        );
        heroImageUrl = heroImage.base;

        if (existingRecipe.heroImageUrl) {
          await this.imageUploadService.deleteFile(
            existingRecipe.heroImageUrl,
          );
        }
      }

      const processedComponents = updateRecipeDto.components
        ? this.processComponents(updateRecipeDto.components)
        : undefined;

      const updateData: any = {
        ...updateRecipeDto,
      };

      delete updateData.stickerId;
      delete updateData.sponsorId;

      if (heroImageUrl) {
        updateData.heroImageUrl = heroImageUrl;
      }
      if (heroImage) {
        updateData.heroImage = heroImage;
      }

      if (updateRecipeDto.hackOrTipIds) {
        updateData.hackOrTipIds = updateRecipeDto.hackOrTipIds
          .filter(id => id && Types.ObjectId.isValid(id))
          .map((id) => new Types.ObjectId(id));
      }

      if (updateRecipeDto.chefIds) {
        updateData.chefIds = updateRecipeDto.chefIds
          .filter(id => id && Types.ObjectId.isValid(id))
          .map((id) => new Types.ObjectId(id));
      }

      if (updateRecipeDto.frameworkCategories) {
        const validCategories = updateRecipeDto.frameworkCategories
          .filter(id => id && Types.ObjectId.isValid(id))
          .map((id) => new Types.ObjectId(id));
        
        if (validCategories.length === 0) {
          throw new BadRequestException('At least one valid framework category is required');
        }
        
        updateData.frameworkCategories = validCategories;
      }

      if (updateRecipeDto.cuisines !== undefined) {
        updateData.cuisines = updateRecipeDto.cuisines
          .filter(id => id && Types.ObjectId.isValid(id))
          .map((id) => new Types.ObjectId(id));
      }

      if (updateRecipeDto.useLeftoversIn) {
        updateData.useLeftoversIn = updateRecipeDto.useLeftoversIn
          .filter(id => id && Types.ObjectId.isValid(id))
          .map((id) => new Types.ObjectId(id));
      }

      const unsetFields: Record<string, 1> = {};

      if ('stickerId' in updateRecipeDto) {
        if (updateRecipeDto.stickerId && Types.ObjectId.isValid(updateRecipeDto.stickerId)) {
          updateData.stickerId = new Types.ObjectId(updateRecipeDto.stickerId);
        } else {
          // Empty string or null means "clear the sticker"
          unsetFields.stickerId = 1;
        }
      }

      if ('sponsorId' in updateRecipeDto) {
        if (updateRecipeDto.sponsorId && Types.ObjectId.isValid(updateRecipeDto.sponsorId)) {
          updateData.sponsorId = new Types.ObjectId(updateRecipeDto.sponsorId);
        } else {
          unsetFields.sponsorId = 1;
        }
      }

      if (processedComponents) {
        updateData.components = processedComponents;
      }

      const mongoUpdate = Object.keys(unsetFields).length > 0
        ? { $set: updateData, $unset: unsetFields }
        : updateData;

      const updatedRecipe = await this.recipeModel
        .findByIdAndUpdate(id, mongoUpdate, { new: true })
        .exec();

      if (!updatedRecipe) {
        throw new NotFoundException(`Recipe with ID ${id} not found after update`);
      }

      await this.invalidateRecipeCaches({
        recipeId: id,
        frameworkCategoryIds: [
          ...(existingRecipe.frameworkCategories || []),
          ...(updatedRecipe.frameworkCategories || []),
        ],
      });

      void this.chefLookup?.invalidateRecipeChefCache(id);
      const prevChefIds = existingRecipe.chefIds || [];
      const nextChefIds = updatedRecipe.chefIds || [];
      void this.chefProfileSync?.syncChefs([...prevChefIds, ...nextChefIds]);

      return updatedRecipe;
    } catch (error) {
      throw new BadRequestException(
        `Failed to update recipe: ${error.message}`,
      );
    }
  }

  
  async remove(id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid recipe ID format');
    }

    const recipe = await this.recipeModel.findById(id);
    if (!recipe) {
      throw new NotFoundException(`Recipe with ID ${id} not found`);
    }

    if (recipe.isActive) {
      throw new ConflictException(
        'Published recipes cannot be deleted because dependent data may reference them',
      );
    }

    if (recipe.heroImageUrl) {
      await this.imageUploadService.deleteFile(recipe.heroImageUrl);
    }

    await this.recipeModel.findByIdAndDelete(id).exec();

    await this.invalidateRecipeCaches({
      recipeId: id,
      frameworkCategoryIds: recipe.frameworkCategories || [],
    });

    void this.chefLookup?.invalidateRecipeChefCache(id);
    void this.chefProfileSync?.syncChefs(recipe.chefIds || []);
  }

 
  private static readonly DIET_NAME_PATTERNS: Record<string, string[]> = {
    vegan:       ['vegan'],
    vegetarian:  ['vegetarian', 'vegetarian (lacto-ovo)'],
    dairyFree:   ['dairy-free', 'dairy free', 'lactose-free'],
    nutFree:     ['nut-free', 'nut free', 'peanut-free'],
    glutenFree:  ['gluten-free', 'gluten free'],
    diabetes:    ['diabetic-friendly', 'low-sugar', 'diabetes'],
  };

  /**
   * Ingredient ids that break the given diets. The app hides those swaps and
   * extras inside a recipe: the Vegan filter listed recipes whose defaults
   * are vegan but which offered eggs and shredded chicken (client deck,
   * 8 Dec 2026).
   */
  async getDietUnsuitableIngredientIds(params: DietParams): Promise<string[]> {
    const activeKeys = activeDietKeys(params);
    if (activeKeys.length === 0) return [];

    const cacheKey = `dietary:unsuitable-ingredients:${activeKeys.join('+')}`;
    try {
      const cached = await this.redisService.get<string[]>(cacheKey);
      if (cached) return cached;
    } catch (_) { /* ignore redis errors */ }

    const generationAtStart = await this.getRecipeCacheGeneration();
    const namePatterns = activeKeys.flatMap(k => RecipeService.DIET_NAME_PATTERNS[k] ?? []);
    const dietCategories = await this.dietCategoryModel
      .find({ name: { $in: namePatterns.map(p => new RegExp(`^${p}$`, 'i')) } })
      .select('_id')
      .lean()
      .exec();
    if (dietCategories.length === 0) return [];

    const ingredients = await this.ingredientModel.find({}).select('_id suitableDiets').lean().exec();
    const unsuitable = unsuitableIngredientIds(
      ingredients as any[],
      dietCategories.map((d: any) => d._id.toString()),
    );
    await this.setRecipeCacheIfCurrent(cacheKey, unsuitable, generationAtStart);
    return unsuitable;
  }

  async getDietaryRecommendations(params: {
    vegType?: string;
    dairyFree?: boolean;
    nutFree?: boolean;
    glutenFree?: boolean;
    hasDiabetes?: boolean;
    country?: string;
  }): Promise<any[]> {
    const { vegType, dairyFree, nutFree, glutenFree, hasDiabetes, country } = params;
    const patternMap = RecipeService.DIET_NAME_PATTERNS;

    const activeKeys: string[] = [];
    if (vegType === 'VEGAN')           activeKeys.push('vegan');
    else if (vegType === 'VEGETARIAN') activeKeys.push('vegetarian');
    if (dairyFree)   activeKeys.push('dairyFree');
    if (nutFree)     activeKeys.push('nutFree');
    if (glutenFree)  activeKeys.push('glutenFree');
    if (hasDiabetes) activeKeys.push('diabetes');

    if (activeKeys.length === 0) return [];

    const resultCacheKey = `dietary:recommendations:${activeKeys.sort().join('+')}`
      + (country ? `:country:${country.toLowerCase()}` : '');

    try {
      const cached = await this.redisService.get<any[]>(resultCacheKey);
      if (cached) return cached;
    } catch (_) { /* ignore redis errors */ }

    const generationAtStart = await this.getRecipeCacheGeneration();

    const namePatterns = activeKeys.flatMap(k => patternMap[k] ?? []);
    const dietCategories = await this.dietCategoryModel
      .find({ name: { $in: namePatterns.map(p => new RegExp(`^${p}$`, 'i')) } })
      .select('_id')
      .lean()
      .exec();

    if (dietCategories.length === 0) {
      return [];
    }

    const dietIds = new Set(dietCategories.map((d: any) => d._id.toString()));

    const ingCacheKey = `dietary:suitable-ingredients:strict:${Array.from(dietIds).sort().join('+')}`;
    let suitableIngredientIds: Set<string>;

    try {
      const cached = await this.redisService.get<string[]>(ingCacheKey);
      if (cached) {
        suitableIngredientIds = new Set(cached);
      } else {
        throw new Error('miss');
      }
    } catch (_) {
      const allIngredients = await this.ingredientModel
        .find({})
        .select('_id suitableDiets')
        .lean()
        .exec();

      suitableIngredientIds = new Set(
        allIngredients
          // Untagged ingredients fit no diet (see diet-suitability.ts).
          .filter((ing: any) => fitsDiets(ing.suitableDiets, Array.from(dietIds)))
          .map((ing: any) => ing._id.toString()),
      );

      await this.setRecipeCacheIfCurrent(
        ingCacheKey,
        Array.from(suitableIngredientIds),
        generationAtStart,
      );
    }

    const matchQuery = await this.publicRecipeMatch(
      country ? { countries: normalizeCountry(country) } : {},
    );

    const recipes = await this.recipeModel
      .find(matchQuery)
      .select(
        '_id title heroImageUrl order countries frameworkCategories stickerId ' +
        'components.component.requiredIngredients.recommendedIngredient',
      )
      .lean()
      .exec();

    const matching = recipes.filter((recipe: any) => {
      const requiredIds: string[] = [];
      for (const wrapper of (recipe.components ?? [])) {
        for (const comp of (wrapper.component ?? [])) {
          for (const ri of (comp.requiredIngredients ?? [])) {
            const id = ri.recommendedIngredient?.toString();
            if (id) requiredIds.push(id);
          }
        }
      }
      if (requiredIds.length === 0) return false; // skip skeleton/empty recipes
      return requiredIds.every(id => suitableIngredientIds.has(id));
    });

    let result = matching;
    if (result.length === 0 && country) {
      const allCountryRecipes = await this.recipeModel
        .find(await this.publicRecipeMatch())
        .select(
          '_id title heroImageUrl order countries frameworkCategories stickerId ' +
          'components.component.requiredIngredients.recommendedIngredient',
        )
        .lean()
        .exec();

      result = allCountryRecipes.filter((recipe: any) => {
        const requiredIds: string[] = [];
        for (const wrapper of (recipe.components ?? [])) {
          for (const comp of (wrapper.component ?? [])) {
            for (const ri of (comp.requiredIngredients ?? [])) {
              const id = ri.recommendedIngredient?.toString();
              if (id) requiredIds.push(id);
            }
          }
        }
        if (requiredIds.length === 0) return false;
        return requiredIds.every(id => suitableIngredientIds.has(id));
      });
    }

    const lean = result.map(({ components: _c, ...rest }: any) => rest);

    await this.setRecipeCacheIfCurrent(resultCacheKey, lean, generationAtStart);

    return lean;
  }
}