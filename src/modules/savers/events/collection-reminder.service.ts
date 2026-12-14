import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { SAVERS_USERS, SaversUsers } from '../integrations/ports';
import { collectionOpeningJobId, JOB, SAVERS_DEEP_LINK, SAVERS_EVENTS_QUEUE } from './events.constants';
import { OrderStatesRepository } from './order-states.repository';
import { COPY, PUSH_TYPE } from './savers-copy';
import { formatTime } from './savers-format';
import { SaversNotifier } from './savers-notifier.service';

/** "Collection opening soon" fires this long before the window opens (SPEC §9). */
export const OPENING_LEAD_MS = 15 * 60_000;
/** Not worth a separate push when the order was paid less than this before the reminder time. */
const MIN_SCHEDULE_AHEAD_MS = 60_000;

/** Delayed BullMQ job per order, jobId `savers-open-{orderId}`; removed on cancel / full refund / no-show. */
@Injectable()
export class CollectionReminderService {
  private readonly logger = new Logger(CollectionReminderService.name);

  constructor(
    @InjectQueue(SAVERS_EVENTS_QUEUE) private readonly queue: Queue,
    private readonly orders: OrderStatesRepository,
    private readonly notifier: SaversNotifier,
    @Inject(SAVERS_USERS) private readonly users: SaversUsers,
  ) {}

  /** Idempotent: the fixed jobId makes a second schedule for the same order a no-op. */
  async schedule(orderId: string, collectionStart: Date, now = Date.now()): Promise<boolean> {
    const delay = collectionStart.getTime() - OPENING_LEAD_MS - now;
    if (delay < MIN_SCHEDULE_AHEAD_MS) return false;
    await this.queue.add(
      JOB.COLLECTION_OPENING,
      { orderId },
      {
        jobId: collectionOpeningJobId(orderId),
        delay,
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    );
    return true;
  }

  async cancel(orderId: string): Promise<void> {
    await this.queue.remove(collectionOpeningJobId(orderId));
  }

  /** Runs at collectionStart − 15 min. Re-checks sv1's order state: only a still-paid order gets the push. */
  async fire(orderId: string, now = new Date()): Promise<'SENT' | 'SKIPPED'> {
    const order = await this.orders.find(orderId);
    if (!order || order.state !== 'PAID' || !order.purchaserUserId || !order.collectionStart) return 'SKIPPED';
    if (order.collectionStart.getTime() <= now.getTime()) return 'SKIPPED';
    const userId = order.purchaserUserId.toString();
    if (!(await this.users.profile(userId))) return 'SKIPPED';
    const tz = order.siteTimezone ?? 'Australia/Melbourne';
    const copy = COPY.collectionOpening(order.siteName, formatTime(order.collectionStart, tz));
    await this.notifier.pushOnce(`order:${orderId}:opening`, userId, {
      ...copy,
      data: { type: PUSH_TYPE.COLLECTION_OPENING, orderId },
      deepLink: SAVERS_DEEP_LINK.order(orderId),
    });
    this.logger.log(JSON.stringify({ msg: 'savers collection reminder sent', orderId }));
    return 'SENT';
  }
}
