import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { parseBatch } from './event-envelope';
import { EventReceiptsRepository } from './event-receipts.repository';
import { EVENT_JOB_ATTEMPTS, EVENT_JOB_BACKOFF_MS, eventJobId, JOB, SAVERS_EVENTS_QUEUE } from './events.constants';

export const EVENT_JOB_OPTS = {
  attempts: EVENT_JOB_ATTEMPTS,
  backoff: { type: 'exponential' as const, delay: EVENT_JOB_BACKOFF_MS },
  removeOnComplete: { count: 5_000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

/**
 * Receives a batch: store every event (unique eventId) → queue the new ones → reply `{ accepted }`. Fast: no handler
 * runs in the HTTP call. A redelivered event is accepted without reprocessing; an event whose job could not be queued
 * is left out of `accepted`, so svforb sends it again.
 */
@Injectable()
export class EventsIngestService {
  private readonly logger = new Logger(EventsIngestService.name);

  constructor(
    private readonly receipts: EventReceiptsRepository,
    @InjectQueue(SAVERS_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  async ingest(body: unknown, now = new Date()): Promise<{ accepted: string[] }> {
    const { events, unusable } = parseBatch(body);
    const stored = await this.receipts.store(events, now);
    const pending = stored.filter((s) => s.status === 'PENDING').map((s) => s.eventId);
    let queued = true;
    if (pending.length) {
      try {
        await this.queue.addBulk(
          pending.map((eventId) => ({
            name: JOB.EVENT,
            data: { eventId },
            opts: { ...EVENT_JOB_OPTS, jobId: eventJobId(eventId) },
          })),
        );
      } catch (e) {
        queued = false;
        this.logger.error(
          JSON.stringify({ msg: 'savers events not queued', count: pending.length, error: (e as Error).name }),
        );
      }
    }
    const notQueued = new Set(queued ? [] : pending);
    const storedIds = new Set(stored.map((s) => s.eventId));
    const accepted = events.map((e) => e.eventId).filter((id) => storedIds.has(id) && !notQueued.has(id));
    this.logger.log(
      JSON.stringify({
        msg: 'savers events received',
        received: events.length + unusable,
        new: pending.length,
        accepted: accepted.length,
        unusable,
      }),
    );
    return { accepted };
  }
}
