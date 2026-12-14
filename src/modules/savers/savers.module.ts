import { Module } from '@nestjs/common';
import { SaversIntegrationsModule } from './integrations/savers-integrations.module';
import { SaversFeaturesModule } from './savers-features.module';

/**
 * Saveful Savers (sv1 BFF). Consumer routes `/api/savers/*` and the svforb events receiver `/api/internal/savers/events`.
 * Every route sits behind `SAVERS_ENABLED` (404 while off) and every job checks it too.
 */
@Module({
  imports: [SaversIntegrationsModule, SaversFeaturesModule],
})
export class SaversModule {}
