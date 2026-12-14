import { Module } from '@nestjs/common';
import { SaversFavouritesModule } from '../favourites/favourites.module';
import { SaversFunnelModule } from '../funnel/funnel.module';
import { DiscoverCache } from './discover-cache';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
import { MealIdeasService } from './meal-ideas.service';

@Module({
  imports: [SaversFavouritesModule, SaversFunnelModule],
  controllers: [DiscoveryController],
  providers: [DiscoveryService, DiscoverCache, MealIdeasService],
  exports: [MealIdeasService],
})
export class SaversDiscoveryModule {}
