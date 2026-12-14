import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaversFavourite, SaversFavouriteSchema } from '../../../database/schemas/savers-favourite.schema';
import { FavouritesController } from './favourites.controller';
import { FAVOURITE_SITES } from './favourites.port';
import { FavouritesRepository } from './favourites.repository';
import { FavouritesService } from './favourites.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: SaversFavourite.name, schema: SaversFavouriteSchema }])],
  controllers: [FavouritesController],
  providers: [FavouritesRepository, FavouritesService, { provide: FAVOURITE_SITES, useExisting: FavouritesService }],
  exports: [FAVOURITE_SITES, FavouritesRepository],
})
export class SaversFavouritesModule {}
