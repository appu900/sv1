import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversPreferences, SaversPreferencesSchema } from '../../../database/schemas/savers-preferences.schema';
import { PreferencesController } from './preferences.controller';
import { PreferencesRepository } from './preferences.repository';
import { PreferencesService } from './preferences.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: SaversPreferences.name, schema: SaversPreferencesSchema }])],
  controllers: [PreferencesController],
  providers: [PreferencesRepository, PreferencesService],
  exports: [PreferencesRepository],
})
export class SaversPreferencesModule {}
