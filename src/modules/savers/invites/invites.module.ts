import { Module, OnModuleInit } from '@nestjs/common';
import { SaversEventHandlerRegistry } from '../events/event-handlers.registry';
import { SaversEventsModule } from '../events/events.module';
import { SaversOrdersModule } from '../orders/orders.module';
import { GiftReminderHandler, GiftUpdatedHandler } from './gift.handlers';
import { InvitesController } from './invites.controller';
import { InvitesService } from './invites.service';

/** V5: nominee and gift links, and the gift pushes to the purchaser. */
@Module({
  imports: [SaversEventsModule, SaversOrdersModule],
  controllers: [InvitesController],
  providers: [InvitesService, GiftUpdatedHandler, GiftReminderHandler],
})
export class SaversInvitesModule implements OnModuleInit {
  constructor(
    private readonly registry: SaversEventHandlerRegistry,
    private readonly updated: GiftUpdatedHandler,
    private readonly reminder: GiftReminderHandler,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.updated);
    this.registry.register(this.reminder);
  }
}
