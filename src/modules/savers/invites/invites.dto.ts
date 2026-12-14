import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import {
  INVITE_KINDS,
  INVITE_MESSAGE_MAX,
  INVITE_RECIPIENT_NAME_MAX,
  INVITE_TOKEN,
  InviteKind,
  PUBLIC_ID,
} from '../svforb/svforb.types';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class InviteIdParamDto {
  @ApiProperty({ example: 'cmxmj2s000003ntrf7ebob71l' })
  @IsString()
  @Matches(PUBLIC_ID)
  id: string;
}

export class CreateInviteBodyDto {
  @ApiProperty({
    enum: INVITE_KINDS,
    example: 'GIFT',
    description: 'GIFT (C08C) or NOMINEE (someone collects for me, C08B)',
  })
  @IsIn(INVITE_KINDS)
  kind: InviteKind;

  @ApiPropertyOptional({ maxLength: INVITE_RECIPIENT_NAME_MAX, example: 'Alex', description: 'Required for GIFT' })
  @Transform(trim)
  @ValidateIf((o: CreateInviteBodyDto) => o.kind === 'GIFT' || o.recipientName !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(INVITE_RECIPIENT_NAME_MAX)
  recipientName?: string;

  @ApiPropertyOptional({ maxLength: INVITE_MESSAGE_MAX, example: 'Enjoy the pastries!' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(INVITE_MESSAGE_MAX)
  message?: string;
}

export class InviteTokenBodyDto {
  @ApiProperty({ description: 'The token from the share link (last path segment of `url`)' })
  @IsString()
  @Matches(INVITE_TOKEN)
  token: string;
}

export class InviteTokenQueryDto {
  @ApiProperty({ description: 'The token from the share link (last path segment of `url`)' })
  @IsString()
  @Matches(INVITE_TOKEN)
  token: string;
}

export class CreateInviteResponseDto {
  @ApiProperty() inviteId: string;
  @ApiProperty({ enum: INVITE_KINDS }) kind: InviteKind;
  @ApiProperty({ example: 'https://admin.saveful.app/savers/gift/px4o…' }) url: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty({
    description: 'Ready-made text for the native share sheet (contains `url`); the app may show it for editing',
  })
  shareText: string;
}

export class InviteStatusResponseDto {
  @ApiProperty() inviteId: string;
  @ApiProperty({ example: 'REVOKED' }) status: string;
}

export class InviteSiteDto {
  @ApiProperty() name: string;
  @ApiProperty() businessName: string;
  @ApiProperty({ nullable: true }) address: string | null;
  @ApiProperty({ nullable: true }) lat: number | null;
  @ApiProperty({ nullable: true }) lng: number | null;
  @ApiProperty({ nullable: true }) collectionInstructions: string | null;
}

export class InviteLineDto {
  @ApiProperty() name: string;
  @ApiProperty() quantity: number;
  @ApiProperty({ enum: ['BAG', 'ITEM'] }) kind: string;
  @ApiProperty() foodType: string;
  @ApiProperty({ nullable: true }) categoryKey: string | null;
  @ApiProperty({ type: [String] }) allergens: string[];
  @ApiProperty() mayContainAllergens: boolean;
  @ApiProperty({ type: [String] }) dietary: string[];
  @ApiProperty() foodDateType: string;
  @ApiProperty({ nullable: true }) foodDate: string | null;
}

/** C09: no price or money field, ever ("Already paid for" is app copy; R-GFT-03). */
export class ResolveInviteResponseDto {
  @ApiProperty() inviteId: string;
  @ApiProperty({ enum: INVITE_KINDS }) kind: InviteKind;
  @ApiProperty({ enum: ['READY', 'ACCEPTED'] }) status: string;
  @ApiProperty({ nullable: true, example: 'Sam' }) senderName: string | null;
  @ApiProperty({ nullable: true }) recipientName: string | null;
  @ApiProperty({ nullable: true }) message: string | null;
  @ApiProperty({ example: 'SV-AW7GKJ' }) orderReference: string;
  @ApiProperty({ format: 'date-time' }) collectionStart: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone: string;
  @ApiProperty({ format: 'date-time' }) expiresAt: string;
  @ApiProperty({ type: InviteSiteDto }) site: InviteSiteDto;
  @ApiProperty({ type: [InviteLineDto] }) lines: InviteLineDto[];
}

export class AcceptInviteResponseDto {
  @ApiProperty({ description: 'Open the order with GET /savers/orders/:orderId' }) orderId: string;
  @ApiProperty({ enum: ['NOMINEE', 'GIFT_RECIPIENT'] }) role: string;
}
