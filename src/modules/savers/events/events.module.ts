import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversDelivery, SaversDeliverySchema } from '../../../database/schemas/savers-delivery.schema';
import { SaversEventReceipt, SaversEventReceiptSchema } from '../../../database/schemas/savers-event-receipt.schema';
import { SaversOrderStateDoc, SaversOrderStateSchema } from '../../../database/schemas/savers-order-state.schema';
import { SaversOrdersModule } from '../orders/orders.module';
import { SaversFunnelModule } from '../funnel/funnel.module';
import { CollectionReminderService } from './collection-reminder.service';
import { DeliveriesService } from './deliveries.service';
import { SaversEventHandlerRegistry } from './event-handlers.registry';
import { EventReceiptsRepository } from './event-receipts.repository';
import { SaversEventsController } from './events.controller';
import { SAVERS_EVENTS_QUEUE } from './events.constants';
import { SaversEventsHmacGuard } from './events-hmac.guard';
import { EventsIngestService } from './events-ingest.service';
import { SaversEventsProcessor } from './events.processor';
import { EventsRecoveryService } from './events-recovery.service';
import { ConsumerResolver } from './handlers/consumer-resolver';
import {
  OrderCancelledHandler,
  OrderNoShowHandler,
  OrderPaidHandler,
  OrderRefundedHandler,
} from './handlers/order-events.handlers';
import { RecallIssuedHandler } from './handlers/recall.handler';
import { OrderLifecycleHooks } from './order-hooks';
import { OrderStatesRepository } from './order-states.repository';
import { SaversNotifier } from './savers-notifier.service';

/**
 * V3 events receiver (CONTRACT §F/§H). Exports the registry, notifier and order state so later features (V4 collection,
 * V5 gifts/issues, V6 listings) register their own handlers.
 */
@Module({
  imports: [
    SaversOrdersModule,
    SaversFunnelModule,
    BullModule.registerQueue({ name: SAVERS_EVENTS_QUEUE }),
    MongooseModule.forFeature([
      { name: SaversEventReceipt.name, schema: SaversEventReceiptSchema },
      { name: SaversOrderStateDoc.name, schema: SaversOrderStateSchema },
      { name: SaversDelivery.name, schema: SaversDeliverySchema },
    ]),
  ],
  controllers: [SaversEventsController],
  providers: [
    SaversEventsHmacGuard,
    EventsIngestService,
    EventReceiptsRepository,
    SaversEventHandlerRegistry,
    SaversEventsProcessor,
    EventsRecoveryService,
    DeliveriesService,
    SaversNotifier,
    OrderStatesRepository,
    CollectionReminderService,
    ConsumerResolver,
    OrderPaidHandler,
    OrderNoShowHandler,
    OrderCancelledHandler,
    OrderRefundedHandler,
    RecallIssuedHandler,
    OrderLifecycleHooks,
  ],
  exports: [
    SaversEventHandlerRegistry,
    SaversNotifier,
    OrderStatesRepository,
    ConsumerResolver,
    CollectionReminderService,
    OrderLifecycleHooks,
  ],
})
export class SaversEventsModule implements OnModuleInit {
  constructor(
    private readonly registry: SaversEventHandlerRegistry,
    private readonly paid: OrderPaidHandler,
    private readonly noShow: OrderNoShowHandler,
    private readonly cancelled: OrderCancelledHandler,
    private readonly refunded: OrderRefundedHandler,
    private readonly recall: RecallIssuedHandler,
  ) {}

  onModuleInit(): void {
    for (const h of [this.paid, this.noShow, this.cancelled, this.refunded, this.recall]) this.registry.register(h);
  }
}
