import { Module } from '@nestjs/common';
import { SaversFunnelModule } from '../funnel/funnel.module';
import { OrderStatusCache } from './order-status-cache';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [SaversFunnelModule],
  controllers: [OrdersController],
  providers: [OrdersService, OrderStatusCache],
  exports: [OrderStatusCache],
})
export class SaversOrdersModule {}
