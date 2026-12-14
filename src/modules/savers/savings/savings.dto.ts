import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export const SAVINGS_PERIODS = ['WEEK', 'MONTH', 'YEAR', 'ALL'] as const;
export type SavingsPeriod = (typeof SAVINGS_PERIODS)[number];

export class SavingsQueryDto {
  @ApiProperty({
    enum: SAVINGS_PERIODS,
    required: false,
    default: 'ALL',
    description: 'WEEK = last 7 days, MONTH = last 30, YEAR = last 365, ALL = everything',
  })
  @IsOptional()
  @IsIn(SAVINGS_PERIODS)
  period?: SavingsPeriod;
}

export class SavingsWeekDto {
  @ApiProperty({ example: '2026-11-30', description: 'Monday of the week (Australia/Melbourne)' }) weekStart: string;
  @ApiProperty({ example: 1200 }) moneySavedMinor: number;
  @ApiProperty({ example: 1 }) purchases: number;
}

export class SavingsRecentDto {
  @ApiProperty() orderId: string;
  @ApiProperty({ format: 'date-time' }) collectedAt: string;
  @ApiProperty({ nullable: true, example: 'South Yarra' }) siteName: string | null;
  @ApiProperty({ description: 'Received as a gift: money fields are null' }) gift: boolean;
  @ApiProperty({ nullable: true }) moneySavedMinor: number | null;
  @ApiProperty({ nullable: true }) retailValueMinor: number | null;
  @ApiProperty({ nullable: true }) spentMinor: number | null;
  @ApiProperty({ nullable: true, example: 'AUD' }) currency: string | null;
  @ApiProperty() bags: number;
  @ApiProperty() items: number;
  @ApiProperty({ enum: ['ACTIVE', 'REDUCED', 'REVERSED'], description: 'REDUCED/REVERSED after a refund' })
  status: string;
}

export class SaversSavingsDto {
  @ApiProperty({ description: 'What Savers purchases saved (retail − paid), after refunds' }) moneySavedMinor: number;
  @ApiProperty() retailValueMinor: number;
  @ApiProperty() spentMinor: number;
  @ApiProperty({ description: 'Collected orders bought by the user, not fully refunded' }) purchases: number;
  @ApiProperty({ nullable: true, example: 'AUD' }) currency: string | null;
  @ApiProperty({ type: [SavingsWeekDto], description: 'Last 12 weeks, oldest first (whatever the period)' })
  weekly: SavingsWeekDto[];
  @ApiProperty({ example: { bags: 2, items: 3 }, description: 'Food received (incl. gifts), not fully refunded' })
  byKind: { bags: number; items: number };
  @ApiProperty({ type: [SavingsRecentDto], description: 'Latest 5 in the period' }) recent: SavingsRecentDto[];
}

export class CookingSavingsDto {
  @ApiProperty({ description: 'Money saved by cooking (Track), minor units of the user’s currency' })
  potentialSavedMinor: number;
  @ApiProperty() meals: number;
}

export class SavingsResponseDto {
  @ApiProperty({ enum: SAVINGS_PERIODS }) period: SavingsPeriod;
  @ApiProperty({ type: SaversSavingsDto }) savers: SaversSavingsDto;
  @ApiProperty({ type: CookingSavingsDto }) cooking: CookingSavingsDto;
}
