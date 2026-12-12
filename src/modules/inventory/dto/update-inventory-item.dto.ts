import {
  IsString,
  IsNumber,
  IsOptional,
  IsEnum,
  IsDateString,
  IsBoolean,
  Min,
} from 'class-validator';
import { ExpiryBasis, StorageLocation } from '../../../database/schemas/user-inventory.schema';

export class UpdateInventoryItemDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsNumber()
  @Min(0)
  @IsOptional()
  quantity?: number;

  @IsString()
  @IsOptional()
  unit?: string;

  @IsEnum(StorageLocation)
  @IsOptional()
  storageLocation?: StorageLocation;

  @IsDateString()
  @IsOptional()
  expiresAt?: string;

  /** "entered" (set by the person or printed on the pack) or "estimated" (worked out by Savi). */
  @IsEnum(ExpiryBasis)
  @IsOptional()
  expiryBasis?: ExpiryBasis;

  @IsBoolean()
  @IsOptional()
  isStaple?: boolean;
}
