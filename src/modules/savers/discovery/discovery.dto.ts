import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationDto } from '../common/pagination';
import { SAVERS_FUNNEL_SOURCES, SaversFunnelSource } from '../../../database/schemas/savers-funnel-event.schema';
import {
  DISCOVER_COLLECTIONS,
  DISCOVER_MAX_RADIUS_KM,
  DISCOVER_SORTS,
  DISCOVER_USE_BY,
  DiscoverCollection,
  DiscoverSort,
  DiscoverUseBy,
  FOOD_TYPES,
  FoodType,
  PRODUCT_KINDS,
  ProductKind,
} from '../svforb/svforb.types';

/** `a,b,c` (or repeated params) → trimmed, non-empty strings. */
const csv = () =>
  Transform(({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    const parts = (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(','));
    return parts.map((p) => p.trim()).filter((p) => p.length > 0);
  });
/** Upper-case keys (categoryKey, venue type, dietary tag). svforb validates the actual taxonomy. */
const KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const bool = () => Transform(({ value }: { value: unknown }) => value === true || value === 'true' || value === '1');

export class PointQueryDto {
  @ApiPropertyOptional({ example: -37.8396 }) @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @ApiPropertyOptional({ example: 144.9924 }) @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
}

export class RequiredPointQueryDto {
  @ApiProperty({ example: -37.8396 }) @Type(() => Number) @IsLatitude() lat: number;
  @ApiProperty({ example: 144.9924 }) @Type(() => Number) @IsLongitude() lng: number;
}

/** CONTRACT §G `GET /savers/discover` → §C discover (R-DSC-03). Lists are comma-separated. */
export class DiscoverQueryDto extends RequiredPointQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 25, default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(DISCOVER_MAX_RADIUS_KM)
  radiusKm?: number;

  @ApiPropertyOptional({ description: 'Search over offer name, category and shop name (≥ 2 chars)', example: 'bread' })
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MinLength(2)
  @MaxLength(80)
  q?: string;

  @ApiPropertyOptional({ enum: PRODUCT_KINDS, description: 'Tabs: Saver Bags / Saver Items' })
  @IsOptional()
  @IsIn(PRODUCT_KINDS)
  kind?: ProductKind;

  @ApiPropertyOptional({ description: 'categoryKey list, comma-separated', example: 'BAKERY,DAIRY' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(KEY, { each: true })
  categories?: string[];

  @ApiPropertyOptional({ enum: FOOD_TYPES })
  @IsOptional()
  @IsIn(FOOD_TYPES)
  foodType?: FoodType;

  @ApiPropertyOptional({ description: 'Venue types, comma-separated', example: 'BAKERY,CAFE' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(20)
  @Matches(KEY, { each: true })
  businessTypes?: string[];

  @ApiPropertyOptional({ enum: DISCOVER_COLLECTIONS, default: 'ANY' })
  @IsOptional()
  @IsIn(DISCOVER_COLLECTIONS)
  collection?: DiscoverCollection;

  @ApiPropertyOptional({ description: 'Saver price at most (minor units)', example: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxPriceMinor?: number;

  @ApiPropertyOptional({ description: 'Saving percentage at least', example: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  minSavingPct?: number;

  @ApiPropertyOptional({ enum: DISCOVER_USE_BY, default: 'ANY' })
  @IsOptional()
  @IsIn(DISCOVER_USE_BY)
  useBy?: DiscoverUseBy;

  @ApiPropertyOptional({ description: 'Dietary tags (every one must be on the offer)', example: 'VEGAN' })
  @IsOptional()
  @csv()
  @IsArray()
  @ArrayMaxSize(10)
  @Matches(KEY, { each: true })
  dietary?: string[];

  @ApiPropertyOptional({ description: '"Favourite shops only" (R-DSC-03): sv1 adds the caller\'s favourite shops' })
  @IsOptional()
  @bool()
  @IsBoolean()
  favouritesOnly?: boolean;

  @ApiPropertyOptional({
    enum: SAVERS_FUNNEL_SOURCES,
    description: 'Analytics only (R-RPT-13): what brought the person here',
  })
  @IsOptional()
  @IsIn(SAVERS_FUNNEL_SOURCES)
  source?: SaversFunnelSource;

  @ApiPropertyOptional({ enum: DISCOVER_SORTS, default: 'NEAREST' })
  @IsOptional()
  @IsIn(DISCOVER_SORTS)
  sort?: DiscoverSort;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

/** C06 query: optional point for the distance, optional analytics source. */
export class OfferQueryDto extends PointQueryDto {
  @ApiPropertyOptional({
    enum: SAVERS_FUNNEL_SOURCES,
    description: 'Analytics only (R-RPT-13): what brought the person here',
  })
  @IsOptional()
  @IsIn(SAVERS_FUNNEL_SOURCES)
  source?: SaversFunnelSource;
}

export class OfferParamDto {
  @ApiProperty({ example: 'cmxmj2v910009ntrfnlcxps9t', description: 'Listing public id' })
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  id: string;
}

/** Card (CONTRACT §C.1) + `isFavourite` (sv1). */
export class SaversCardResponseDto {
  @ApiProperty({ example: 'cmxmj2v910009ntrfnlcxps9t' }) id: string;
  @ApiProperty({ example: 'site_1' }) siteRef: string;
  @ApiProperty({ example: 'South Yarra' }) siteName: string;
  @ApiProperty({ example: 'Local Bakery' }) businessName: string;
  @ApiProperty({ example: 'BAKERY', nullable: true, type: String }) businessType: string | null;
  @ApiProperty({ enum: PRODUCT_KINDS }) kind: ProductKind;
  @ApiProperty({ example: 'Bakery Bag' }) name: string;
  @ApiProperty({ nullable: true, type: String, example: null }) imageUrl: string | null;
  @ApiProperty({ example: 'BAKERY' }) categoryKey: string;
  @ApiProperty({ enum: FOOD_TYPES }) foodType: FoodType;
  @ApiProperty({ example: 1800, description: 'BAG: minimum value; ITEM: normal price' }) referencePriceMinor: number;
  @ApiProperty({ example: 600 }) saverPriceMinor: number;
  @ApiProperty({ example: 1200 }) savingMinor: number;
  @ApiProperty({ example: 67 }) savingPct: number;
  @ApiProperty({ example: 'AUD' }) currency: string;
  @ApiProperty({ example: 3 }) remaining: number;
  @ApiProperty({ example: '2026-11-30T04:00:00.000Z' }) collectionStart: string;
  @ApiProperty({ example: '2026-11-30T06:00:00.000Z' }) collectionEnd: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone: string;
  @ApiProperty({ example: -37.8356 }) lat: number;
  @ApiProperty({ example: 144.9924 }) lng: number;
  @ApiProperty({ example: 444, nullable: true, type: Number }) distanceMeters: number | null;
  @ApiProperty({ example: false, description: 'sv1: the caller has this shop in favourites' }) isFavourite: boolean;
}

export class DiscoverResponseDto {
  @ApiProperty({ type: [SaversCardResponseDto] }) rows: SaversCardResponseDto[];
  @ApiProperty({ type: PaginationDto }) pagination: PaginationDto;
}

export class SaviRecommendationDto {
  @ApiProperty({
    example: 'SAVERS_HOME_NONE_NEARBY',
    description: 'Copy key; the app owns the text (no design copy exists yet, see api/V1.md)',
  })
  key: string;
  @ApiProperty({ example: 'SAVERS_EXPLORE', description: 'Call-to-action copy key (opens C02)' }) ctaKey: string;
}

export class HomeResponseDto {
  @ApiProperty({ type: [SaversCardResponseDto], description: 'Up to 3 nearest buyable offers (R-DSC-06)' })
  offers: SaversCardResponseDto[];
  @ApiProperty({ type: SaviRecommendationDto, nullable: true, description: 'Set only when `offers` is empty' })
  saviRecommendation: SaviRecommendationDto | null;
}

export class MealIdeaDto {
  @ApiProperty({ example: '665f1c2ab3d4e5f6a7b8c9d0' }) recipeId: string;
  @ApiProperty({ example: 'Bread and butter pudding' }) title: string;
  @ApiProperty({ nullable: true, type: String }) heroImageUrl: string | null;
}

export class OfferSiteDto {
  @ApiProperty({ example: 'site_1' }) siteRef: string;
  @ApiProperty({ example: 'South Yarra' }) name: string;
  @ApiProperty({ example: 'Local Bakery' }) businessName: string;
  @ApiProperty({ example: 'BAKERY', nullable: true, type: String }) businessType: string | null;
  @ApiProperty({ example: '123 Toorak Rd, South Yarra VIC 3141' }) address: string;
  @ApiProperty({ example: '3141', nullable: true, type: String }) postcode: string | null;
  @ApiProperty({ example: -37.8396 }) lat: number;
  @ApiProperty({ example: 144.9924 }) lng: number;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone: string;
  @ApiProperty({ example: 'Front counter.', nullable: true, type: String }) collectionInstructions: string | null;
}

/** §C listing detail + `isFavourite` + `mealIdeas` (C06A/C06B). */
export class OfferResponseDto extends SaversCardResponseDto {
  @ApiProperty({ nullable: true, type: String }) description: string | null;
  @ApiProperty({ type: [String], example: ['GLUTEN', 'MILK'] }) allergens: string[];
  @ApiProperty({ example: true }) mayContainAllergens: boolean;
  @ApiProperty({ type: [String], example: [] }) dietary: string[];
  @ApiProperty({ type: [String], example: [] }) typicalContents: string[];
  @ApiProperty({ example: 'AMBIENT', nullable: true, type: String }) storage: string | null;
  @ApiProperty({ nullable: true, type: String }) instructions: string | null;
  @ApiProperty({ example: 'BEST_BEFORE', nullable: true, type: String }) foodDateType: string | null;
  @ApiProperty({ example: '2026-12-02', nullable: true, type: String }) foodDate: string | null;
  @ApiProperty({ nullable: true, type: String }) foodDateTime: string | null;
  @ApiProperty({ nullable: true, type: Number }) maxPerCustomer: number | null;
  @ApiProperty({ type: OfferSiteDto }) site: OfferSiteDto;
  @ApiProperty({ type: [MealIdeaDto], description: 'INGREDIENT offers: up to 3 recipes using it; else []' })
  mealIdeas: MealIdeaDto[];
}
