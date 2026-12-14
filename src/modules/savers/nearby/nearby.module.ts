import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversFavourite, SaversFavouriteSchema } from '../../../database/schemas/savers-favourite.schema';
import { SaversLocation, SaversLocationSchema } from '../../../database/schemas/savers-location.schema';
import { SaversPreferences, SaversPreferencesSchema } from '../../../database/schemas/savers-preferences.schema';
import { SaversEventHandlerRegistry } from '../events/event-handlers.registry';
import { SaversEventsModule } from '../events/events.module';
import { ListingPublishedHandler, ListingRestockedHandler } from './nearby.handlers';
import { NearbyCandidatesRepository } from './nearby-candidates.repository';
import { SAVERS_DISCOVERY_QUEUE } from './nearby.constants';
import { NearbyProcessor } from './nearby.processor';
import { NearbyService } from './nearby.service';
import { NotifyGate } from './notify-gate';

/** V6: discovery notifications matcher (nearby, favourite shop, back in stock, new retailer). */
@Module({
  imports: [
    SaversEventsModule,
    BullModule.registerQueue({ name: SAVERS_DISCOVERY_QUEUE }),
    MongooseModule.forFeature([
      { name: SaversPreferences.name, schema: SaversPreferencesSchema },
      { name: SaversLocation.name, schema: SaversLocationSchema },
      { name: SaversFavourite.name, schema: SaversFavouriteSchema },
    ]),
  ],
  providers: [
    NearbyCandidatesRepository,
    NotifyGate,
    NearbyService,
    NearbyProcessor,
    ListingPublishedHandler,
    ListingRestockedHandler,
  ],
  exports: [NearbyService],
})
export class SaversNearbyModule implements OnModuleInit {
  constructor(
    private readonly registry: SaversEventHandlerRegistry,
    private readonly published: ListingPublishedHandler,
    private readonly restocked: ListingRestockedHandler,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.published);
    this.registry.register(this.restocked);
  }
}
