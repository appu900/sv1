import { Controller, Delete, Get, HttpCode, HttpStatus, Post, Query, Res } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import {
  FavouriteBodyDto,
  FavouriteOffersPageDto,
  FavouriteResponseDto,
  FavouriteShopsPageDto,
  FavouritesQueryDto,
} from './favourites.dto';
import { FavouritesService } from './favourites.service';

@ApiTags('savers-favourites')
@SaversConsumerController()
@Controller('savers/favourites')
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @Get()
  @ApiOperation({
    summary: 'C15 favourites: tab=SHOPS (favourite shops) or tab=OFFERS (live offers of favourite shops)',
    description:
      'SHOPS rows: `{ siteRef, available, name, businessName, businessType, distanceMeters, liveOfferCount, ' +
      'favouritedAt }` (available=false: the shop is not on Savers now: grey it, allow remove). OFFERS rows: cards with ' +
      '`isFavourite: true`; lat/lng required.',
  })
  @ApiOkResponse({ description: 'SHOPS', type: FavouriteShopsPageDto })
  @ApiResponse({ status: 200, description: 'OFFERS', type: FavouriteOffersPageDto })
  @ApiResponse({ status: 400, description: 'Bad tab, or OFFERS without lat/lng' })
  @ApiResponse({ status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE`' })
  list(@SaversUserId() userId: string, @Query() q: FavouritesQueryDto) {
    return this.favourites.list(userId, q);
  }

  @Post()
  @ApiOperation({ summary: 'Add a favourite shop (idempotent: 201 first time, 200 when already a favourite)' })
  @ApiBody({ type: FavouriteBodyDto })
  @ApiCreatedResponse({ type: FavouriteResponseDto })
  @ApiOkResponse({ type: FavouriteResponseDto, description: 'Already a favourite' })
  @ApiResponse({ status: 400, description: 'siteRef missing or not `site_<id>`; unknown fields' })
  async add(
    @SaversUserId() userId: string,
    @SaversBody() body: FavouriteBodyDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { created, body: out } = await this.favourites.add(userId, body.siteRef);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return out;
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a favourite shop (body `{ siteRef }`; 204 also when it was not a favourite)' })
  @ApiBody({ type: FavouriteBodyDto })
  @ApiResponse({ status: 204, description: 'Removed' })
  async remove(@SaversUserId() userId: string, @SaversBody() body: FavouriteBodyDto): Promise<void> {
    await this.favourites.remove(userId, body.siteRef);
  }
}
