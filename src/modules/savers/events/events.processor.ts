import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SaversConfig } from '../common/savers.config';
import { OrderStatusCache } from '../orders/order-status-cache';
import { CollectionReminderService } from './collection-reminder.service';
import { SaversEventEnvelope } from './event-envelope';
import { SaversEventHandlerRegistry } from './event-handlers.registry';
import { EventReceiptsRepository } from './event-receipts.repository';
import { EventsRecoveryService } from './events-recovery.service';
import { EVENT_LAG_ALERT_MS, EVENT_WORKER_CONCURRENCY, JOB, SAVERS_EVENTS_QUEUE } from './events.constants';

export class SaversDisabledError extends Error {
  name = 'SaversDisabledError';
}

/** Worker for the `savers-events` queue: svforb events, collection reminders, the recovery sweep. */
@Processor(SAVERS_EVENTS_QUEUE, { concurrency: EVENT_WORKER_CONCURRENCY })
export class SaversEventsProcessor extends WorkerHost {
  private readonly logger = new Logger(SaversEventsProcessor.name);

  constructor(
    private readonly config: SaversConfig,
    private readonly receipts: EventReceiptsRepository,
    private readonly registry: SaversEventHandlerRegistry,
    private readonly reminder: CollectionReminderService,
    private readonly recovery: EventsRecoveryService,
    private readonly statusCache: OrderStatusCache,
  ) {
    super();
  }

  async process(job: Job<{ eventId?: string; orderId?: string }>): Promise<unknown> {
    switch (job.name) {
      case JOB.EVENT:
        return this.processEvent(job);
      case JOB.COLLECTION_OPENING:
        // Flag off: nothing is sent (the order's state is re-checked when it fires anyway).
        return this.config.enabled && job.data.orderId ? this.reminder.fire(job.data.orderId) : 'DISABLED';
      case JOB.RECOVER:
        return this.recovery.sweep();
      default:
        this.logger.warn(`unknown savers job ${job.name}`);
        return null;
    }
  }

  /** Public for specs: run one event the way the worker does. */
  async processEvent(job: Pick<Job<{ eventId?: string }>, 'data' | 'attemptsMade' | 'opts'>): Promise<string> {
    const eventId = job.data.eventId;
    if (!eventId) return 'NO_EVENT';
    // Flag off: leave the event PENDING (the recovery sweep queues it again once Savers is back on).
    if (!this.config.enabled) throw new SaversDisabledError('SAVERS_ENABLED is false');
    const now = new Date();
    const row = await this.receipts.lease(eventId, now);
    if (!row) return 'NOT_LEASED';
    const handler = this.registry.get(row.type);
    if (!handler) {
      this.logger.warn(JSON.stringify({ msg: 'savers event of unknown type skipped', eventId, type: row.type }));
      await this.receipts.finish(eventId, 'SKIPPED', 'unknown type', new Date());
      return 'SKIPPED';
    }
    const envelope: SaversEventEnvelope = {
      eventId,
      type: row.type,
      occurredAt: row.occurredAt ? row.occurredAt.toISOString() : null,
      version: row.version,
      data: row.data ?? {},
    };
    try {
      const result = await handler.handle(envelope);
      await this.refreshStatus(envelope.data);
      await this.receipts.finish(
        eventId,
        result.status,
        result.status === 'SKIPPED' ? result.reason : null,
        new Date(),
      );
      this.checkLag(eventId, row.type, row.occurredAt ?? null);
      return result.status;
    } catch (e) {
      const err = e as Error;
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await this.receipts.fail(eventId, `${err.name}: ${err.message}`, final);
      this.logger[final ? 'error' : 'warn'](
        JSON.stringify({
          msg: 'savers event failed',
          eventId,
          type: row.type,
          attempt: job.attemptsMade + 1,
          final,
          error: err.name,
          ...(final ? { alert: 'SAVERS_EVENT_FAILED' } : {}),
        }),
      );
      throw e;
    }
  }

  /** V8 alert: occurredAt → handled above 2 min (svforb outbox behind, sv1 queue backed up, or Savers was off). */
  checkLag(eventId: string, type: string, occurredAt: Date | null, now = new Date()): number | null {
    if (!occurredAt) return null;
    const lagMs = now.getTime() - occurredAt.getTime();
    if (lagMs > EVENT_LAG_ALERT_MS) {
      this.logger.warn(
        JSON.stringify({ msg: 'savers event handled late', eventId, type, lagMs, alert: 'SAVERS_EVENT_LAG' }),
      );
    }
    return lagMs;
  }

  /** Any event about an order makes the C10 status cache (V2) stale. */
  private async refreshStatus(data: Record<string, unknown>): Promise<void> {
    const ids = [data.orderId, ...(Array.isArray(data.orderIds) ? (data.orderIds as unknown[]) : [])].filter(
      (v): v is string => typeof v === 'string',
    );
    for (const id of ids) await this.statusCache.invalidate(id);
  }
}
