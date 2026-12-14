import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversOrderStateDoc, SaversOrderStateSchema } from '../../../database/schemas/savers-order-state.schema';
import { SaversSaving, SaversSavingSchema } from '../../../database/schemas/savers-saving.schema';
import { SavingsController } from './savings.controller';
import { SavingsService } from './savings.service';

/** V7: My Savings (C13). */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SaversSaving.name, schema: SaversSavingSchema },
      { name: SaversOrderStateDoc.name, schema: SaversOrderStateSchema },
    ]),
  ],
  controllers: [SavingsController],
  providers: [SavingsService],
})
export class SaversSavingsModule {}
