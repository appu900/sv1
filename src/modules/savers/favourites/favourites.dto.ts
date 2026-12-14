import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsLatitude, IsLongitude, IsOptional, Matches, ValidateIf } from 'class-validator';
import { PageQueryDto, PaginationDto } from '../common/pagination';
import { SITE_REF } from '../svforb/svforb.types';
import { SaversCardResponseDto } from '../discovery/discovery.dto';

export class FavouriteBodyDto {
  @ApiProperty({ example: 'site_1', description: 'Shop reference `site_<id>`' })
  @Matches(SITE_REF, { message: 'siteRef must look like site_<id>' })
  siteRef: string;
}

export const FAVOURITE_TABS = ['SHOPS', 'OFFERS'] as const;
export type FavouriteTab = (typeof FAVOURITE_TABS)[number];

export class FavouritesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: FAVOURITE_TABS, default: 'SHOPS' })
  @IsOptional()
  @IsIn(FAVOURITE_TABS)
  tab?: FavouriteTab;

  @ApiPropertyOptional({ example: -37.8396, description: 'Required for OFFERS; optional for SHOPS (distance)' })
  @ValidateIf((o: FavouritesQueryDto) => o.tab === 'OFFERS' || o.lng !== undefined || o.lat !== undefined)
  @Type(() => Number)
  @IsLatitude()
  lat?: number;

  @ApiPropertyOptional({ example: 144.9924 })
  @ValidateIf((o: FavouritesQueryDto) => o.tab === 'OFFERS' || o.lng !== undefined || o.lat !== undefined)
  @Type(() => Number)
  @IsLongitude()
  lng?: number;
}

export class FavouriteResponseDto {
  @ApiProperty({ example: 'site_1' }) siteRef: string;
  @ApiProperty({ example: '2026-12-14T02:00:00.000Z' }) createdAt: string;
}

export class FavouriteShopRowDto {
  @ApiProperty({ example: 'site_1' }) siteRef: string;
  @ApiProperty({ example: true, description: 'false: the shop is not selling on Savers now (greyed, can be removed)' })
  available: boolean;
  @ApiProperty({ example: 'South Yarra', nullable: true, type: String }) name: string | null;
  @ApiProperty({ example: 'Local Bakery', nullable: true, type: String }) businessName: string | null;
  @ApiProperty({ example: 'BAKERY', nullable: true, type: String }) businessType: string | null;
  @ApiProperty({ example: 444, nullable: true, type: Number }) distanceMeters: number | null;
  @ApiProperty({ example: 2 }) liveOfferCount: number;
  @ApiProperty({ example: '2026-12-14T02:00:00.000Z' }) favouritedAt: string;
}

export class FavouriteShopsPageDto {
  @ApiProperty({ type: [FavouriteShopRowDto] }) rows: FavouriteShopRowDto[];
  @ApiProperty({ type: PaginationDto }) pagination: PaginationDto;
}

export class FavouriteOffersPageDto {
  @ApiProperty({ type: [SaversCardResponseDto] }) rows: SaversCardResponseDto[];
  @ApiProperty({ type: PaginationDto }) pagination: PaginationDto;
}
