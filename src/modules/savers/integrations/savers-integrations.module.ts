import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Ingredient, IngredientSchema } from '../../../database/schemas/ingredient.schema';
import { User, UserSchema } from '../../../database/schemas/user.auth.schema';
import { EmailModule } from '../../../common/email/email.module';
import { IngredientsModule } from '../../ingredients/ingredients.module';
import { NotificationModule } from '../../notification/notification.module';
import { InventoryModule } from '../../inventory/inventory.module';
import { UserInventoryItem, UserInventoryItemSchema } from '../../../database/schemas/user-inventory.schema';
import { SaversKitchenAdapter } from './kitchen.adapter';
import { SaversCookingAdapter } from './cooking.adapter';
import { AnalyticsModule } from '../../analytics/analytics.module';
import { FoodSavedEventLog, FoodSavedEventLogSchema } from '../../../database/schemas/food-saved-event-log.schema';
import { RecipeModule } from '../../recipe/recipe.module';
import { IngredientMatcherAdapter } from './ingredient-matcher.adapter';
import { SaversEmailAdapter } from './email.adapter';
import {
  INGREDIENT_MATCHER,
  RECIPE_CATALOG,
  SAVERS_COOKING,
  SAVERS_EMAIL,
  SAVERS_KITCHEN,
  SAVERS_PUSH,
  SAVERS_USERS,
} from './ports';
import { SaversPushAdapter } from './push.adapter';
import { RecipeCatalogAdapter } from './recipe-catalog.adapter';
import { SaversUsersAdapter } from './users.adapter';

/** Adapters from Savers ports to existing sv1 modules. Swapped for fakes in e2e specs. */
@Global()
@Module({
  imports: [
    IngredientsModule,
    RecipeModule,
    NotificationModule,
    EmailModule,
    InventoryModule,
    AnalyticsModule,
    MongooseModule.forFeature([
      { name: Ingredient.name, schema: IngredientSchema },
      { name: User.name, schema: UserSchema },
      { name: UserInventoryItem.name, schema: UserInventoryItemSchema },
      { name: FoodSavedEventLog.name, schema: FoodSavedEventLogSchema },
    ]),
  ],
  providers: [
    { provide: INGREDIENT_MATCHER, useClass: IngredientMatcherAdapter },
    { provide: RECIPE_CATALOG, useClass: RecipeCatalogAdapter },
    { provide: SAVERS_USERS, useClass: SaversUsersAdapter },
    { provide: SAVERS_PUSH, useClass: SaversPushAdapter },
    { provide: SAVERS_EMAIL, useClass: SaversEmailAdapter },
    { provide: SAVERS_KITCHEN, useClass: SaversKitchenAdapter },
    { provide: SAVERS_COOKING, useClass: SaversCookingAdapter },
  ],
  exports: [
    INGREDIENT_MATCHER,
    RECIPE_CATALOG,
    SAVERS_USERS,
    SAVERS_PUSH,
    SAVERS_EMAIL,
    SAVERS_KITCHEN,
    SAVERS_COOKING,
  ],
})
export class SaversIntegrationsModule {}
