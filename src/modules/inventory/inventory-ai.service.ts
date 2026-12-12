import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import OpenAI from 'openai';
import {
  Ingredient,
  IngredientDocument,
} from '../../database/schemas/ingredient.schema';
import {
  UserInventoryItem,
  UserInventoryItemDocument,
  ExpiryBasis,
  StorageLocation,
  WasteType,
} from '../../database/schemas/user-inventory.schema';
import { normaliseWasteType } from './waste-types';
import { withoutExcluded, withoutPastDate } from './suggestion-filters';
import { Recipe, RecipeDocument } from '../../database/schemas/recipe.schema';
import { RedisService } from '../../redis/redis.service';
import { AIInteractionService } from '../ai-interaction/ai-interaction.service';
import { isOpenAiServiceError, toAiUnavailable } from '../../common/utils/openai-error.util';
import {
  AIFeatureKey,
  AIResultType,
} from '../../database/schemas/ai-interaction-event.schema';
import { normalizeCountry } from '../../utils/countries.util';
import {
  chunkLines,
  fallbackItem,
  linesToTranscript,
  ShoppingLine,
} from './shopping-list-parse';


export interface ParsedVoiceItem {
  ingredientId?: string;
  name: string;
  quantity: number;
  unit: string;
  storageLocation: StorageLocation;
  expiryDays: number;
  expiresAt?: string;
  expiryBasis?: ExpiryBasis;
  confidence: number; 
}

export interface MealSuggestion {
  recipe: any;
  matchedIngredients: string[];
  missingIngredients: string[];
  matchPercentage: number;
  expiringIngredientsUsed: string[];
  aiReason?: string;
}

export interface WasteClassification {
  wasteType: WasteType;
  confidence: number;
  disposalTip: string;
}

@Injectable()
export class InventoryAiService {
  private readonly logger = new Logger(InventoryAiService.name);
  private readonly openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });
  private readonly CACHE_PREFIX = 'inventory-ai';

  constructor(
    @InjectModel(Ingredient.name)
    private ingredientModel: Model<IngredientDocument>,
    @InjectModel(UserInventoryItem.name)
    private inventoryModel: Model<UserInventoryItemDocument>,
    @InjectModel(Recipe.name)
    private recipeModel: Model<RecipeDocument>,
    private readonly redisService: RedisService,
    @Optional() private readonly aiTracker?: AIInteractionService,
  ) {}


  /**
   * Checked-off shopping-list lines as My Kitchen items. Lines go to the AI
   * in groups (in parallel) so a big shop never overflows its answer. A group
   * the AI cannot parse is still added, from the lines themselves.
   */
  async parseShoppingLines(
    lines: ShoppingLine[],
    country?: string,
    userId?: string,
  ): Promise<ParsedVoiceItem[]> {
    const groups = await Promise.all(
      chunkLines(lines).map(async (group) => {
        try {
          const parsed = await this.parseVoiceTranscript(linesToTranscript(group), country, userId);
          if (parsed.length === 0) return group.map(fallbackItem);
          return parsed.map((item, i) => ({
            ...item,
            ingredientId: item.ingredientId ?? group[i]?.ingredientId,
          }));
        } catch (error) {
          this.logger.warn(
            `Shopping-list parse failed for ${group.length} lines; adding them as written: ${(error as Error)?.message}`,
          );
          return group.map(fallbackItem);
        }
      }),
    );
    return groups.flat();
  }

  async parseVoiceTranscript(
    transcript: string,
    country?: string,
    userId?: string,
  ): Promise<ParsedVoiceItem[]> {
    this.logger.log(`Parsing voice transcript: "${transcript}"`);

    // Accounts store a code ("AU"); ingredients are tagged with the name
    // ("Australia"). Matching the raw value found no ingredients at all, so
    // nothing said or ticked was linked to one (and "Tell Savi" answered
    // "I didn't catch any ingredients").
    const ingredientFilter: any = {};
    const countryName = normalizeCountry(country);
    if (countryName) {
      ingredientFilter.countries = { $in: [countryName] };
    }
    const ingredients = await this.ingredientModel
      .find(ingredientFilter)
      .select('name aliases isPantryItem categoryId')
      .lean()
      .exec();

    const ingredientNames = ingredients.map((i) => i.name);

    const startedAt = Date.now();
    let voiceResponse: any = null;
    try {
      const response = await this.openai.chat.completions.create({
        model: 'gpt-4.1',
        messages: [
          {
            role: 'system',
            content: `You are a kitchen inventory assistant for an Indian cooking app called Saveful India.
Your job is to parse a user's voice input about groceries/ingredients they have and convert it into structured data.

RULES:
1. Extract EACH distinct ingredient mentioned.
2. Parse quantity and unit (e.g., "2 kg tomatoes" → quantity: 2, unit: "kg").
3. If no quantity is mentioned, default to 1.
4. If no unit is mentioned, default to "piece" for countable items, "pack" for packaged items.
5. Convert Hindi/regional names to English when possible (e.g., "aloo" → "Potato", "dhaniya" → "Coriander").
6. Match each ingredient to the CLOSEST name from the provided ingredient database list.
7. Determine the best storageLocation: "pantry" for dry goods (rice, dal, spices, oil), "fridge" for perishables (milk, vegetables, fruits), "freezer" for frozen items (frozen peas, ice cream, meat).
8. Estimate expiryDays based on the ingredient type and storage location.
9. Set confidence (0-1) for how sure you are about the ingredient match.

KNOWN INGREDIENTS IN DATABASE:
${ingredientNames.join(', ')}

Respond ONLY with valid JSON, no markdown, no explanation.`,
          },
          {
            role: 'user',
            content: `Parse this voice input into ingredients: "${transcript}"

Return JSON:
{
  "items": [
    {
      "matchedName": "exact name from database list or best guess",
      "originalMention": "what the user actually said",
      "quantity": 2,
      "unit": "kg",
      "storageLocation": "fridge",
      "expiryDays": 7,
      "confidence": 0.95
    }
  ]
}`,
          },
        ],
        temperature: 0.1,
        max_tokens: 2000,
      });
      voiceResponse = response;

      const content = response.choices[0]?.message?.content;
      if (!content) {
        throw new Error('AI returned empty response');
      }

      let cleanContent = content.trim();
      if (cleanContent.startsWith('```')) {
        cleanContent = cleanContent
          .replace(/^```(?:json)?\n?/, '')
          .replace(/\n?```$/, '');
      }

      const parsed = JSON.parse(cleanContent);

      const results: ParsedVoiceItem[] = [];
      for (const item of parsed.items || []) {
        const matchedNameLower = item.matchedName?.toLowerCase();

        let matchedIngredient = ingredients.find(
          (i) =>
            i.name.toLowerCase() === matchedNameLower,
        );

        if (!matchedIngredient && matchedNameLower) {
          matchedIngredient = ingredients.find(
            (i) =>
              (i as any).aliases?.some(
                (alias: string) => alias.toLowerCase() === matchedNameLower,
              ),
          );
        }

        let ingredientId: string | undefined;
        let finalName = item.matchedName || item.originalMention;

        if (matchedIngredient) {
          ingredientId = (matchedIngredient as any)._id.toString();
          finalName = matchedIngredient.name;
        } else {
          const fuzzy = ingredients.find(
            (i) => {
              const nameLower = i.name.toLowerCase();
              if (
                nameLower.includes(matchedNameLower) ||
                matchedNameLower.includes(nameLower)
              ) return true;
              return (i as any).aliases?.some(
                (alias: string) => {
                  const aliasLower = alias.toLowerCase();
                  return aliasLower.includes(matchedNameLower) ||
                    matchedNameLower.includes(aliasLower);
                },
              );
            },
          );
          if (fuzzy) {
            ingredientId = (fuzzy as any)._id.toString();
            finalName = fuzzy.name;
          }
        }

        results.push({
          ingredientId,
          name: finalName,
          quantity: item.quantity || 1,
          unit: item.unit || 'piece',
          storageLocation: item.storageLocation || StorageLocation.PANTRY,
          expiryDays: item.expiryDays || 7,
          confidence: item.confidence || 0.5,
        });
      }

      this.logger.log(
        `Parsed ${results.length} items from voice transcript`,
      );
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType:
              results.length > 0 ? AIResultType.RECIPE_GENERATED : AIResultType.NO_RESULT,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'voice_parse',
              transcriptLength: transcript.length,
              parsedCount: results.length,
              country,
            },
          },
          voiceResponse,
        );
      }
      return results;
    } catch (error: any) {
      this.logger.error(
        `Voice parsing failed: ${error?.message}`,
        error?.stack,
      );
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.ERROR,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'voice_parse',
              transcriptLength: transcript.length,
              error: error?.message,
            },
          },
          voiceResponse,
        );
      }
      if (isOpenAiServiceError(error)) {
        throw toAiUnavailable(this.logger, `parseVoiceTranscript user=${userId ?? 'anon'}`, error);
      }
      throw error;
    }
  }

  async parseShoppingListPhotos(
    images: { buffer: Buffer; mimeType: string }[],
    country?: string,
    userId?: string,
  ): Promise<ParsedVoiceItem[]> {
    if (!images.length) {
      throw new Error('At least one image is required');
    }
    this.logger.log(
      `Parsing shopping-list photos for user ${userId ?? 'anon'} (images=${images.length}, country=${country ?? 'n/a'})`,
    );

    const ingredientFilter: any = {};
    const countryName = normalizeCountry(country);
    if (countryName) ingredientFilter.countries = { $in: [countryName] };
    const ingredients = await this.ingredientModel
      .find(ingredientFilter)
      .select('name aliases isPantryItem categoryId')
      .lean()
      .exec();
    const ingredientNames = ingredients.map((i) => i.name);

    const imageParts = images.map((img) => ({
      type: 'image_url' as const,
      image_url: {
        url: `data:${img.mimeType};base64,${img.buffer.toString('base64')}`,
        detail: 'high' as const,
      },
    }));

    const startedAt = Date.now();
    const scanDate = new Date();
    const scanDateIso = scanDate.toISOString().slice(0, 10);
    let aiResponse: any = null;
    try {
      const response = await this.openai.chat.completions.create({
        model: 'gpt-4.1',
        messages: [
          {
            role: 'system',
            content: `You are a kitchen inventory assistant for Saveful, a food tracking app${country ? ` (user located in ${country})` : ''}.
The user uploads 1-3 photos of their shopping — these may be grocery bags, items laid out on a counter, fridge/pantry shelves, printed/handwritten shopping lists, or shop receipts.

Your job: extract EVERY FOOD / COOKING INGREDIENT visible across ALL the photos and convert them into structured inventory entries.

STRICT RULES:
1. ONLY include edible food items, beverages, cooking oils, spices, condiments, dairy, meat, seafood, eggs, grains, legumes, produce, baked goods, and packaged food/drink products. IGNORE non-food items entirely (toiletries, cleaning supplies, pet food, plasticware, cutlery, flowers, medicines, packaging waste, hands, people, backgrounds, branding-only text, etc.).
2. If the same item appears in multiple photos (clearly the same physical unit), COUNT IT ONCE. If photos clearly show distinct packages of the same item, SUM the quantities.
3. For each item extract: quantity (number), unit (kg, g, l, ml, piece, pack, bunch, dozen, bottle, can, loaf). If the package label shows net weight/volume, use that. If no quantity is visible or inferable, default quantity=1 unit="piece" for produce / "pack" for packaged goods.
4. For receipts: read the line items — quantity is usually written as a count or weight. Skip totals, taxes, and non-food lines.
5. Match each item to the CLOSEST name from the provided ingredient database list. Translate regional/Hindi terms to English (e.g., "aloo"→"Potato", "dhaniya"→"Coriander"). If nothing matches, keep the original English name.
6. Determine storageLocation: "pantry" for dry goods, grains, oils, spices, canned goods, unopened packaged foods; "fridge" for fresh produce, dairy, eggs, opened condiments, deli items, fresh meat/seafood; "freezer" for frozen items; "other" only if genuinely unclear.
7. Today / scan date is ${scanDateIso}. If a product/package shows a real printed "best before", "use by", "expiry", or "expiration" date for that exact item, return it as expiresAt in YYYY-MM-DD format and set expiryBasis="printed_date". This is the most important expiry signal.
8. A receipt transaction date, purchase date, print date, or payment date is NOT an expiry date. Never use a receipt date as expiresAt and never set expiryDays=0 or 1 just because the receipt date is today.
9. If no real printed expiry date is visible, set expiresAt=null and estimate expiryDays dynamically from the item type, packaging, storageLocation, and whether it appears unopened/shelf-stable/fresh/frozen. For canned/tinned unopened pantry goods, use normal shelf-stable expectations rather than the receipt date.
10. confidence: 0-1, how sure you are about the identification + quantity + expiry estimate.
11. Do NOT invent items. If a photo is too blurry / unclear, skip it or return an empty array.
12. Max 40 items total.

KNOWN INGREDIENTS IN DATABASE (match to these when possible):
${ingredientNames.join(', ')}

Respond ONLY with valid JSON, no markdown, no explanation.`,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Extract food/grocery items from these ${images.length} photo(s).

Return JSON EXACTLY in this shape:
{
  "items": [
    {
      "matchedName": "exact name from database or best guess",
      "originalMention": "what you saw (e.g. 'red Amul butter 500g pack')",
      "quantity": 2,
      "unit": "pack",
      "storageLocation": "fridge",
      "expiresAt": null,
      "expiryBasis": "estimated_shelf_life",
      "expiryDays": 30,
      "confidence": 0.9
    }
  ]
}`,
              },
              ...imageParts,
            ],
          },
        ],
        temperature: 0.1,
        // Up to 40 items at ~100 tokens each; 2500 cut long receipts off mid-JSON.
        max_tokens: 6000,
        response_format: { type: 'json_object' },
      });
      aiResponse = response;

      const content = response.choices[0]?.message?.content;
      if (!content) throw new Error('AI returned empty response');

      let clean = content.trim();
      if (clean.startsWith('```')) {
        clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
      }

      let parsed: any;
      try {
        parsed = JSON.parse(clean);
      } catch {
        this.logger.error(
          `AI returned malformed JSON for photo parse: ${clean.slice(0, 200)}`,
        );
        throw new Error('AI returned malformed response');
      }

      const rawItems: any[] = Array.isArray(parsed?.items) ? parsed.items : [];
      const results: ParsedVoiceItem[] = [];
      const seen = new Set<string>();

      for (const item of rawItems.slice(0, 40)) {
        const rawName = String(item?.matchedName ?? item?.originalMention ?? '').trim();
        if (!rawName) continue;
        const matchedNameLower = rawName.toLowerCase();

        // 1. exact name match
        let matchedIngredient = ingredients.find(
          (i) => i.name.toLowerCase() === matchedNameLower,
        );
        // 2. alias match
        if (!matchedIngredient) {
          matchedIngredient = ingredients.find((i) =>
            ((i as any).aliases ?? []).some(
              (alias: string) => alias.toLowerCase() === matchedNameLower,
            ),
          );
        }
        // 3. fuzzy substring match
        if (!matchedIngredient) {
          matchedIngredient = ingredients.find((i) => {
            const n = i.name.toLowerCase();
            if (n.includes(matchedNameLower) || matchedNameLower.includes(n))
              return true;
            return ((i as any).aliases ?? []).some((alias: string) => {
              const a = alias.toLowerCase();
              return a.includes(matchedNameLower) || matchedNameLower.includes(a);
            });
          });
        }

        let ingredientId: string | undefined;
        let finalName = rawName;
        if (matchedIngredient) {
          ingredientId = (matchedIngredient as any)._id.toString();
          finalName = matchedIngredient.name;
        }

        // Dedupe by matched-ingredient or lowercase name (case photos overlap)
        const dedupeKey = ingredientId
          ? `id:${ingredientId}`
          : `nm:${finalName.toLowerCase()}`;
        if (seen.has(dedupeKey)) {
          // merge by adding quantities if units match
          const existing = results.find((r) =>
            r.ingredientId
              ? `id:${r.ingredientId}` === dedupeKey
              : `nm:${r.name.toLowerCase()}` === dedupeKey,
          );
          if (existing && existing.unit === (item?.unit || 'piece')) {
            existing.quantity += Number(item?.quantity) || 1;
          }
          continue;
        }
        seen.add(dedupeKey);

        const qty = Number(item?.quantity);
        const storage = [
          StorageLocation.PANTRY,
          StorageLocation.FRIDGE,
          StorageLocation.FREEZER,
          StorageLocation.OTHER,
        ].includes(item?.storageLocation)
          ? (item.storageLocation as StorageLocation)
          : StorageLocation.PANTRY;
        const explicitExpiryDate = this.parseExplicitExpiryDate(
          item?.expiresAt,
        );
        const parsedExpiryDays = Number(item?.expiryDays);
        if (!explicitExpiryDate && !Number.isFinite(parsedExpiryDays)) {
          continue;
        }
        const expiryDays = explicitExpiryDate
          ? this.daysBetween(scanDate, explicitExpiryDate)
          : Math.max(1, Math.min(1825, Math.floor(parsedExpiryDays)));

        results.push({
          ingredientId,
          name: finalName,
          quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
          unit: typeof item?.unit === 'string' && item.unit.trim() ? item.unit.trim().slice(0, 20) : 'piece',
          storageLocation: storage,
          expiryDays,
          expiresAt: explicitExpiryDate?.toISOString(),
          // A date printed on the pack is a real use-by date; the rest are estimates.
          expiryBasis: explicitExpiryDate ? ExpiryBasis.ENTERED : ExpiryBasis.ESTIMATED,
          confidence: Math.max(
            0,
            Math.min(1, Number(item?.confidence) || 0.5),
          ),
        });
      }

      this.logger.log(
        `Shopping-list photo parse: extracted ${results.length} item(s) from ${images.length} image(s)`,
      );

      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType:
              results.length > 0
                ? AIResultType.RECIPE_GENERATED
                : AIResultType.NO_RESULT,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'shopping_list_photo_parse',
              imageCount: images.length,
              parsedCount: results.length,
              country,
            },
          },
          aiResponse,
        );
      }
      return results;
    } catch (error: any) {
      this.logger.error(
        `Shopping-list photo parsing failed: ${error?.message}`,
        error?.stack,
      );
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.ERROR,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'shopping_list_photo_parse',
              imageCount: images.length,
              error: error?.message,
            },
          },
          aiResponse,
        );
      }
      throw error;
    }
  }

  private parseExplicitExpiryDate(value: unknown): Date | undefined {
    if (typeof value !== 'string' || !value.trim()) return undefined;
    const trimmed = value.trim();
    if (trimmed.toLowerCase() === 'null') return undefined;

    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    const parsedDate = dateOnlyMatch
      ? new Date(`${dateOnlyMatch[1]}-${dateOnlyMatch[2]}-${dateOnlyMatch[3]}T12:00:00.000Z`)
      : new Date(trimmed);

    return Number.isNaN(parsedDate.getTime()) ? undefined : parsedDate;
  }

  private daysBetween(from: Date, to: Date): number {
    const fromStart = new Date(from);
    fromStart.setHours(0, 0, 0, 0);
    const toStart = new Date(to);
    toStart.setHours(0, 0, 0, 0);

    return Math.max(
      0,
      Math.min(
        1825,
        Math.round((toStart.getTime() - fromStart.getTime()) / (24 * 60 * 60 * 1000)),
      ),
    );
  }

  private async matchRecipesToInventory(
    userId: string,
    country?: string,
    limit = 10,
    filterIngredientId?: string,
    excludeIngredientIds: readonly string[] = [],
    includeIngredientIds: readonly string[] = [],
  ): Promise<{
    suggestions: MealSuggestion[];
    inventoryNames: string[];
    expiringNames: string[];
    inventoryIngredientIdSet: Set<string>;
  }> {
    const kitchenItems = await this.inventoryModel
      .find({
        userId: new Types.ObjectId(userId),
        isDiscarded: false,
        ingredientId: { $exists: true, $ne: null },
      })
      .lean()
      .exec();
    const inventoryItems = withoutPastDate(
      withoutExcluded(kitchenItems, excludeIngredientIds),
      includeIngredientIds,
    );

    if (inventoryItems.length === 0) {
      return {
        suggestions: [],
        inventoryNames: [],
        expiringNames: [],
        inventoryIngredientIdSet: new Set(),
      };
    }

    const inventoryIngredientIds = inventoryItems
      .map((i) => i.ingredientId)
      .filter(Boolean);

    const inventoryIngredientIdSet = new Set<string>(
      inventoryIngredientIds.map((id) => id?.toString()).filter((id): id is string => !!id),
    );

    const inventoryNames = inventoryItems.map((i) => i.name);
    const inventoryNameByIngredientId = new Map(
      inventoryItems
        .filter((item) => item.ingredientId)
        .map((item) => [item.ingredientId!.toString(), item.name]),
    );

    const now = new Date();
    const threeDays = new Date();
    threeDays.setDate(now.getDate() + 3);
    const expiringItems = inventoryItems.filter(
      (i) => i.expiresAt && new Date(i.expiresAt) <= threeDays,
    );
    const expiringIngredientIds = new Set(
      expiringItems.map((i) => i.ingredientId?.toString()),
    );

    const recipeFilter: any = { isActive: true };
    // Recipes are tagged with country names ("Australia"); profiles and the
    // app may send a code ("AU"). Compare like with like.
    const countryName = normalizeCountry(country);
    if (countryName) {
      recipeFilter.countries = { $in: [countryName] };
    }
    if (filterIngredientId && Types.ObjectId.isValid(filterIngredientId)) {
      const oid = new Types.ObjectId(filterIngredientId);
      recipeFilter.$or = [
        { 'components.component.requiredIngredients.recommendedIngredient': oid },
        { 'components.component.requiredIngredients.alternativeIngredients.ingredient': oid },
        { 'components.component.optionalIngredients.ingredient': oid },
      ];
    }

    const recipes = await this.recipeModel
      .find(recipeFilter)
      .select(
        '_id title shortDescription heroImageUrl prepCookTime portions ' +
          'components.component.requiredIngredients.recommendedIngredient ' +
          'components.component.requiredIngredients.alternativeIngredients.ingredient',
      )
      .populate(
        'components.component.requiredIngredients.recommendedIngredient',
        'name',
      )
      .populate(
        'components.component.requiredIngredients.alternativeIngredients.ingredient',
        'name',
      )
      .lean()
      .exec();

    const scoredRecipes: MealSuggestion[] = [];

    for (const recipe of recipes) {
   
      let totalSlots = 0;
      const matchedSlotIds: string[] = [];
      const missingSlotNames: string[] = [];
      const matchedIngredientNames: string[] = [];

      for (const compWrapper of recipe.components || []) {
        for (const comp of compWrapper.component || []) {
          for (const reqIng of comp.requiredIngredients || []) {
            const recId =
              reqIng.recommendedIngredient?._id?.toString() ||
              reqIng.recommendedIngredient?.toString();

            const recName =
              typeof reqIng.recommendedIngredient === 'object'
                ? (reqIng.recommendedIngredient as any)?.name
                : undefined;

            // Check recommended ingredient first
            let slotMatched = recId && inventoryIngredientIdSet.has(recId);
            let matchedId = slotMatched ? recId : undefined;
            let matchedName = slotMatched ? recName : undefined;

            // If not matched, check any alternative
            if (!slotMatched) {
              for (const alt of reqIng.alternativeIngredients || []) {
                const altId =
                  alt.ingredient?._id?.toString() ||
                  alt.ingredient?.toString();
                if (altId && inventoryIngredientIdSet.has(altId)) {
                  slotMatched = true;
                  matchedId = altId;
                  matchedName =
                    typeof alt.ingredient === 'object'
                      ? (alt.ingredient as any)?.name
                      : undefined;
                  break;
                }
              }
            }

            totalSlots += 1;
            if (slotMatched && matchedId) {
              matchedSlotIds.push(matchedId);
              if (matchedName) matchedIngredientNames.push(matchedName);
            } else {
              if (recName) missingSlotNames.push(recName);
            }
          }
        }
      }

      if (totalSlots === 0) continue;

      const matchPercentage = (matchedSlotIds.length / totalSlots) * 100;

  
      const minMatch = filterIngredientId ? 0 : 1;
      if (matchedSlotIds.length < minMatch) continue;

      const expiringUsed = matchedSlotIds.filter((id) =>
        expiringIngredientIds.has(id),
      );

      scoredRecipes.push({
        recipe: {
          _id: recipe._id,
          title: recipe.title,
          shortDescription: recipe.shortDescription,
          heroImageUrl: recipe.heroImageUrl,
          prepCookTime: recipe.prepCookTime,
          portions: recipe.portions,
        },
        matchedIngredients: matchedIngredientNames,
        missingIngredients: missingSlotNames,
        matchPercentage: Math.round(matchPercentage),
        expiringIngredientsUsed: expiringUsed.map(
          (id) => inventoryNameByIngredientId.get(id) || id,
        ),
      });
    }

    scoredRecipes.sort((a, b) => {
      const expiryDiff =
        b.expiringIngredientsUsed.length - a.expiringIngredientsUsed.length;
      if (expiryDiff !== 0) return expiryDiff;
      return b.matchPercentage - a.matchPercentage;
    });

    return {
      suggestions: scoredRecipes.slice(0, limit),
      inventoryNames,
      expiringNames: expiringItems.map((i) => i.name),
      inventoryIngredientIdSet,
    };
  }

  async getMealSuggestionsQuick(
    userId: string,
    country?: string,
    limit = 10,
    filterIngredientId?: string,
    excludeIngredientIds: readonly string[] = [],
    includeIngredientIds: readonly string[] = [],
  ): Promise<MealSuggestion[]> {
    const parsedLimit = Number(limit);
    const resolvedLimit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.floor(parsedLimit)
        : 10;
    const excludedKey = excludeIngredientIds.length ? excludeIngredientIds.join('.') : 'none';
    const includedKey = includeIngredientIds.length ? includeIngredientIds.join('.') : 'none';
    // "v2": results now leave out food past its date.
    const cacheKey = `${this.CACHE_PREFIX}:suggestions:quick:${userId}:v2:country:${country ?? 'all'}:limit:${resolvedLimit}:ing:${filterIngredientId ?? 'all'}:ex:${excludedKey}:in:${includedKey}`;

    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached) {
        this.logger.log(`Quick suggestions cache hit for user ${userId}`);
        return JSON.parse(cached);
      }
    } catch (e: any) {
      this.logger.warn('Quick suggestions cache read failed:', e?.message);
    }

    const { suggestions } = await this.matchRecipesToInventory(
      userId,
      country,
      resolvedLimit,
      filterIngredientId,
      excludeIngredientIds,
      includeIngredientIds,
    );
 
    try {
      await this.redisService.set(cacheKey, JSON.stringify(suggestions), 180);
    } catch (e: any) {
      this.logger.warn('Quick suggestions cache write failed:', e?.message);
    }

    return suggestions;
  }



  async getMealSuggestions(
    userId: string,
    country?: string,
    limit = 10,
  ): Promise<MealSuggestion[]> {
    const { suggestions, inventoryNames, expiringNames } =
      await this.matchRecipesToInventory(userId, country, limit);

    if (suggestions.length > 0 && suggestions.length <= 5) {
      try {
        const aiEnriched = await this.enrichSuggestionsWithAI(
          suggestions,
          inventoryNames,
          expiringNames,
          userId,
        );
        return aiEnriched;
      } catch (e) {
        this.logger.warn('AI enrichment failed, returning raw suggestions');
      }
    }

    return suggestions;
  }


  /**
   * Compute new recipe matches after an inventory change.
   * Compares current matches with previously cached matches to find NEW recipes.
   * Returns the new matches (if any) for notification purposes.
   */
  async getNewMatchesAfterInventoryChange(
    userId: string,
    country?: string,
  ): Promise<MealSuggestion[]> {
    const previousCacheKey = `${this.CACHE_PREFIX}:suggestions:prev-ids:${userId}`;

    // Get previously known recipe IDs
    let previousRecipeIds: Set<string> = new Set();
    try {
      const cached = await this.redisService.get(previousCacheKey);
      if (cached) {
        previousRecipeIds = new Set(JSON.parse(cached));
      }
    } catch (e) {
      // No previous data — all current matches will be considered "new"
    }

    const { suggestions } = await this.matchRecipesToInventory(
      userId,
      country,
      20, // cast wider net
    );

    const currentRecipeIds = suggestions.map((s) => s.recipe._id.toString());

    // Store current IDs for next comparison (TTL: 24 hours)
    try {
      await this.redisService.set(
        previousCacheKey,
        JSON.stringify(currentRecipeIds),
        86400,
      );
    } catch (e: any) {
      this.logger.warn('Failed to cache previous recipe IDs:', e?.message);
    }

    // Invalidate the quick suggestions cache so next fetch gets fresh data
    try {
      await this.redisService.delByPattern(
        `${this.CACHE_PREFIX}:suggestions:quick:${userId}*`,
      );
    } catch (e) {
      // non-critical
    }

    // If no previous data, don't spam notifications for all matches
    if (previousRecipeIds.size === 0) {
      return [];
    }

    // Find recipes that are NEW (not in the previous set)
    const newMatches = suggestions.filter(
      (s) => !previousRecipeIds.has(s.recipe._id.toString()),
    );

    // Only return high-quality new matches (≥60% match)
    return newMatches.filter((s) => s.matchPercentage >= 60);
  }

  private async enrichSuggestionsWithAI(
    suggestions: MealSuggestion[],
    inventoryNames: string[],
    expiringNames: string[],
    userId?: string,
  ): Promise<MealSuggestion[]> {
    const startedAt = Date.now();
    const response = await this.openai.chat.completions.create({
      model: 'gpt-4.1',
      messages: [
        {
          role: 'system',
          content: `You are a helpful Indian cooking assistant. Given recipe suggestions matched from a user's pantry, provide a SHORT reason (1 sentence) for why each recipe is a good choice right now. Consider expiring ingredients that should be used first.`,
        },
        {
          role: 'user',
          content: `User has these ingredients: ${inventoryNames.join(', ')}
Expiring soon: ${expiringNames.length > 0 ? expiringNames.join(', ') : 'none'}

Recipe suggestions:
${suggestions.map((s, i) => `${i + 1}. "${s.recipe.title}" — ${s.matchPercentage}% match, uses ${s.matchedIngredients.length} of user's ingredients${s.expiringIngredientsUsed.length > 0 ? `, uses expiring: ${s.expiringIngredientsUsed.join(', ')}` : ''}`).join('\n')}

Return JSON array of reasons:
{ "reasons": ["reason for recipe 1", "reason for recipe 2", ...] }`,
        },
      ],
      temperature: 0.3,
      max_tokens: 500,
    });

    try {
      let content = response.choices[0]?.message?.content?.trim() || '';
      if (content.startsWith('```')) {
        content = content
          .replace(/^```(?:json)?\n?/, '')
          .replace(/\n?```$/, '');
      }
      const parsed = JSON.parse(content);
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.RECIPE_GENERATED,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'enrich_meal_suggestions',
              suggestionCount: suggestions.length,
            },
          },
          response,
        );
      }
      return suggestions.map((s, i) => ({
        ...s,
        aiReason: parsed.reasons?.[i] || undefined,
      }));
    } catch {
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.PARTIAL,
            latencyMs: Date.now() - startedAt,
            metadata: { action: 'enrich_meal_suggestions', parseFailure: true },
          },
          response,
        );
      }
      return suggestions;
    }
  }


  /**
   * Which bin an item belongs in. Always answers with one of the current
   * bins (food organics, general waste, recycling); anything else the model
   * returns falls back to general waste.
   */
  async classifyWaste(
    ingredientName: string,
    packaging?: string,
    userId?: string,
  ): Promise<WasteClassification> {
    const raw = await this.classifyWasteRaw(ingredientName, packaging, userId);
    const wasteType = normaliseWasteType(raw?.wasteType) ?? WasteType.GENERAL_WASTE;
    const confidence = Number(raw?.confidence);
    return {
      wasteType,
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5,
      disposalTip: typeof raw?.disposalTip === 'string' ? raw.disposalTip : '',
    };
  }

  private async classifyWasteRaw(
    ingredientName: string,
    packaging?: string,
    userId?: string,
  ): Promise<WasteClassification> {
    const rulesResult = this.classifyByRules(ingredientName, packaging);
    if (rulesResult) return rulesResult;

    const startedAt = Date.now();
    let wasteResponse: any = null;
    try {
      const response = await this.openai.chat.completions.create({
        model: 'gpt-4.1',
        messages: [
          {
            role: 'system',
            content: `You are a waste segregation assistant for households.
Classify kitchen waste into one of these bins:
- "food_organics": Food organics / green bin — food and garden scraps (vegetable peels, fruit scraps, leftover food, eggshells, tea leaves, coffee grounds); can usually be composted
- "recycling": Recycling — clean packaging (plastic containers, foil, cardboard, glass jars, paper, cans)
- "general_waste": General waste — everything else, including soft plastics and items needing special disposal (cooking oil in bulk, batteries, medicines, chemical cleaners)

IMPORTANT:
- For meat/fish scraps, always mention wrapping in paper before binning to reduce odours and keep critters out. Never recommend plastic wrapping.
- For fruit and vegetables, remind users that slightly soft, spotted, wilted or overripe produce may still be perfectly good for soups, smoothies or stir-fries.
- Use Australian English spelling (e.g. "odour" not "odor", "colour" not "color", "organise" not "organize", "centre" not "center").

Respond in JSON only: { "wasteType": "...", "confidence": 0.95, "disposalTip": "short tip" }`,
          },
          {
            role: 'user',
            content: `Classify waste: "${ingredientName}"${packaging ? ` in ${packaging} packaging` : ''}`,
          },
        ],
        temperature: 0.1,
        max_tokens: 200,
      });
      wasteResponse = response;

      let content = response.choices[0]?.message?.content?.trim() || '';
      if (content.startsWith('```')) {
        content = content
          .replace(/^```(?:json)?\n?/, '')
          .replace(/\n?```$/, '');
      }
      const parsed = JSON.parse(content);
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.RECIPE_GENERATED,
            latencyMs: Date.now() - startedAt,
            metadata: { action: 'classify_waste', ingredientName, packaging },
          },
          wasteResponse,
        );
      }
      return parsed;
    } catch (error: any) {
      this.logger.error(`Waste classification failed: ${error?.message}`);
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.ERROR,
            latencyMs: Date.now() - startedAt,
            metadata: { action: 'classify_waste', ingredientName, error: error?.message },
          },
          wasteResponse,
        );
      }
      return {
        wasteType: WasteType.FOOD_ORGANICS,
        confidence: 0.3,
        disposalTip:
          'When unsure, food scraps generally go in your food organics / green bin. Compost if possible!',
      };
    }
  }

  private classifyByRules(
    name: string,
    packaging?: string,
  ): WasteClassification | null {
    const lower = name.toLowerCase();

    const wetKeywords = [
      'vegetable', 'fruit', 'peel', 'leaf', 'leaves', 'leftover',
      'rice', 'roti', 'chapati', 'dal', 'curry', 'sabzi', 'salad',
      'egg', 'eggshell', 'tea', 'coffee', 'flower', 'meat', 'fish',
      'chicken', 'paneer', 'curd', 'yogurt', 'bread', 'milk',
      'tomato', 'onion', 'potato', 'carrot', 'spinach', 'cabbage',
      'cauliflower', 'banana', 'apple', 'mango', 'orange', 'lemon',
      'ginger', 'garlic', 'coriander', 'mint', 'chilli', 'pepper',
      'cucumber', 'brinjal', 'okra', 'beans', 'peas',
      'lamb', 'beef', 'pork', 'mince', 'prawn', 'shrimp', 'salmon',
      'tuna', 'turkey', 'duck', 'sausage', 'bacon',
    ];

    const meatKeywords = [
      'meat', 'fish', 'chicken', 'lamb', 'beef', 'pork', 'mince',
      'prawn', 'shrimp', 'salmon', 'tuna', 'turkey', 'duck',
      'sausage', 'bacon',
    ];

    const fruitVegKeywords = [
      'vegetable', 'fruit', 'tomato', 'onion', 'potato', 'carrot',
      'spinach', 'cabbage', 'cauliflower', 'banana', 'apple', 'mango',
      'orange', 'lemon', 'cucumber', 'brinjal', 'okra', 'beans', 'peas',
      'capsicum', 'zucchini', 'avocado', 'pear', 'peach', 'berry',
      'berries', 'grape', 'kiwi', 'pineapple', 'melon', 'lettuce',
      'celery', 'broccoli', 'mushroom', 'corn', 'beetroot', 'pumpkin',
    ];

    if (wetKeywords.some((kw) => lower.includes(kw))) {
      const isMeat = meatKeywords.some((kw) => lower.includes(kw));
      const isFruitVeg = fruitVegKeywords.some((kw) => lower.includes(kw));

      if (packaging && ['plastic', 'foil', 'cardboard'].includes(packaging.toLowerCase())) {
        return {
          wasteType: WasteType.WET,
          confidence: 0.9,
          disposalTip: `The ${name} goes in wet/organic waste (green bin). Separate the ${packaging} packaging into dry waste (blue bin).`,
        };
      }

      if (isMeat) {
        return {
          wasteType: WasteType.WET,
          confidence: 0.95,
          disposalTip: `Got ${lower} scraps? Wrap them in paper before binning to keep odours down and critters out. Paper good. Plastic no thanks.`,
        };
      }

      if (isFruitVeg) {
        return {
          wasteType: WasteType.WET,
          confidence: 0.95,
          disposalTip: `${name} is organic waste — pop it in the green bin or compost it!`,
        };
      }

      return {
        wasteType: WasteType.WET,
        confidence: 0.95,
        disposalTip: `${name} is organic waste — put in wet/organic waste (green bin). Can be composted or added to your garden!`,
      };
    }

    const dryKeywords = [
      'plastic', 'packet', 'wrapper', 'foil', 'tin', 'can',
      'cardboard', 'paper', 'glass', 'jar', 'bottle', 'container',
      'tetra', 'pack', 'sachet', 'pouch',
    ];

    if (
      packaging &&
      dryKeywords.some((kw) => packaging.toLowerCase().includes(kw))
    ) {
      return {
        wasteType: WasteType.DRY,
        confidence: 0.9,
        disposalTip: `${packaging} packaging goes in dry waste (blue bin). Rinse if it had food residue.`,
      };
    }

    const hazardousKeywords = [
      'oil', 'cooking oil', 'medicine', 'battery', 'chemical',
      'cleaner', 'detergent', 'paint', 'thermometer',
    ];

    if (hazardousKeywords.some((kw) => lower === kw)) {
      return {
        wasteType: WasteType.HAZARDOUS,
        confidence: 0.85,
        disposalTip: `${name} requires special disposal. Do not pour down the drain. Check local hazardous waste collection.`,
      };
    }

    return null; 
  }

  async estimateShelfLife(
    dishName: string,
    storageLocation: string,
    dishCategory?: string,
    userId?: string,
  ): Promise<{
    shelfLifeDays: number;
    useByDate: string;
    confidence: number;
    storageTip: string;
    warningSign: string;
  }> {
    const cacheKey = `${this.CACHE_PREFIX}:shelf-life:${dishName.toLowerCase().trim()}:${storageLocation}`;

    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached) {
        if (this.aiTracker) {
          await this.aiTracker.log({
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            model: 'cache',
            promptTokens: 0,
            completionTokens: 0,
            resultType: AIResultType.RECIPE_GENERATED,
            metadata: {
              action: 'estimate_shelf_life',
              cacheHit: true,
              dishName,
              storageLocation,
            },
          });
        }
        // The estimate is cached for a week, so work the date out from today
        // each time: a cached date was up to 7 days stale.
        const hit = typeof cached === 'string' ? JSON.parse(cached) : cached;
        return {
          ...hit,
          useByDate: new Date(Date.now() + hit.shelfLifeDays * 24 * 60 * 60 * 1000).toISOString(),
        };
      }
    } catch {}

    const defaultDays: Record<string, number> = {
      pantry: 1,
      fridge: 3,
      freezer: 90,
    };

    const startedAt = Date.now();
    let shelfResponse: any = null;
    try {
      const response = await this.openai.chat.completions.create({
        model: 'gpt-4.1',
        messages: [
          {
            role: 'system',
            content: `You are a food safety expert specialising in Indian cuisine and home-cooked meals.
Given a cooked dish name and its storage location, estimate how long the leftovers will stay safe and good to eat.

GUIDELINES:
- Be specific to the dish type. Curries with gravy last longer than dry items. Rice spoils faster than dal.
- Dairy-heavy dishes (paneer, raita, kheer) spoil faster in fridge.
- Fried items (pakora, vada) lose quality fast but are safe longer.
- Freezer estimates should reflect quality, not just safety.
- Storage location: "pantry" = room temperature in Indian climate (25-35°C), "fridge" = 4°C, "freezer" = -18°C.

Respond ONLY with valid JSON, no markdown:
{
  "shelfLifeDays": <number>,
  "confidence": <0-1>,
  "storageTip": "<1-2 sentence specific tip for THIS dish in THIS storage>",
  "warningSign": "<what to look/smell for to know it has gone bad>"
}`,
          },
          {
            role: 'user',
            content: `Dish: "${dishName}"${dishCategory ? ` (Category: ${dishCategory})` : ''}
Storage: ${storageLocation}
How many days will this last?`,
          },
        ],
        temperature: 0.2,
        max_tokens: 300,
      });
      shelfResponse = response;

      let content = response.choices[0]?.message?.content?.trim() || '';
      if (content.startsWith('```')) {
        content = content
          .replace(/^```(?:json)?\n?/, '')
          .replace(/\n?```$/, '');
      }

      const parsed = JSON.parse(content);
      const days = Math.max(1, Math.round(parsed.shelfLifeDays || defaultDays[storageLocation] || 3));
      const useByDate = new Date(
        Date.now() + days * 24 * 60 * 60 * 1000,
      ).toISOString();

      const result = {
        shelfLifeDays: days,
        useByDate,
        confidence: parsed.confidence ?? 0.7,
        storageTip: parsed.storageTip || 'Store in a sealed airtight container.',
        warningSign: parsed.warningSign || 'Discard if you notice off smells, sliminess, or mould.',
      };

      try {
        await this.redisService.set(cacheKey, JSON.stringify(result), 7 * 24 * 60 * 60);
      } catch {}

      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.RECIPE_GENERATED,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'estimate_shelf_life',
              dishName,
              storageLocation,
            },
          },
          shelfResponse,
        );
      }

      return result;
    } catch (error: any) {
      this.logger.error(`Shelf-life estimation failed for "${dishName}": ${error?.message}`);
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.INVENTORY_QUERY,
            resultType: AIResultType.ERROR,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'estimate_shelf_life',
              dishName,
              error: error?.message,
            },
          },
          shelfResponse,
        );
      }
      const days = defaultDays[storageLocation] || 3;
      return {
        shelfLifeDays: days,
        useByDate: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
        confidence: 0.3,
        storageTip: 'Store in a sealed airtight container.',
        warningSign: 'Discard if you notice off smells, sliminess, or mould.',
      };
    }
  }
  async getLeftoverMakeoverIdeas(
    dishName: string,
    storageLocation?: string,
    country?: string,
    userId?: string,
  ): Promise<{
    aiEventId?: string;
    ideas: Array<{
      title: string;
      description: string;
      effort: 'easy' | 'medium';
      timeMinutes: number;
    }>;
  }> {
    const cacheKey = `${this.CACHE_PREFIX}:makeover:${dishName.toLowerCase().trim()}:${storageLocation || 'any'}`;

    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached) {
        const parsedCached = JSON.parse(cached);
        // Still log the interaction so repeat-usage shows up in analytics,
        // but mark it as a cache hit with zero tokens/cost.
        let cachedEventId: string | undefined;
        if (this.aiTracker) {
          const id = await this.aiTracker.log({
            userId: userId ?? null,
            feature: AIFeatureKey.LEFTOVER_TRANSFORM,
            model: 'cache',
            promptTokens: 0,
            completionTokens: 0,
            resultType: AIResultType.RECIPE_GENERATED,
            latencyMs: 0,
            metadata: { action: 'makeover_ideas', cacheHit: true, dishName },
          });
          cachedEventId = id ?? undefined;
        }
        return { ...parsedCached, aiEventId: cachedEventId };
      }
    } catch {}

    const startedAt = Date.now();
    let makeoverResponse: any = null;
    try {
      const response = await this.openai.chat.completions.create({
        model: 'gpt-4.1',
        messages: [
          {
            role: 'system',
            content: `You are a creative Indian home cook assistant for the Saveful India app.
Given leftover cooked food, suggest 4-5 creative and practical ways to transform it into a new meal.

RULES:
1. Suggestions must be SPECIFIC to the dish — not generic "make a wrap" advice.
2. Each idea should feel like a real transformation, not just reheating.
3. Prefer ideas that use minimal extra ingredients (things most Indian kitchens have).
4. Mix easy (5-10 min) and medium-effort (15-30 min) ideas.
5. Consider Indian kitchen staples: onion, tomato, basic spices, oil, bread/roti, rice, eggs.
6. If the storage is "freezer", include a thawing/reheating tip in the description.
${country === 'IN' ? '7. Focus on Indian cooking styles and flavour profiles.' : '7. Include a mix of Indian and international fusion ideas.'}

Respond ONLY with valid JSON:
{
  "ideas": [
    {
      "title": "Short catchy name",
      "description": "1-2 sentences on how to make it",
      "effort": "easy" or "medium",
      "timeMinutes": <number>
    }
  ]
}`,
          },
          {
            role: 'user',
            content: `I have leftover "${dishName}"${storageLocation ? ` stored in the ${storageLocation}` : ''}. What can I transform it into?`,
          },
        ],
        temperature: 0.7,
        max_tokens: 600,
      });
      makeoverResponse = response;

      let content = response.choices[0]?.message?.content?.trim() || '';
      if (content.startsWith('```')) {
        content = content
          .replace(/^```(?:json)?\n?/, '')
          .replace(/\n?```$/, '');
      }

      const parsed = JSON.parse(content);
      const result = {
        ideas: (parsed.ideas || []).slice(0, 5).map((idea: any) => ({
          title: idea.title || 'Leftover remix',
          description: idea.description || '',
          effort: idea.effort === 'medium' ? 'medium' : 'easy',
          timeMinutes: idea.timeMinutes || 15,
        })),
      };
      try {
        await this.redisService.set(cacheKey, JSON.stringify(result), 3 * 24 * 60 * 60);
      } catch {}

      let aiEventId: string | undefined;
      if (this.aiTracker) {
        const id = await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.LEFTOVER_TRANSFORM,
            resultType:
              result.ideas.length > 0
                ? AIResultType.RECIPE_GENERATED
                : AIResultType.NO_RESULT,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'makeover_ideas',
              dishName,
              storageLocation,
              country,
              ideaCount: result.ideas.length,
            },
          },
          makeoverResponse,
        );
        aiEventId = id ?? undefined;
      }

      return { ...result, aiEventId };
    } catch (error: any) {
      this.logger.error(`Makeover ideas generation failed for "${dishName}": ${error?.message}`);
      if (this.aiTracker) {
        await this.aiTracker.logFromResponse(
          {
            userId: userId ?? null,
            feature: AIFeatureKey.LEFTOVER_TRANSFORM,
            resultType: AIResultType.ERROR,
            latencyMs: Date.now() - startedAt,
            metadata: {
              action: 'makeover_ideas',
              dishName,
              error: error?.message,
            },
          },
          makeoverResponse,
        );
      }
      return {
        ideas: [
          {
            title: `${dishName} Stuffed Paratha`,
            description: `Mix leftover ${dishName} with spices, stuff into roti dough, and pan-fry until golden.`,
            effort: 'medium',
            timeMinutes: 20,
          },
          {
            title: `${dishName} Fried Rice`,
            description: `Stir-fry day-old rice with chopped ${dishName}, soy sauce, and a fried egg on top.`,
            effort: 'easy',
            timeMinutes: 10,
          },
          {
            title: `${dishName} Wrap / Roll`,
            description: `Warm a roti or tortilla, add ${dishName}, fresh onion, chutney, and roll it up.`,
            effort: 'easy',
            timeMinutes: 5,
          },
        ],
      };
    }
  }
}
