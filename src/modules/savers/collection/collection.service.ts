import { Inject, Injectable } from '@nestjs/common';
import { toConsumerRef } from '../common/consumer-ref';
import { MealIdeasService } from '../discovery/meal-ideas.service';
import { OrderStatesRepository } from '../events/order-states.repository';
import { SAVERS_KITCHEN, SAVERS_USERS, SaversKitchen, SaversUsers } from '../integrations/ports';
import { OrderStatusCache } from '../orders/order-status-cache';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { PostCollectionResponseDto } from './collection.dto';
import { SavingsRepository } from './savings.repository';

@Injectable()
export class CollectionService {
  constructor(
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    @Inject(SAVERS_KITCHEN) private readonly kitchen: SaversKitchen,
    @Inject(SAVERS_USERS) private readonly users: SaversUsers,
    private readonly savings: SavingsRepository,
    private readonly orders: OrderStatesRepository,
    private readonly mealIdeas: MealIdeasService,
    private readonly statusCache: OrderStatusCache,
  ) {}

  /** C10 swipe → svforb redeem (R-COL-01/05). The key makes a retry return the same 200; races get svforb's 409s. */
  async collect(userId: string, orderId: string, idempotencyKey: string) {
    const res = await this.svforb.redeem({ ref: toConsumerRef(userId) }, orderId, idempotencyKey);
    await this.statusCache.invalidate(orderId);
    return res;
  }

  /**
   * C11/C14 after collection, from sv1's own records for THIS user as food recipient (so nobody sees another's).
   * Until the collected event is processed: `ready: false` (svforb confirms the order is the caller's: else its 404).
   */
  async postCollection(userId: string, orderId: string): Promise<PostCollectionResponseDto> {
    const saving = await this.savings.find(userId, orderId);
    if (!saving) {
      await this.svforb.orderStatus({ ref: toConsumerRef(userId) }, orderId); // 404 passthrough when not theirs
      return {
        ready: false,
        celebrateSavingMinor: 0,
        currency: null,
        kitchenAdded: [],
        needsManualAdd: false,
        receiptAckPending: false,
        recipes: [],
      };
    }
    const [items, state, profile] = await Promise.all([
      this.kitchen.itemsFor(userId, orderId),
      this.orders.find(orderId),
      this.users.profile(userId),
    ]);
    const receiptAckPending = state?.receiptAckRequired === true && !state.receiptAcknowledgedAt;
    const ingredientIds = items.map((i) => i.ingredientId).filter((id): id is string => !!id);
    const recipes = await this.mealIdeas.forIngredientIds(ingredientIds, profile?.country);
    return {
      ready: true,
      // A gift recipient never sees money for the gift (the price could be worked out from it).
      celebrateSavingMinor: saving.gift ? 0 : saving.savedMinor,
      currency: saving.gift ? null : saving.currency,
      kitchenAdded: items.map((i) => ({ inventoryItemId: i.inventoryItemId, name: i.name, note: i.note })),
      needsManualAdd: saving.bags > 0,
      receiptAckPending,
      recipes,
    };
  }
}
