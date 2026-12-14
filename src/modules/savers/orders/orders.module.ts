import { Module } from '@nestjs/common';
import { OrderStatusCache } from './order-status-cache';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  controllers: [OrdersController],
  providers: [OrdersService, OrderStatusCache],
  exports: [OrderStatusCache],
})
export class SaversOrdersModule {}
