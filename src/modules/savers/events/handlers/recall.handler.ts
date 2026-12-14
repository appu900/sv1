import { Injectable } from '@nestjs/common';
import { firstName } from '../../common/consumer-ref';
import { SaversEventEnvelope } from '../event-envelope';
import { HandleResult, processed, SaversEventHandler, skipped } from '../event-handlers.registry';
import { COPY, PUSH_TYPE } from '../savers-copy';
import { SaversNotifier } from '../savers-notifier.service';
import { ConsumerResolver } from './consumer-resolver';
import { str } from './event-data';

/**
 * `savers.recall.issued`: push + `savers-recall` email to every affected consumer (`purchaserRefs` = purchasers and
 * gift recipients, once each). Each (recall, channel, person) is sent once; if one send fails the job retries and only
 * the missing ones go out. Unknown / deleted consumers are skipped.
 */
@Injectable()
export class RecallIssuedHandler implements SaversEventHandler {
  readonly type = 'savers.recall.issued';

  constructor(
    private readonly consumers: ConsumerResolver,
    private readonly notifier: SaversNotifier,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    const d = e.data;
    const recallId = str(d.recallId) ?? e.eventId;
    const refs = Array.isArray(d.purchaserRefs)
      ? [...new Set(d.purchaserRefs.filter((r) => typeof r === 'string'))]
      : [];
    if (!refs.length) return skipped('no purchaserRefs');
    const productName = str(d.productName) ?? 'a product';
    const businessName = str(d.businessName) ?? 'A shop';
    const reason = str(d.reason) ?? 'Food safety';
    const instructions = str(d.instructions) ?? 'Do not eat it. Return it to the shop or throw it away.';
    let reached = 0;
    for (const ref of refs) {
      const user = await this.consumers.resolve(ref);
      if (!user) continue;
      reached++;
      await this.notifier.pushOnce(`recall:${recallId}`, user.userId, {
        ...COPY.recall(productName, businessName),
        data: { type: PUSH_TYPE.RECALL, recallId },
        deepLink: 'saveful://savers/orders',
      });
      if (user.email) {
        await this.notifier.recallOnce(`recall:${recallId}`, user.userId, user.email, {
          firstName: firstName(user.name),
          productName,
          businessName,
          reason,
          instructions,
        });
      }
    }
    return reached ? processed() : skipped('no known consumers');
  }
}
