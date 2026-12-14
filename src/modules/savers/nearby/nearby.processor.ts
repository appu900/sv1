import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SaversDiscoveryTime } from '../../../database/schemas/savers-preferences.schema';
import { SaversConfig } from '../common/savers.config';
import { DISCOVERY_JOB, SAVERS_DISCOVERY_QUEUE } from './nearby.constants';
import { ListingSignal, NearbyService } from './nearby.service';

/** Deferred discovery runs (a later lunch / dinner slot). Flag or kill switch off → nothing is sent. */
@Processor(SAVERS_DISCOVERY_QUEUE, { concurrency: 2 })
export class NearbyProcessor extends WorkerHost {
  private readonly logger = new Logger(NearbyProcessor.name);

  constructor(
    private readonly config: SaversConfig,
    private readonly nearby: NearbyService,
  ) {
    super();
  }

  async process(job: Job<{ sig: ListingSignal; slot: SaversDiscoveryTime }>): Promise<unknown> {
    if (job.name !== DISCOVERY_JOB) {
      this.logger.warn(`unknown savers discovery job ${job.name}`);
      return null;
    }
    if (!this.config.discoveryNotificationsEnabled) return 'OFF';
    return (await this.nearby.run(job.data.sig, job.data.slot)).outcome;
  }
}
