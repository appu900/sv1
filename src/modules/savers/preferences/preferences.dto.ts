import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { SAVERS_DISCOVERY_TIMES, SaversDiscoveryTime } from '../../../database/schemas/savers-preferences.schema';

export class DiscoveryPrefsPatchDto {
  @ApiPropertyOptional({ example: true }) @IsOptional() @IsBoolean() enabled?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 25, example: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(25)
  radiusKm?: number;

  @ApiPropertyOptional({ type: [String], example: ['BAKERY'], description: 'categoryKey list; [] = every category' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @Matches(/^[A-Z][A-Z0-9_]{0,49}$/, { each: true })
  categories?: string[];

  @ApiPropertyOptional({ enum: SAVERS_DISCOVERY_TIMES, isArray: true, example: ['LUNCH', 'DINNER'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SAVERS_DISCOVERY_TIMES, { each: true })
  times?: SaversDiscoveryTime[];

  @ApiPropertyOptional({ minimum: 1, maximum: 5, example: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maxPerDay?: number;

  @ApiPropertyOptional({ nullable: true, type: String, example: null, description: 'ISO time; null = not paused' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsDateString()
  pausedUntil?: string | null;
}

/** `PUT /savers/preferences`: send only what changed; omitted fields keep their value. */
export class UpdatePreferencesDto {
  @ApiPropertyOptional({ example: true }) @IsOptional() @IsBoolean() notifyFavourites?: boolean;

  @ApiPropertyOptional({ type: DiscoveryPrefsPatchDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DiscoveryPrefsPatchDto)
  discovery?: DiscoveryPrefsPatchDto;

  @ApiPropertyOptional({ example: true, description: 'false also deletes the stored last-known location (R-SEC-04)' })
  @IsOptional()
  @IsBoolean()
  locationConsent?: boolean;

  @ApiPropertyOptional({ example: true, description: 'Discovery (marketing) notifications need this (SPEC §9)' })
  @IsOptional()
  @IsBoolean()
  marketingConsent?: boolean;
}

export class DiscoveryPrefsResponseDto {
  @ApiProperty({ example: false }) enabled: boolean;
  @ApiProperty({ example: 5 }) radiusKm: number;
  @ApiProperty({ type: [String], example: [] }) categories: string[];
  @ApiProperty({ enum: SAVERS_DISCOVERY_TIMES, isArray: true, example: ['LUNCH', 'DINNER'] }) times: string[];
  @ApiProperty({ example: 2 }) maxPerDay: number;
  @ApiProperty({ nullable: true, type: String, example: null }) pausedUntil: string | null;
}

export class PreferencesResponseDto {
  @ApiProperty({ example: true }) notifyFavourites: boolean;
  @ApiProperty({ type: DiscoveryPrefsResponseDto }) discovery: DiscoveryPrefsResponseDto;
  @ApiProperty({ example: false }) locationConsent: boolean;
  @ApiProperty({ example: false }) marketingConsent: boolean;
}
