import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { SaversConfig } from '../common/savers.config';
import { FUNNEL_TZ, FunnelRollupService } from './funnel-rollup.service';

export const SAVERS_FUNNEL_QUEUE = 'savers-funnel';
export const FUNNEL_ROLLUP_JOB = 'funnel-daily';
export const FUNNEL_ROLLUP_SCHEDULER = 'savers-funnel-daily';

/** Nightly rollup at 02:15 Melbourne time (one fixed scheduler id, so every process registering it is a no-op). */
@Injectable()
export class FunnelScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(FunnelScheduler.name);

  constructor(@InjectQueue(SAVERS_FUNNEL_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        FUNNEL_ROLLUP_SCHEDULER,
        { pattern: '15 2 * * *', tz: FUNNEL_TZ },
        { name: FUNNEL_ROLLUP_JOB, opts: { removeOnComplete: { count: 30 }, removeOnFail: { count: 30 } } },
      );
    } catch (e) {
      this.logger.warn(`savers funnel scheduler not registered: ${(e as Error).message}`);
    }
  }
}

@Processor(SAVERS_FUNNEL_QUEUE)
export class FunnelProcessor extends WorkerHost {
  constructor(
    private readonly config: SaversConfig,
    private readonly rollup: FunnelRollupService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== FUNNEL_ROLLUP_JOB) return null;
    if (!this.config.enabled) return 'DISABLED';
    return this.rollup.nightly();
  }
}
