import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { SAVERS_FUNNEL_SOURCES, SaversFunnelSource } from '../../../database/schemas/savers-funnel-event.schema';
import { PUBLIC_ID } from '../svforb/svforb.types';

export const APP_FUNNEL_TYPES = ['SAVERS_TAB_OPENED', 'NOTIFICATION_OPENED'] as const;

export class FunnelEventBodyDto {
  @ApiProperty({ enum: APP_FUNNEL_TYPES })
  @IsIn(APP_FUNNEL_TYPES)
  type: (typeof APP_FUNNEL_TYPES)[number];

  @ApiPropertyOptional({ example: 'savers_offer_nearby', description: 'The push `data.type` that was opened' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_]{1,64}$/)
  notificationType?: string;

  @ApiPropertyOptional({ example: 'cmxmj43w10000efrfvtdmd9cy' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(PUBLIC_ID)
  listingId?: string;

  @ApiProperty({ enum: SAVERS_FUNNEL_SOURCES })
  @IsIn(SAVERS_FUNNEL_SOURCES)
  source: SaversFunnelSource;
}

/** Optional `source` on the discover / offer GETs (what brought the person there). */
export class FunnelSourceQueryDto {
  @ApiPropertyOptional({ enum: SAVERS_FUNNEL_SOURCES, description: 'Analytics only: what brought the person here' })
  @IsOptional()
  @IsIn(SAVERS_FUNNEL_SOURCES)
  source?: SaversFunnelSource;
}
