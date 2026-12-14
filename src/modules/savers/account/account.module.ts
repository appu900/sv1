import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { SAVERS_ACCOUNT_DELETION } from '../common/account-deletion.port';
import { SaversAccountDeletionService } from './account-deletion.service';
import { SAVERS_ACCOUNT_QUEUE } from './account.constants';
import { SaversAccountProcessor } from './account.processor';

/** V7: the account deletion hook, global so AuthService can inject it optionally. */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: SAVERS_ACCOUNT_QUEUE })],
  providers: [
    SaversAccountDeletionService,
    SaversAccountProcessor,
    { provide: SAVERS_ACCOUNT_DELETION, useExisting: SaversAccountDeletionService },
  ],
  exports: [SAVERS_ACCOUNT_DELETION, SaversAccountDeletionService],
})
export class SaversAccountModule {}
