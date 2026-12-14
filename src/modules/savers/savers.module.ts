import { Module } from '@nestjs/common';
import { SaversCommonModule } from './common/savers-common.module';

/**
 * Saveful Savers (sv1 BFF). Consumer routes `/api/savers/*` and the svforb events receiver `/api/internal/savers/events`.
 * Every route sits behind `SAVERS_ENABLED` (404 while off) and every job checks it too.
 */
@Module({
  imports: [SaversCommonModule],
})
export class SaversModule {}
