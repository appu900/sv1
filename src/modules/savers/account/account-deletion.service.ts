import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Queue } from 'bullmq';
import { Connection, Types } from 'mongoose';
import { SaversAccountDeletion } from '../common/account-deletion.port';
import { toConsumerRef } from '../common/consumer-ref';
import { SaversConfig } from '../common/savers.config';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import {
  ANONYMISE_FIRST_DELAY_MS,
  ANONYMISE_JOB,
  ANONYMISE_JOB_OPTS,
  anonymiseJobId,
  SAVERS_ACCOUNT_QUEUE,
} from './account.constants';

/** Collections keyed by the user that are removed outright. */
const BY_USER = [
  'savers_preferences',
  'savers_locations',
  'savers_favourites',
  'savers_savings',
  'savers_funnel_events',
];

/**
 * Account deletion (R-SEC-02, CONTRACT §C.9): before sv1 deletes the user, svforb anonymises the consumer (orders
 * kept for the business and tax, personal data removed, open orders cancelled) and sv1 removes the user's own Savers
 * documents. Deletion always goes ahead: if svforb cannot be reached (or Savers is switched off) a retry job does it
 * later. Order states keep the order (other people may still need it) but lose this user's id.
 */
@Injectable()
export class SaversAccountDeletionService implements SaversAccountDeletion {
  private readonly logger = new Logger(SaversAccountDeletionService.name);

  constructor(
    private readonly config: SaversConfig,
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    @InjectConnection() private readonly conn: Connection,
    @InjectQueue(SAVERS_ACCOUNT_QUEUE) private readonly queue: Queue,
  ) {}

  async beforeDelete(userId: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) return;
    try {
      await this.removeLocal(userId);
    } catch (e) {
      this.logger.error(JSON.stringify({ msg: 'savers local data removal failed', error: (e as Error).message }));
      await this.enqueue(userId);
      return;
    }
    if (this.config.enabled) {
      try {
        await this.anonymise(userId);
        return;
      } catch (e) {
        this.logger.warn(JSON.stringify({ msg: 'svforb anonymise failed, queued', error: (e as Error).message }));
      }
    }
    await this.enqueue(userId);
  }

  /** Both steps are safe to repeat (the job runs them again). */
  async anonymise(userId: string): Promise<void> {
    const res = await this.svforb.anonymiseConsumer({ ref: toConsumerRef(userId) });
    this.logger.log(JSON.stringify({ msg: 'savers consumer anonymised', cancelledOrders: res?.cancelledOrders ?? 0 }));
  }

  async removeLocal(userId: string): Promise<void> {
    const uid = new Types.ObjectId(userId);
    for (const name of BY_USER) await this.conn.collection(name).deleteMany({ userId: uid });
    await this.conn
      .collection('savers_order_states')
      .updateMany({ purchaserUserId: uid }, { $set: { purchaserUserId: null } });
    await this.conn
      .collection('savers_order_states')
      .updateMany({ foodRecipientUserId: uid }, { $set: { foodRecipientUserId: null } });
    await this.conn.collection('savers_deliveries').deleteMany({ key: { $regex: `:${userId}$` } });
  }

  private async enqueue(userId: string): Promise<void> {
    try {
      await this.queue.add(
        ANONYMISE_JOB,
        { userId },
        { ...ANONYMISE_JOB_OPTS, delay: ANONYMISE_FIRST_DELAY_MS, jobId: anonymiseJobId(userId) },
      );
    } catch (e) {
      // Never block the deletion; the alert tells someone to call svforb by hand.
      this.logger.error(
        JSON.stringify({
          msg: 'savers anonymise could not be queued',
          alert: 'SAVERS_ANONYMISE_FAILED',
          error: (e as Error).message,
        }),
      );
    }
  }
}
