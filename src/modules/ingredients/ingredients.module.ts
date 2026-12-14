import { Module } from '@nestjs/common';
import { IngredientsController } from './ingredients.controller';
import { IngredientsService } from './ingredients.service';
import { Mongoose } from 'mongoose';
import { MongooseModule } from '@nestjs/mongoose';
import {
  IngredientsCategory,
  ingredinatsCategorySchema,
} from 'src/database/schemas/ingredinats.Category.schema';
import {
  Ingredient,
  IngredientSchema,
} from 'src/database/schemas/ingredient.schema';
import {
  DietCategory,
  DietCategorySchema,
} from 'src/database/schemas/diet.schema';
import {
  FoodFact,
  FoodFactSchema,
} from 'src/database/schemas/food-fact.schema';
import {
  Sponsers,
  SponsersSchema,
} from 'src/database/schemas/sponsers.schema';
import { ImageUploadModule } from '../image-upload/image-upload.module';
import { SqsModule } from 'src/sqs/sqs.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: IngredientsCategory.name, schema: ingredinatsCategorySchema },
      { name: Ingredient.name, schema: IngredientSchema },
      { name: DietCategory.name, schema: DietCategorySchema },
      { name: FoodFact.name, schema: FoodFactSchema },
      { name: Sponsers.name, schema: SponsersSchema },
    ]),
    ImageUploadModule,
    SqsModule
  ],
  controllers: [IngredientsController],
  providers: [IngredientsService],
  // Saveful Savers: offer meal ideas (V1) and My Kitchen auto-add (V4) resolve names with findExistingByName.
  exports: [IngredientsService],
})
export class IngredientsModule {}
