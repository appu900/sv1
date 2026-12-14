import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  INGREDIENT_MATCHER,
  IngredientMatcher,
  KitchenAdded,
  KitchenLine,
  SAVERS_KITCHEN,
  SaversKitchen,
} from '../integrations/ports';
import { EventLine } from '../events/handlers/event-data';
import { OrderStatesRepository } from '../events/order-states.repository';
import { toKitchenLine } from './kitchen-lines';

/** My Kitchen auto-add for a collected order (R-PST-01): match names, then one idempotent write per line. */
@Injectable()
export class SaversKitchenService {
  private readonly logger = new Logger(SaversKitchenService.name);

  constructor(
    @Inject(INGREDIENT_MATCHER) private readonly matcher: IngredientMatcher,
    @Inject(SAVERS_KITCHEN) private readonly kitchen: SaversKitchen,
    private readonly orders: OrderStatesRepository,
  ) {}

  /**
   * Once per order: after `kitchenAddedAt` is set, a retried or redelivered event adds nothing, so an item the person
   * has since deleted from My Kitchen does not come back. A crash between the write and the mark only repeats the
   * (idempotent) upserts.
   */
  async addOrder(userId: string, country: string | null, orderId: string, lines: EventLine[]): Promise<KitchenAdded[]> {
    if ((await this.orders.find(orderId))?.kitchenAddedAt) return [];
    const kitchenLines: KitchenLine[] = [];
    for (const l of lines) {
      const match = l.kind === 'BAG' ? null : await this.matcher.match(l.name);
      kitchenLines.push(toKitchenLine(l, match));
    }
    const added = await this.kitchen.addLines(userId, country, orderId, kitchenLines);
    await this.orders.setKitchenAdded(orderId, new Date());
    this.logger.log(
      JSON.stringify({
        msg: 'savers kitchen add',
        orderId,
        lines: lines.length,
        created: added.filter((a) => a.created).length,
      }),
    );
    return added;
  }
}
