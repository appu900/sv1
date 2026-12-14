import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  CHECKOUT_MAX_LINES,
  CHECKOUT_MAX_QUANTITY,
  FULFILMENT_TYPES,
  FulfilmentType,
  ORDERS_SCOPES,
  OrdersScope,
  PUBLIC_ID,
  SITE_REF,
} from '../svforb/svforb.types';

export class CheckoutLineDto {
  @ApiProperty({ example: 'cmxmj2ian0000ntrfzd7ti1l2', description: 'Listing public id (offer `id`)' })
  @IsString()
  @Matches(PUBLIC_ID)
  listingId: string;

  @ApiProperty({ minimum: 1, maximum: CHECKOUT_MAX_QUANTITY, example: 1 })
  @IsInt()
  @Min(1)
  @Max(CHECKOUT_MAX_QUANTITY)
  quantity: number;
}

/** CONTRACT §C checkout request, forwarded unchanged. */
export class CheckoutBodyDto {
  @ApiProperty({ example: 'site_1' })
  @IsString()
  @Matches(SITE_REF)
  siteRef: string;

  @ApiProperty({ type: [CheckoutLineDto], minItems: 1, maxItems: CHECKOUT_MAX_LINES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CHECKOUT_MAX_LINES)
  @ArrayUnique((l: CheckoutLineDto) => l?.listingId, { message: 'Each listing may appear only once in lines.' })
  @ValidateNested({ each: true })
  @Type(() => CheckoutLineDto)
  lines: CheckoutLineDto[];

  @ApiProperty({ enum: FULFILMENT_TYPES, example: 'SELF_COLLECT', description: 'DELIVERY → 400 from svforb' })
  @IsIn(FULFILMENT_TYPES)
  fulfilmentType: FulfilmentType;

  @ApiProperty({ example: true, description: 'false → 400 SAVERS_TERMS_REQUIRED' })
  @IsBoolean()
  termsAccepted: boolean;

  @ApiProperty({ example: false })
  @IsBoolean()
  saveCard: boolean;

  @ApiProperty({
    example: 600,
    description: 'Total the app showed; mismatch → 409 SAVERS_PRICE_CHANGED { totalMinor }',
  })
  @IsInt()
  @Min(0)
  expectedTotalMinor: number;
}

export class CheckoutPaymentDto {
  @ApiProperty({ example: 'STRIPE' }) provider: string;
  @ApiProperty() clientSecret: string;
  @ApiProperty() customerId: string;
  @ApiProperty() ephemeralKeySecret: string;
  @ApiProperty({ example: 'AU' }) merchantCountry: string;
}

export class CheckoutResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty({ example: 'SV-7K4D2Q' }) reference: string;
  @ApiProperty({ example: 600 }) totalMinor: number;
  @ApiProperty({ example: 'AUD' }) currency: string;
  @ApiProperty({ example: 1200 }) savingMinor: number;
  @ApiProperty({ format: 'date-time' }) reservationExpiresAt: string;
  @ApiProperty({ type: CheckoutPaymentDto }) payment: CheckoutPaymentDto;
}

export class OrderIdParamDto {
  @ApiProperty({ example: 'cmxmj2wai000dntrfj1sk4t5c', description: 'Order public id' })
  @Matches(PUBLIC_ID)
  id: string;
}

export class OrdersQueryDto {
  @ApiProperty({ enum: ORDERS_SCOPES, example: 'ACTIVE' })
  @IsIn(ORDERS_SCOPES)
  scope: OrdersScope;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class CancelBodyDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PaymentStatusResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty() reference: string;
  @ApiProperty({
    example: 'AWAITING_COLLECTION',
    description: 'PENDING_PAYMENT | AWAITING_COLLECTION | PAYMENT_FAILED',
  })
  status: string;
  @ApiProperty({ nullable: true, enum: ['DECLINED', 'CANCELLED', 'EXPIRED', 'STOCK_GONE'] })
  failureReason: string | null;
}

export class OrderStatusResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty() status: string;
  @ApiProperty() canSwipeNow: boolean;
  @ApiProperty({ format: 'date-time' }) collectionStart: string;
  @ApiProperty({ format: 'date-time' }) collectionEnd: string;
  @ApiProperty({ format: 'date-time', nullable: true }) lateUntil: string | null;
  @ApiProperty({ format: 'date-time', nullable: true }) collectedAt: string | null;
  @ApiProperty({ nullable: true, enum: ['CONSUMER_SWIPE', 'RETAILER_CODE'] }) redemptionMethod: string | null;
  @ApiProperty({ enum: ['NOT_REQUIRED', 'PENDING', 'ACKNOWLEDGED'] }) receiptAckState: string;
}

export class CancelPreviewResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty() canCancel: boolean;
  @ApiProperty({ format: 'date-time' }) cancelCutoffAt: string;
  @ApiProperty({ example: 600 }) refundMinor: number;
  @ApiProperty({ example: 'AUD' }) currency: string;
  @ApiProperty({ example: 'Australia/Melbourne' }) siteTimezone: string;
  @ApiProperty({ nullable: true, enum: ['TOO_LATE', 'NOT_CANCELLABLE'] }) blockedReason: string | null;
}

export class CancelResponseDto {
  @ApiProperty() orderId: string;
  @ApiProperty({ example: 'CANCELLED_BY_CONSUMER' }) status: string;
  @ApiProperty({ example: 600 }) refundMinor: number;
  @ApiProperty({ example: 'AUD' }) currency: string;
}

export class AcknowledgeReceiptResponseDto {
  @ApiProperty({ example: 'ACKNOWLEDGED' }) receiptAckState: string;
}
