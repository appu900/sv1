import { Module } from '@nestjs/common';
import { SaversAccountModule } from './account/account.module';
import { SaversCollectionModule } from './collection/collection.module';
import { SaversCommonModule } from './common/savers-common.module';
import { SaversDiscoveryModule } from './discovery/discovery.module';
import { SaversEventsModule } from './events/events.module';
import { SaversFavouritesModule } from './favourites/favourites.module';
import { SaversFeedbackModule } from './feedback/feedback.module';
import { SaversFunnelModule } from './funnel/funnel.module';
import { SaversInvitesModule } from './invites/invites.module';
import { SaversLocationsModule } from './locations/locations.module';
import { SaversNearbyModule } from './nearby/nearby.module';
import { SaversOrdersModule } from './orders/orders.module';
import { SaversPaymentMethodsModule } from './payment-methods/payment-methods.module';
import { SaversPreferencesModule } from './preferences/preferences.module';
import { SaversSavingsModule } from './savings/savings.module';
import { SvforbModule } from './svforb/svforb.module';

/**
 * Every Savers feature, without the adapters to the rest of sv1 (SaversIntegrationsModule). e2e specs import this
 * plus fake integrations; the app imports SaversModule (this + the real adapters).
 */
@Module({
  imports: [
    SaversCommonModule,
    SvforbModule,
    SaversFavouritesModule,
    SaversDiscoveryModule,
    SaversLocationsModule,
    SaversPreferencesModule,
    SaversOrdersModule,
    SaversEventsModule,
    SaversCollectionModule,
    SaversInvitesModule,
    SaversFeedbackModule,
    SaversPaymentMethodsModule,
    SaversNearbyModule,
    SaversFunnelModule,
    SaversSavingsModule,
    SaversAccountModule,
  ],
})
export class SaversFeaturesModule {}
