import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import {
  DiscoverQueryDto,
  DiscoverResponseDto,
  HomeResponseDto,
  OfferParamDto,
  OfferResponseDto,
  OfferQueryDto,
  RequiredPointQueryDto,
} from './discovery.dto';
import { DiscoveryService } from './discovery.service';

const UPSTREAM_503 = {
  status: 503,
  description: '`SAVERS_UPSTREAM_UNAVAILABLE`: svforb unreachable or breaker open. Show "try again".',
};

@ApiTags('savers-discovery')
@SaversConsumerController()
@Controller('savers')
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get('home')
  @ApiOperation({ summary: 'C01 "Saveful Savers near you": up to 3 nearest offers, or a Savi recommendation' })
  @ApiOkResponse({ type: HomeResponseDto })
  @ApiResponse({ status: 400, description: 'lat/lng missing or invalid' })
  @ApiResponse(UPSTREAM_503)
  home(@SaversUserId() userId: string, @Query() q: RequiredPointQueryDto) {
    return this.discovery.home(userId, q.lat, q.lng);
  }

  @Get('discover')
  @ApiOperation({ summary: 'C02 explore: buyable offers near a point, filtered and sorted (+ isFavourite)' })
  @ApiOkResponse({ type: DiscoverResponseDto })
  @ApiResponse({ status: 400, description: 'Validation (svforb taxonomy errors pass through as 400 too)' })
  @ApiResponse(UPSTREAM_503)
  discover(@SaversUserId() userId: string, @Query() q: DiscoverQueryDto) {
    return this.discovery.discover(userId, q);
  }

  @Get('offers/:id')
  @ApiOperation({ summary: 'C06A/C06B offer detail (+ isFavourite, mealIdeas for INGREDIENT offers)' })
  @ApiOkResponse({ type: OfferResponseDto })
  @ApiResponse({
    status: 404,
    description: '`SAVERS_LISTING_NOT_AVAILABLE`: show "This offer is no longer available" (R-DSC-04)',
  })
  @ApiResponse(UPSTREAM_503)
  offer(@SaversUserId() userId: string, @Param() p: OfferParamDto, @Query() q: OfferQueryDto) {
    return this.discovery.offer(userId, p.id, { lat: q.lat, lng: q.lng }, q.source);
  }
}
