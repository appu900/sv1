import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ConfidenceLevel,
  DailyIntake,
  DailyIntakeDocument,
  DailyIntakeEntry,
  DayTotals,
  LogRefKind,
  PortionMode,
} from '../../database/schemas/nutrition/daily-intake.schema';
import {
  FoodItemDocument,
  NutritionPer100g,
  ServingOption,
} from '../../database/schemas/nutrition/food-item.schema';
import {
  CustomFoodNutrition,
  UserCustomFoodDocument,
} from '../../database/schemas/nutrition/user-custom-food.schema';
import {
  HealthProfile,
  HealthProfileDocument,
} from '../../database/schemas/nutrition/health-profile.schema';
import { User, UserDocument } from '../../database/schemas/user.auth.schema';
import { resolveTimezone, localDateISO } from '../../common/utils/timezone.util';
import { FoodItemService } from './food-item.service';
import { UserCustomFoodService } from './user-custom-food.service';
import { RecipeNutritionService } from './recipe-nutrition.service';
import {
  CreateLogEntryDto,
  EntryPortionDto,
  EntryRefDto,
  UpdateLogEntryDto,
} from './dto/log-entry.dto';
import { NutritionFactsDto } from './dto/custom-food.dto';

interface ResolvedNutrition {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sodium_mg: number;
  resolvedGrams: number;
  confidence: ConfidenceLevel;
  sourceLabel: string;
}

@Injectable()
export class NutritionService {
  private readonly logger = new Logger(NutritionService.name);

  constructor(
    @InjectModel(DailyIntake.name)
    private readonly dailyModel: Model<DailyIntakeDocument>,
    @InjectModel(HealthProfile.name)
    private readonly profileModel: Model<HealthProfileDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly foodItemService: FoodItemService,
    private readonly userCustomFoodService: UserCustomFoodService,
    private readonly recipeNutritionService: RecipeNutritionService,
  ) {}

  async logEntry(
    userId: string,
    dto: CreateLogEntryDto,
  ): Promise<{ entry: DailyIntakeEntry; daily: DailyIntakeDocument }> {
    this.validateRefDto(dto.ref);

    const date = dto.date ?? await this.todayISO(userId);
    const computed = await this.resolveNutrition(userId, dto.ref, dto.portion, dto.freeformFacts);

    const entry: any = {
      _id: new Types.ObjectId(),
      at: new Date(),
      mealSlot: dto.mealSlot ?? null,
      ref: this.buildRef(dto.ref),
      portion: this.buildPortion(dto.portion),
      computed,
    };

    const existingDaily = await this.dailyModel
      .findOne({ userId: new Types.ObjectId(userId), date })
      .select('_id')
      .lean()
      .exec();

    const setOnInsertData: any = {
      userId: new Types.ObjectId(userId),
      date,
    };
    if (!existingDaily) {
      const profileTargets = await this.getActiveTargets(userId);
      if (profileTargets) {
        setOnInsertData.targets = {
          kcal: profileTargets.kcal,
          protein_g: profileTargets.protein_g,
          carbs_g: profileTargets.carbs_g,
          fat_g: profileTargets.fat_g,
          fiber_g: profileTargets.fiber_g ?? 0,
          water_ml: profileTargets.water_ml ?? 0,
        };
      }
    }

    const daily = await this.dailyModel.findOneAndUpdate(
      { userId: new Types.ObjectId(userId), date },
      {
        $push: { entries: entry },
        $inc: {
          'totals.kcal': round(computed.kcal ?? 0),
          'totals.protein_g': round(computed.protein_g ?? 0),
          'totals.carbs_g': round(computed.carbs_g ?? 0),
          'totals.fat_g': round(computed.fat_g ?? 0),
          'totals.fiber_g': round(computed.fiber_g ?? 0),
          'totals.sodium_mg': round(computed.sodium_mg ?? 0),
        },
        $setOnInsert: setOnInsertData,
      },
      { new: true, upsert: true },
    ).exec();

    const dailyObj = daily.toObject() as DailyIntakeDocument;

    if (!this.hasCompleteTargets(dailyObj.targets)) {
      const fallbackTargets = await this.getActiveTargets(userId);
      if (fallbackTargets) {
        const prev: Record<string, number> = (dailyObj as any).targets ?? {};
        const merged = {
          kcal: (prev.kcal ?? 0) > 0 ? prev.kcal : fallbackTargets.kcal,
          protein_g: prev.protein_g ?? fallbackTargets.protein_g,
          carbs_g: prev.carbs_g ?? fallbackTargets.carbs_g,
          fat_g: prev.fat_g ?? fallbackTargets.fat_g,
          fiber_g: prev.fiber_g ?? fallbackTargets.fiber_g,
          water_ml: prev.water_ml ?? fallbackTargets.water_ml,
        };
        await this.dailyModel.updateOne({ _id: dailyObj._id }, { $set: { targets: merged } }).exec();
        dailyObj.targets = merged as any;
      }
    }

    return { entry, daily: dailyObj };
  }

  async getDaily(userId: string, date?: string): Promise<DailyIntakeDocument | null> {
    const d = date ?? await this.todayISO(userId);
    const doc = await this.dailyModel
      .findOne({ userId: new Types.ObjectId(userId), date: d })
      .lean<DailyIntakeDocument>()
      .exec();
    if (!doc) {
      return null;
    }

    if (this.hasCompleteTargets(doc.targets)) {
      return doc;
    }

    const fallbackTargets = await this.getActiveTargets(userId);
    if (!fallbackTargets) {
      return doc;
    }

    const curr = doc.targets ?? ({} as any);
    const mergedTargets = {
      kcal: (curr.kcal ?? 0) > 0 ? curr.kcal : fallbackTargets.kcal,
      protein_g: Number.isFinite(curr.protein_g) ? curr.protein_g : fallbackTargets.protein_g,
      carbs_g: Number.isFinite(curr.carbs_g) ? curr.carbs_g : fallbackTargets.carbs_g,
      fat_g: Number.isFinite(curr.fat_g) ? curr.fat_g : fallbackTargets.fat_g,
      fiber_g: Number.isFinite(curr.fiber_g) ? curr.fiber_g : fallbackTargets.fiber_g,
      water_ml: Number.isFinite(curr.water_ml) ? curr.water_ml : fallbackTargets.water_ml,
    };

    await this.dailyModel
      .updateOne({ _id: doc._id }, { $set: { targets: mergedTargets } })
      .exec();

    return {
      ...doc,
      targets: mergedTargets,
    } as DailyIntakeDocument;
  }

  async getDailyHistory(
    userId: string,
    month: string,
  ): Promise<
    {
      date: string;
      totals: DayTotals;
      targets: DailyIntakeDocument['targets'] | null;
      water_ml: number;
      dailyRecommendation: {
        recommendations: string[];
        generatedAt?: Date | null;
      } | null;
    }[]
  > {
    const [yearStr, monthStr] = month.split('-');
    const year = parseInt(yearStr, 10);
    const mon = parseInt(monthStr, 10);
    const startDate = `${month}-01`;
    const lastDay = new Date(year, mon, 0).getDate();
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;

    const docs = await this.dailyModel
      .find({
        userId: new Types.ObjectId(userId),
        date: { $gte: startDate, $lte: endDate },
      })
      .select('date totals targets waterIntake.total_ml dailyRecommendation.recommendations dailyRecommendation.generatedAt')
      .sort({ date: 1 })
      .lean()
      .exec();

    const docsByDate = new Map(
      docs.map((doc: any) => [doc.date, doc]),
    );

    const todayStr = await this.todayISO(userId);
    const todayMonth = todayStr.slice(0, 7);
    const maxDay = (month === todayMonth)
      ? Math.min(lastDay, parseInt(todayStr.slice(8, 10), 10))
      : lastDay;

    return Array.from({ length: maxDay }, (_, index) => {
      const day = String(index + 1).padStart(2, '0');
      const date = `${month}-${day}`;
      const doc: any = docsByDate.get(date);

      return {
        date,
        totals: doc?.totals ?? { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 },
        targets: doc?.targets ?? null,
        water_ml: doc?.waterIntake?.total_ml ?? 0,
        dailyRecommendation: doc?.dailyRecommendation
          ? {
              recommendations: doc.dailyRecommendation.recommendations ?? [],
              generatedAt: doc.dailyRecommendation.generatedAt ?? null,
            }
          : null,
      };
    });
  }

  async getLoggingStreak(userId: string): Promise<{
    currentStreak: number;
    longestStreak: number;
    todayLogged: boolean;
    lastLoggedDate: string | null;
    streakStartDate: string | null;
    nextMilestone: number;
  }> {
    const today = await this.todayISO(userId);
    const docs = await this.dailyModel
      .find({
        userId: new Types.ObjectId(userId),
        date: { $lte: today },
      })
      .select('date entries._id totals.kcal waterIntake.total_ml targets.kcal')
      .sort({ date: 1 })
      .lean()
      .exec();

    const loggedDates = new Set(
      docs
        .filter((doc: any) => this.isLoggedStreakDay(doc))
        .map((doc: any) => doc.date),
    );
    const sortedLoggedDates = [...loggedDates].sort();
    const todayLogged = loggedDates.has(today);
    const yesterday = addDaysISO(today, -1);
    const anchorDate = todayLogged ? today : yesterday;

    let currentStreak = 0;
    let cursor = anchorDate;
    while (loggedDates.has(cursor)) {
      currentStreak += 1;
      cursor = addDaysISO(cursor, -1);
    }

    let longestStreak = 0;
    let activeRun = 0;
    let previousDate: string | null = null;
    for (const date of sortedLoggedDates) {
      activeRun = previousDate && addDaysISO(previousDate, 1) === date
        ? activeRun + 1
        : 1;
      longestStreak = Math.max(longestStreak, activeRun);
      previousDate = date;
    }

    return {
      currentStreak,
      longestStreak,
      todayLogged,
      lastLoggedDate: sortedLoggedDates.at(-1) ?? null,
      streakStartDate: currentStreak > 0
        ? addDaysISO(anchorDate, -(currentStreak - 1))
        : null,
      nextMilestone: nextStreakMilestone(currentStreak),
    };
  }

  async deleteEntry(
    userId: string,
    entryId: string,
  ): Promise<DailyIntakeDocument> {
    if (!Types.ObjectId.isValid(entryId)) {
      throw new BadRequestException('Invalid entry ID');
    }

    const daily = await this.dailyModel
      .findOne({
        userId: new Types.ObjectId(userId),
        'entries._id': new Types.ObjectId(entryId),
      })
      .exec();

    if (!daily) {
      throw new NotFoundException('Entry not found');
    }

    const entryToRemove = (daily.entries as any[]).find(
      (e: any) => String(e._id) === entryId,
    );
    const rc = entryToRemove?.computed;

    const update: any = {
      $pull: { entries: { _id: new Types.ObjectId(entryId) } },
    };

    if (rc) {
      update.$inc = {
        'totals.kcal': -round(rc.kcal ?? 0),
        'totals.protein_g': -round(rc.protein_g ?? 0),
        'totals.carbs_g': -round(rc.carbs_g ?? 0),
        'totals.fat_g': -round(rc.fat_g ?? 0),
        'totals.fiber_g': -round(rc.fiber_g ?? 0),
        'totals.sodium_mg': -round(rc.sodium_mg ?? 0),
      };
    }

    const updated = await this.dailyModel.findOneAndUpdate(
      {
        _id: daily._id,
        'entries._id': new Types.ObjectId(entryId),
      },
      update,
      { new: true },
    ).exec();

    if (!updated) {
      throw new NotFoundException('Entry not found');
    }

    // Clamp totals to zero floor
    const t = updated.totals ?? { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sodium_mg: 0 };
    if (t.kcal < 0 || t.protein_g < 0 || t.carbs_g < 0 || t.fat_g < 0 || t.fiber_g < 0 || (t.sodium_mg ?? 0) < 0) {
      updated.totals = this.recomputeTotals(updated.entries);
      await updated.save();
    }

    return updated.toObject() as DailyIntakeDocument;
  }

  async updateEntry(
    userId: string,
    entryId: string,
    dto: UpdateLogEntryDto,
  ): Promise<{ entry: any; daily: DailyIntakeDocument }> {
    const daily = await this.dailyModel
      .findOne({
        userId: new Types.ObjectId(userId),
        'entries._id': new Types.ObjectId(entryId),
      })
      .exec();

    if (!daily) {
      throw new NotFoundException('Entry not found');
    }

    const entryIdx = (daily.entries as any[]).findIndex(
      (e: any) => String(e._id) === entryId,
    );
    if (entryIdx === -1) throw new NotFoundException('Entry not found');

    const existing = (daily.entries as any[])[entryIdx];

    if (dto.ref) {
      this.validateRefDto(dto.ref);
      const computed = await this.resolveNutrition(
        userId,
        dto.ref,
        dto.portion ?? existing.portion,
        dto.freeformFacts,
      );
      existing.ref = this.buildRef(dto.ref);
      if (dto.portion) {
        existing.portion = this.buildPortion(dto.portion);
      }
      existing.computed = computed;
    } else if (dto.portion) {
      const computed = await this.resolveNutrition(
        userId,
        existing.ref,
        dto.portion,
        undefined,
      );
      existing.portion = this.buildPortion(dto.portion);
      existing.computed = computed;
    }

    if (dto.mealSlot !== undefined) {
      existing.mealSlot = dto.mealSlot;
    }

    daily.totals = this.recomputeTotals(daily.entries);
    await daily.save();

    return {
      entry: existing.toObject ? existing.toObject() : existing,
      daily: daily.toObject() as DailyIntakeDocument,
    };
  }

  async resolveNutrition(
    userId: string,
    ref: EntryRefDto,
    portion: EntryPortionDto,
    freeformFacts?: NutritionFactsDto,
  ): Promise<ResolvedNutrition> {
    switch (ref.kind) {
      case LogRefKind.FOOD:
        return this.resolveFromFoodItem(ref.foodItemId!, portion);

      case LogRefKind.CUSTOM:
        return this.resolveFromCustomFood(userId, ref.customFoodId!, portion);

      case LogRefKind.FREEFORM:
        return this.resolveFromFreeform(ref.freeformText!, freeformFacts);

      case LogRefKind.RECIPE:
        return this.resolveFromRecipe(ref.recipeId!, portion);

      case LogRefKind.USER_RECIPE:
        return this.resolveFromRecipe(ref.userRecipeId ?? ref.recipeId!, portion);

      default:
        throw new BadRequestException(`Unknown ref kind: ${ref.kind}`);
    }
  }


  private async resolveFromRecipe(
    recipeId: string,
    portion: EntryPortionDto,
  ): Promise<ResolvedNutrition> {
    const [nutrition, recipeTitle] = await Promise.all([
      this.recipeNutritionService.getOrCompute(recipeId),
      this.recipeNutritionService.getRecipeTitle(recipeId),
    ]);
    const ps = nutrition.perServing;
    const servings = portion.mode === PortionMode.SERVING || portion.mode === PortionMode.COUNT
      ? (portion.servings ?? 1)
      : portion.mode === PortionMode.GRAMS && nutrition.servingGrams > 0
        ? (portion.grams ?? nutrition.servingGrams) / nutrition.servingGrams
        : 1;

    return {
      kcal: round(ps.kcal * servings),
      protein_g: round(ps.protein_g * servings),
      carbs_g: round(ps.carbs_g * servings),
      fat_g: round(ps.fat_g * servings),
      fiber_g: round(ps.fiber_g * servings),
      sodium_mg: round((ps.sodium_mg ?? 0) * servings),
      resolvedGrams: round((nutrition.servingGrams ?? 0) * servings),
      confidence: nutrition.confidence === 'high'
        ? ConfidenceLevel.VERIFIED
        : ConfidenceLevel.ESTIMATED,
      sourceLabel: recipeTitle,
    };
  }

  private async resolveFromFoodItem(
    foodItemId: string,
    portion: EntryPortionDto,
  ): Promise<ResolvedNutrition> {
    const food: FoodItemDocument = await this.foodItemService.findById(foodItemId);
    const grams = this.resolvePortionToGrams(
      portion,
      food.servingOptions ?? [],
      food.gramsPerMl ?? null,
    );

    return {
      ...this.scaleNutrition(food.per100g, grams),
      resolvedGrams: round(grams),
      confidence: food.verified
        ? ConfidenceLevel.VERIFIED
        : ConfidenceLevel.ESTIMATED,
      sourceLabel: (food.displayName || food.canonicalName || food.source || 'catalog').slice(0, 60),
    };
  }


  private async resolveFromCustomFood(
    userId: string,
    customFoodId: string,
    portion: EntryPortionDto,
  ): Promise<ResolvedNutrition> {
    const custom: UserCustomFoodDocument =
      await this.userCustomFoodService.findOne(userId, customFoodId);

    if (custom.per100g && custom.per100g.kcal != null) {
      const grams = this.resolveCustomPortionToGrams(portion, custom);
      return {
        ...this.scaleNutrition(custom.per100g as any, grams),
        resolvedGrams: round(grams),
        confidence: ConfidenceLevel.USER_ENTERED,
        sourceLabel: custom.name || 'Custom food',
      };
    }

    if (custom.perServing && custom.perServing.kcal != null) {
      const servings = this.resolveServingsCount(portion, custom);
      return {
        ...this.scaleByServings(custom.perServing, servings),
        resolvedGrams: round((custom.servingGrams ?? 0) * servings),
        confidence: ConfidenceLevel.USER_ENTERED,
        sourceLabel: custom.name || 'Custom food',
      };
    }

    throw new BadRequestException(
      'Custom food has no nutrition data. Please update it first.',
    );
  }


  private resolveFromFreeform(
    freeformText: string,
    freeformFacts?: NutritionFactsDto,
  ): ResolvedNutrition {
    if (!freeformFacts) {
      throw new BadRequestException(
        'Freeform entries require freeformFacts with at least kcal.',
      );
    }
    return {
      kcal: round(freeformFacts.kcal),
      protein_g: round(freeformFacts.protein_g ?? 0),
      carbs_g: round(freeformFacts.carbs_g ?? 0),
      fat_g: round(freeformFacts.fat_g ?? 0),
      fiber_g: round(freeformFacts.fiber_g ?? 0),
      sodium_mg: round(freeformFacts.sodium_mg ?? 0),
      resolvedGrams: 0,
      confidence: ConfidenceLevel.USER_ENTERED,
      sourceLabel: freeformText || 'Quick add',
    };
  }

  resolvePortionToGrams(
    portion: EntryPortionDto,
    servingOptions: ServingOption[],
    gramsPerMl: number | null,
  ): number {
    switch (portion.mode) {
      case PortionMode.GRAMS:
        return portion.grams ?? 0;

      case PortionMode.ML: {
        const density = gramsPerMl ?? 1.0;
        return (portion.ml ?? 0) * density;
      }

      case PortionMode.SERVING: {
        const opt = this.findServingOption(portion.label, servingOptions);
        const servings = portion.servings ?? 1;
        return opt.grams * servings;
      }

      case PortionMode.COUNT: {
        const defaultOpt = this.getDefaultServing(servingOptions);
        const count = portion.servings ?? 1;
        return defaultOpt.grams * count;
      }

      default:
        throw new BadRequestException(`Unknown portion mode: ${portion.mode}`);
    }
  }

  private resolveCustomPortionToGrams(
    portion: EntryPortionDto,
    custom: UserCustomFoodDocument,
  ): number {
    switch (portion.mode) {
      case PortionMode.GRAMS:
        return portion.grams ?? 0;

      case PortionMode.SERVING:
      case PortionMode.COUNT: {
        const servings = portion.servings ?? 1;
        if (!custom.servingGrams) {
          throw new BadRequestException(
            'This custom food has no serving weight. Use grams mode or update the food.',
          );
        }
        return custom.servingGrams * servings;
      }

      case PortionMode.ML:
        throw new BadRequestException(
          'Volume portions are not supported for custom foods.',
        );

      default:
        throw new BadRequestException(`Unknown portion mode: ${portion.mode}`);
    }
  }

  private resolveServingsCount(
    portion: EntryPortionDto,
    custom: UserCustomFoodDocument,
  ): number {
    switch (portion.mode) {
      case PortionMode.SERVING:
      case PortionMode.COUNT:
        return portion.servings ?? 1;

      case PortionMode.GRAMS: {
        if (!custom.servingGrams || custom.servingGrams <= 0) {
          throw new BadRequestException(
            'Cannot convert grams to servings: serving weight unknown. Use serving mode.',
          );
        }
        return (portion.grams ?? 0) / custom.servingGrams;
      }

      case PortionMode.ML:
        throw new BadRequestException(
          'Volume portions are not supported for custom foods.',
        );

      default:
        return 1;
    }
  }

  private scaleNutrition(
    per100g: NutritionPer100g | CustomFoodNutrition,
    grams: number,
  ): Pick<ResolvedNutrition, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g' | 'fiber_g' | 'sodium_mg'> {
    const factor = grams / 100;
    return {
      kcal: round(per100g.kcal * factor),
      protein_g: round((per100g.protein_g ?? 0) * factor),
      carbs_g: round((per100g.carbs_g ?? 0) * factor),
      fat_g: round((per100g.fat_g ?? 0) * factor),
      fiber_g: round((per100g.fiber_g ?? 0) * factor),
      sodium_mg: round((per100g.sodium_mg ?? 0) * factor),
    };
  }

  private scaleByServings(
    perServing: CustomFoodNutrition,
    servings: number,
  ): Pick<ResolvedNutrition, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g' | 'fiber_g' | 'sodium_mg'> {
    return {
      kcal: round(perServing.kcal * servings),
      protein_g: round((perServing.protein_g ?? 0) * servings),
      carbs_g: round((perServing.carbs_g ?? 0) * servings),
      fat_g: round((perServing.fat_g ?? 0) * servings),
      fiber_g: round((perServing.fiber_g ?? 0) * servings),
      sodium_mg: round((perServing.sodium_mg ?? 0) * servings),
    };
  }

  private recomputeTotals(entries: DailyIntakeEntry[]): DayTotals {
    const totals: DayTotals = {
      kcal: 0,
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      fiber_g: 0,
      sodium_mg: 0,
    };
    for (const e of entries) {
      const c = e.computed;
      if (!c) continue;
      totals.kcal += c.kcal ?? 0;
      totals.protein_g += c.protein_g ?? 0;
      totals.carbs_g += c.carbs_g ?? 0;
      totals.fat_g += c.fat_g ?? 0;
      totals.fiber_g += c.fiber_g ?? 0;
      totals.sodium_mg += c.sodium_mg ?? 0;
    }
    totals.kcal = round(totals.kcal);
    totals.protein_g = round(totals.protein_g);
    totals.carbs_g = round(totals.carbs_g);
    totals.fat_g = round(totals.fat_g);
    totals.fiber_g = round(totals.fiber_g);
    totals.sodium_mg = round(totals.sodium_mg);
    return totals;
  }


  private findServingOption(
    label: string | undefined | null,
    options: ServingOption[],
  ): ServingOption {
    if (!options.length) {
      throw new BadRequestException(
        'This food has no serving options. Use grams or count mode.',
      );
    }
    if (label) {
      const match = options.find(
        (o) => o.label.toLowerCase() === label.toLowerCase(),
      );
      if (match) return match;
    }
    return this.getDefaultServing(options);
  }

  private getDefaultServing(options: ServingOption[]): ServingOption {
    if (!options.length) {
      throw new BadRequestException(
        'This food has no serving options. Use grams mode.',
      );
    }
    return options.find((o) => o.isDefault) ?? options[0];
  }

  private validateRefDto(ref: EntryRefDto): void {
    switch (ref.kind) {
      case LogRefKind.FOOD:
        if (!ref.foodItemId)
          throw new BadRequestException('foodItemId is required for food entries');
        break;
      case LogRefKind.CUSTOM:
        if (!ref.customFoodId)
          throw new BadRequestException('customFoodId is required for custom entries');
        break;
      case LogRefKind.FREEFORM:
        if (!ref.freeformText)
          throw new BadRequestException('freeformText is required for freeform entries');
        break;
      case LogRefKind.RECIPE:
        if (!ref.recipeId)
          throw new BadRequestException('recipeId is required for recipe entries');
        break;
      case LogRefKind.USER_RECIPE:
        if (!ref.userRecipeId)
          throw new BadRequestException('userRecipeId is required for user_recipe entries');
        break;
    }
  }

  private buildRef(dto: EntryRefDto): any {
    const safeObjectId = (id: string | undefined | null): Types.ObjectId | null => {
      if (!id) return null;
      if (!Types.ObjectId.isValid(id)) {
        throw new BadRequestException(`Invalid ObjectId: ${id}`);
      }
      return new Types.ObjectId(id);
    };

    return {
      kind: dto.kind,
      foodItemId: safeObjectId(dto.foodItemId),
      customFoodId: safeObjectId(dto.customFoodId),
      recipeId: safeObjectId(dto.recipeId),
      userRecipeId: safeObjectId(dto.userRecipeId),
      freeformText: dto.freeformText ?? null,
    };
  }

  private buildPortion(dto: EntryPortionDto): any {
    return {
      mode: dto.mode,
      label: dto.label ?? null,
      servings: dto.servings ?? null,
      grams: dto.grams ?? null,
      ml: dto.ml ?? null,
    };
  }

  async getUserLocalDate(userId: string): Promise<string> {
    return this.todayISO(userId);
  }

  async getActiveTargets(userId: string): Promise<DailyIntakeDocument['targets'] | null> {
    const profile = await this.profileModel
      .findOne({ userId: new Types.ObjectId(userId), isActive: true })
      .select('targets')
      .lean()
      .exec();

    if (!profile?.targets) {
      return null;
    }

    return {
      kcal: profile.targets.kcal,
      protein_g: profile.targets.protein_g,
      carbs_g: profile.targets.carbs_g,
      fat_g: profile.targets.fat_g,
      fiber_g: profile.targets.fiber_g ?? 0,
      water_ml: profile.targets.water_ml ?? 0,
    };
  }

  private hasCompleteTargets(
    targets: DailyIntakeDocument['targets'] | null | undefined,
  ): targets is NonNullable<DailyIntakeDocument['targets']> {
    return !!targets &&
      targets.kcal > 0 &&
      [targets.protein_g, targets.carbs_g, targets.fat_g, targets.fiber_g, targets.water_ml]
        .every((value) => Number.isFinite(value));
  }

  private isLoggedStreakDay(doc: any): boolean {
    const target = doc?.targets?.kcal ?? 0;
    const actual = doc?.totals?.kcal ?? 0;
    if (target <= 0) return false;
    return actual >= target;
  }

  private async todayISO(userId: string): Promise<string> {
    const user = await this.userModel
      .findById(userId)
      .select('timezone country')
      .lean();
    const tz = resolveTimezone(user?.timezone, user?.country);
    return localDateISO(tz);
  }
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

function addDaysISO(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return value.toISOString().slice(0, 10);
}

function nextStreakMilestone(currentStreak: number): number {
  const milestones = [3, 7, 14, 30, 60, 100, 180, 365];
  return milestones.find((milestone) => milestone > currentStreak)
    ?? currentStreak + 30;
}
