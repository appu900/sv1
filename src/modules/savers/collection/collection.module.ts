import { Module, OnModuleInit } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversSaving, SaversSavingSchema } from '../../../database/schemas/savers-saving.schema';
import { SaversDiscoveryModule } from '../discovery/discovery.module';
import { SaversEventHandlerRegistry } from '../events/event-handlers.registry';
import { SaversEventsModule } from '../events/events.module';
import { OrderLifecycleHooks } from '../events/order-hooks';
import { SaversOrdersModule } from '../orders/orders.module';
import { CollectionController } from './collection.controller';
import { OrderCollectedHandler, ReceiptAcknowledgedHandler } from './collection.handlers';
import { CollectionService } from './collection.service';
import { SaversKitchenService } from './kitchen.service';
import { SavingsRepository } from './savings.repository';

/** V4: collect, post-collection, My Kitchen auto-add, savings. */
@Module({
  imports: [
    SaversEventsModule,
    SaversOrdersModule,
    SaversDiscoveryModule,
    MongooseModule.forFeature([{ name: SaversSaving.name, schema: SaversSavingSchema }]),
  ],
  controllers: [CollectionController],
  providers: [
    CollectionService,
    SavingsRepository,
    SaversKitchenService,
    OrderCollectedHandler,
    ReceiptAcknowledgedHandler,
  ],
  exports: [SavingsRepository],
})
export class SaversCollectionModule implements OnModuleInit {
  constructor(
    private readonly registry: SaversEventHandlerRegistry,
    private readonly hooks: OrderLifecycleHooks,
    private readonly savings: SavingsRepository,
    private readonly collected: OrderCollectedHandler,
    private readonly acknowledged: ReceiptAcknowledgedHandler,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.collected);
    this.registry.register(this.acknowledged);
    this.hooks.onRefund((orderId, total) => this.savings.refund(orderId, total));
  }
}
