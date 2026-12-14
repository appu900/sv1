import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ISSUE_DETAILS_MAX,
  ISSUE_PHOTO_CONTENT_TYPES,
  ISSUE_PHOTOS_MAX,
  ISSUE_REASONS,
  IssueReason,
  PUBLIC_ID,
  UPLOAD_ID,
} from '../svforb/svforb.types';

export class CreateIssueBodyDto {
  @ApiProperty({
    enum: ISSUE_REASONS,
    description:
      'NOT_AS_DESCRIBED "Food not as described" · MISSING_ITEMS "Missing items" · QUALITY_OR_SAFETY "Quality or ' +
      'food safety" · SHOP_CLOSED_OR_NOT_FOUND "Shop closed or couldn’t find my order" · OTHER "Something else"',
  })
  @IsIn(ISSUE_REASONS)
  reason: IssueReason;

  @ApiProperty({ minLength: 1, maxLength: ISSUE_DETAILS_MAX })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(ISSUE_DETAILS_MAX)
  details: string;

  @ApiPropertyOptional({ type: [String], maxItems: ISSUE_PHOTOS_MAX, description: '`uploadId`s from /uploads/presign' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(ISSUE_PHOTOS_MAX)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(UPLOAD_ID, { each: true })
  photoUploadIds?: string[];
}

export class IssueResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() orderId: string;
  @ApiProperty({ example: 'OPEN' }) status: string;
  @ApiProperty({ enum: ISSUE_REASONS }) reason: string;
  @ApiProperty({ format: 'date-time' }) reportedAt: string;
}

export class PresignBodyDto {
  @ApiProperty({ enum: ISSUE_PHOTO_CONTENT_TYPES, example: 'image/jpeg' })
  @IsIn(ISSUE_PHOTO_CONTENT_TYPES)
  contentType: string;
}

export class PresignResponseDto {
  @ApiProperty({ description: 'Send in `photoUploadIds`' }) uploadId: string;
  @ApiProperty({ description: 'PUT the photo here within 5 minutes, with the same Content-Type' }) uploadUrl: string;
}

export class LineIdParamDto {
  @ApiProperty({ example: 'cmxmj2wjq000ontrfi697vh73', description: 'Order line id (`lines[].lineId`)' })
  @Matches(PUBLIC_ID)
  lineId: string;
}

export class RatingBodyDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 4 })
  @IsInt()
  @Min(1)
  @Max(5)
  score: number;
}

export class RatingResponseDto {
  @ApiProperty() lineId: string;
  @ApiProperty({ minimum: 1, maximum: 5 }) score: number;
}
