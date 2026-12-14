import { Inject, Injectable } from '@nestjs/common';
import { toConsumerRef } from '../common/consumer-ref';
import { Page, toPage } from '../common/pagination';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { SvforbPaymentMethod } from '../svforb/svforb.types';

/**
 * Saved cards (Account). svforb returns the consumer's few cards as a plain array; sv1 returns them in the standard
 * page shape (one page) like every other Savers list, with only the display fields (no provider data).
 */
@Injectable()
export class PaymentMethodsService {
  constructor(@Inject(SVFORB_API) private readonly svforb: SvforbApi) {}

  async list(userId: string): Promise<Page<SvforbPaymentMethod>> {
    const cards = (await this.svforb.paymentMethods({ ref: toConsumerRef(userId) })).map((c) => ({
      id: c.id,
      brand: c.brand,
      last4: c.last4,
      expMonth: c.expMonth,
      expYear: c.expYear,
    }));
    return toPage(cards, cards.length, 1, Math.max(cards.length, 1));
  }

  remove(userId: string, paymentMethodId: string): Promise<void> {
    return this.svforb.deletePaymentMethod({ ref: toConsumerRef(userId) }, paymentMethodId);
  }
}
