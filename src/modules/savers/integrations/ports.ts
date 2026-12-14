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

export const SAVERS_PUSH = Symbol('SAVERS_PUSH');
export const SAVERS_EMAIL = Symbol('SAVERS_EMAIL');

export interface SaversPushMessage {
  title: string;
  body: string;
  /** `data.type` (e.g. `savers_order_paid`), `orderId`… all strings (FCM data). */
  data: Record<string, string>;
  /** e.g. `saveful://savers/orders/{orderId}` */
  deepLink: string;
}

export interface SaversPush {
  /** `NotificationService.sendToUser`. `NO_DEVICES` when the user has no active push token (not an error). */
  send(userId: string, message: SaversPushMessage): Promise<'SENT' | 'NO_DEVICES'>;
  /**
   * V6 fan-out: one message to many users (≤ 500 per call) through NotificationService.send (one notification
   * document, its own token fan-out queue). `NO_DEVICES` when none of them has an active push token.
   */
  sendMany(userIds: string[], message: SaversPushMessage): Promise<'SENT' | 'NO_DEVICES'>;
}

/** R-ORD-10 receipt, pre-formatted for the template (amounts and times already in the shop's currency/timezone). */
export interface SaversReceiptEmail {
  firstName: string | null;
  reference: string;
  businessName: string;
  abn: string | null;
  siteName: string;
  collectionWindow: string;
  lines: Array<{ label: string; amount: string }>;
  total: string;
  saving: string | null;
  /** "Includes GST of $1.09" or "GST not applicable". */
  gstLine: string;
  orderUrl: string;
}

export interface SaversRecallEmail {
  firstName: string | null;
  productName: string;
  businessName: string;
  reason: string;
  instructions: string;
}

export interface SaversEmail {
  /** Queued through sv1's EmailQueueService (BullMQ `email` queue, its own retries). */
  receipt(email: string, data: SaversReceiptEmail): Promise<void>;
  recall(email: string, data: SaversRecallEmail): Promise<void>;
}

export const SAVERS_KITCHEN = Symbol('SAVERS_KITCHEN');

export interface KitchenLine {
  lineId: string;
  name: string;
  quantity: number;
  /** Bags get one "check contents" item; items are matched to an ingredient. */
  isBag: boolean;
  ingredient: IngredientMatch | null;
  expiresAt: Date | null;
  /** 'entered' (use-by printed on the pack) | 'estimated' (best-before). */
  expiryBasis: 'entered' | 'estimated' | null;
  storageLocation: 'pantry' | 'fridge';
  note: string | null;
}

export interface KitchenAdded {
  inventoryItemId: string;
  lineId: string;
  name: string;
  ingredientId: string | null;
  /** false when an earlier delivery already added it (replay). */
  created: boolean;
}

export interface SaversKitchen {
  /** Adds each line to the user's My Kitchen once per (user, order, line); replays add nothing. */
  addLines(userId: string, country: string | null, orderId: string, lines: KitchenLine[]): Promise<KitchenAdded[]>;
  /** Items this order added for this user (post-collection screen). */
  itemsFor(
    userId: string,
    orderId: string,
  ): Promise<Array<{ inventoryItemId: string; name: string; ingredientId: string | null; note: string | null }>>;
}

// ---- V7: cooking savings from Track (My Savings `cooking`) ----

export const SAVERS_COOKING = Symbol('SAVERS_COOKING');

export interface CookingSavings {
  /** Money saved by cooking, in minor units of the user's own currency. */
  potentialSavedMinor: number;
  /** Meals cooked (logged with Make). */
  meals: number;
}

export interface SaversCooking {
  /**
   * The Track figures as the existing analytics service computes them: `since` null → lifetime totals
   * (`AnalyticsService.getUserStats`); a date → the same food-saved-event-log sum Track uses for its 30-day view.
   */
  summary(userId: string, since: Date | null): Promise<CookingSavings>;
}
