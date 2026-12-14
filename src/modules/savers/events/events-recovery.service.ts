import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import { SaversConfig } from '../common/savers.config';
import { EventReceiptsRepository } from './event-receipts.repository';
import { EVENT_JOB_OPTS } from './events-ingest.service';
import {
  eventJobId,
  FAILED_JOB_ALERT_AFTER_MS,
  FAILED_JOB_ALERT_WINDOW_MS,
  JOB,
  RECOVERY_AFTER_MS,
  RECOVERY_EVERY_MS,
  RECOVERY_SCHEDULER_ID,
  SAVERS_EVENTS_QUEUE,
} from './events.constants';

/**
 * Every 5 min (BullMQ job scheduler, fixed id): events still PENDING 2 min after they arrived lost their job (Redis
 * restart, flag off while queued…) and are queued again. Never throws: one bad row is logged and skipped.
 */
@Injectable()
export class EventsRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EventsRecoveryService.name);

  constructor(
    private readonly receipts: EventReceiptsRepository,
    private readonly config: SaversConfig,
    @InjectQueue(SAVERS_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(RECOVERY_SCHEDULER_ID, { every: RECOVERY_EVERY_MS }, { name: JOB.RECOVER });
    } catch (e) {
      this.logger.warn(`savers events recovery not scheduled: ${(e as Error).name}`);
    }
  }

  async sweep(now = new Date()): Promise<{ requeued: number; failedJobs?: number }> {
    if (!this.config.enabled) return { requeued: 0 };
    const failedJobs = await this.alertFailedJobs(now);
    let requeued = 0;
    try {
      const ids = await this.receipts.stalePending(new Date(now.getTime() - RECOVERY_AFTER_MS));
      for (const eventId of ids) {
        try {
          const job = await this.queue.getJob(eventJobId(eventId));
          const state = job ? await job.getState() : null;
          if (job && state === 'failed') {
            await job.retry();
            requeued++;
          } else if (!job || state === 'completed' || state === 'unknown') {
            if (job) await job.remove();
            await this.queue.add(JOB.EVENT, { eventId }, { ...EVENT_JOB_OPTS, jobId: eventJobId(eventId) });
            requeued++;
          }
        } catch (e) {
          this.logger.warn(JSON.stringify({ msg: 'savers event requeue failed', eventId, error: (e as Error).name }));
        }
      }
    } catch (e) {
      this.logger.error(JSON.stringify({ msg: 'savers events recovery sweep failed', error: (e as Error).name }));
    }
    if (requeued)
      this.logger.warn(JSON.stringify({ msg: 'savers events requeued', requeued, alert: 'SAVERS_EVENTS_STUCK' }));
    return { requeued, failedJobs };
  }

  /**
   * V8 alert `SAVERS_EVENTS_FAILED_JOBS`: event jobs that failed more than 10 min ago (and within the last day) and are
   * still failed. Raised on every sweep (5 min) until they are retried or removed. Never throws.
   */
  async alertFailedJobs(now = new Date()): Promise<number> {
    try {
      const failed = await this.queue.getFailed(0, 499);
      const old = failed.filter((j) => {
        const at = j?.finishedOn ?? j?.timestamp ?? 0;
        return (
          j?.name === JOB.EVENT &&
          at <= now.getTime() - FAILED_JOB_ALERT_AFTER_MS &&
          at > now.getTime() - FAILED_JOB_ALERT_WINDOW_MS
        );
      }).length;
      if (old > 0) {
        this.logger.error(
          JSON.stringify({ msg: 'savers event jobs failed', failedJobs: old, alert: 'SAVERS_EVENTS_FAILED_JOBS' }),
        );
      }
      return old;
    } catch (e) {
      this.logger.warn(JSON.stringify({ msg: 'savers failed-jobs check failed', error: (e as Error).name }));
      return 0;
    }
  }
}
