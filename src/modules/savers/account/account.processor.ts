import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SaversConfig } from '../common/savers.config';
import { SaversAccountDeletionService } from './account-deletion.service';
import { ANONYMISE_JOB, SAVERS_ACCOUNT_QUEUE } from './account.constants';

/** Retries svforb anonymisation for deleted accounts. Savers off → nothing is done and the job waits for a retry. */
@Processor(SAVERS_ACCOUNT_QUEUE)
export class SaversAccountProcessor extends WorkerHost {
  private readonly logger = new Logger(SaversAccountProcessor.name);

  constructor(
    private readonly config: SaversConfig,
    private readonly deletion: SaversAccountDeletionService,
  ) {
    super();
  }

  async process(job: Job<{ userId: string }>): Promise<string> {
    if (job.name !== ANONYMISE_JOB) return 'UNKNOWN';
    try {
      if (!this.config.enabled) throw new Error('SAVERS_ENABLED is false');
      await this.deletion.removeLocal(job.data.userId);
      await this.deletion.anonymise(job.data.userId);
      return 'DONE';
    } catch (e) {
      const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (last) {
        this.logger.error(
          JSON.stringify({
            msg: 'savers anonymise gave up',
            alert: 'SAVERS_ANONYMISE_FAILED',
            jobId: job.id,
            error: (e as Error).message,
          }),
        );
      }
      throw e;
    }
  }
}
