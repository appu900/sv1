import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversLocation, SaversLocationSchema } from '../../../database/schemas/savers-location.schema';
import { LocationsController } from './locations.controller';
import { LocationsRepository } from './locations.repository';
import { LocationsService } from './locations.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: SaversLocation.name, schema: SaversLocationSchema }])],
  controllers: [LocationsController],
  providers: [LocationsRepository, LocationsService],
  exports: [LocationsRepository],
})
export class SaversLocationsModule {}
