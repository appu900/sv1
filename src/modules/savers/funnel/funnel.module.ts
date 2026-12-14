import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversFunnelDaily, SaversFunnelDailySchema } from '../../../database/schemas/savers-funnel-daily.schema';
import { SaversFunnelEvent, SaversFunnelEventSchema } from '../../../database/schemas/savers-funnel-event.schema';
import { FunnelRollupService } from './funnel-rollup.service';
import { FunnelController } from './funnel.controller';
import { FunnelProcessor, FunnelScheduler, SAVERS_FUNNEL_QUEUE } from './funnel.processor';
import { FunnelService } from './funnel.service';

/** V7: funnel capture (R-RPT-13) and the nightly `savers_funnel_daily` rollup. */
@Module({
  imports: [
    BullModule.registerQueue({ name: SAVERS_FUNNEL_QUEUE }),
    MongooseModule.forFeature([
      { name: SaversFunnelEvent.name, schema: SaversFunnelEventSchema },
      { name: SaversFunnelDaily.name, schema: SaversFunnelDailySchema },
    ]),
  ],
  controllers: [FunnelController],
  providers: [FunnelService, FunnelRollupService, FunnelScheduler, FunnelProcessor],
  exports: [FunnelService, FunnelRollupService],
})
export class SaversFunnelModule {}
