import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsLatitude, IsLongitude, IsMongoId, IsOptional, IsString, Length } from 'class-validator';
import { PaginationDto } from '../common/pagination';

export const MAX_SAVED_LOCATIONS = 10;

export class CreateLocationDto {
  @ApiProperty({ example: 'Home', minLength: 1, maxLength: 40 }) @IsString() @Length(1, 40) label: string;
  @ApiProperty({ example: '12 Chapel St, Windsor VIC 3181', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  address: string;
  @ApiProperty({ example: -37.8556 }) @IsLatitude() lat: number;
  @ApiProperty({ example: 144.9929 }) @IsLongitude() lng: number;
  @ApiPropertyOptional({ example: true, description: 'Make it the default place (the first saved place always is)' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateLocationDto extends PartialType(CreateLocationDto) {}

export class LocationIdParamDto {
  @ApiProperty({ example: '665f1c2ab3d4e5f6a7b8c9d0' }) @IsMongoId() id: string;
}

export class LocationResponseDto {
  @ApiProperty({ example: '665f1c2ab3d4e5f6a7b8c9d0' }) id: string;
  @ApiProperty({ example: 'Home' }) label: string;
  @ApiProperty({ example: '12 Chapel St, Windsor VIC 3181' }) address: string;
  @ApiProperty({ example: -37.8556 }) lat: number;
  @ApiProperty({ example: 144.9929 }) lng: number;
  @ApiProperty({ example: true }) isDefault: boolean;
  @ApiProperty({ example: '2026-12-14T02:00:00.000Z' }) createdAt: string;
  @ApiProperty({ example: '2026-12-14T02:00:00.000Z' }) updatedAt: string;
}

export class LocationsPageDto {
  @ApiProperty({ type: [LocationResponseDto] }) rows: LocationResponseDto[];
  @ApiProperty({ type: PaginationDto }) pagination: PaginationDto;
}

export class LastKnownLocationDto {
  @ApiProperty({ example: -37.8396 }) @IsLatitude() lat: number;
  @ApiProperty({ example: 144.9924 }) @IsLongitude() lng: number;
}
