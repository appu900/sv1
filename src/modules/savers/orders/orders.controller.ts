import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiIdempotencyKey, IdempotencyKey } from '../common/idempotency-key';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import {
  AcknowledgeReceiptResponseDto,
  CancelBodyDto,
  CancelPreviewResponseDto,
  CancelResponseDto,
  CheckoutBodyDto,
  CheckoutResponseDto,
  OrderIdParamDto,
  OrdersQueryDto,
  OrderStatusResponseDto,
  PaymentStatusResponseDto,
} from './orders.dto';
import { OrdersService } from './orders.service';

const UPSTREAM_503 = { status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE`: svforb unreachable. Retry.' };
const KEY_400 = {
  status: 400,
  description: '`SAVERS_IDEMPOTENCY_KEY_REQUIRED` (header missing / not a uuid); validation',
};
const NOT_YOURS_404 = { status: 404, description: 'Unknown order, or not one the caller may see (svforb, unchanged)' };
const RATE_429 = { status: 429, description: '`SAVERS_RATE_LIMITED`' };
const STATE_409 =
  '`SAVERS_ALREADY_COLLECTED` { collectedAt, method } · `SAVERS_NO_SHOW_FINAL` · `SAVERS_ORDER_CANCELLED` · ' +
  '`SAVERS_ORDER_REFUNDED`';

@ApiTags('savers-orders')
@SaversConsumerController()
@Controller('savers')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('checkout')
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'checkout', limit: 10, windowSeconds: 60 })
  @ApiIdempotencyKey()
  @ApiOperation({
    summary: 'C07 create the order + payment sheet (R-ORD-05/06). Same key + same body → the same 201',
    description:
      'Needs a name on the account (403 `SAVERS_ACCOUNT_INCOMPLETE` → ask for it). On 503 `SAVERS_PAYMENT_FAILED` ' +
      'retry with the SAME key; on 409 `SAVERS_RESERVATION_EXPIRED` start again with a new key.',
  })
  @ApiBody({ type: CheckoutBodyDto })
  @ApiCreatedResponse({ type: CheckoutResponseDto })
  @ApiResponse({
    status: 400,
    description:
      '`SAVERS_IDEMPOTENCY_KEY_REQUIRED` · validation · `SAVERS_TERMS_REQUIRED` { termsVersion } · ' +
      '`SAVERS_DELIVERY_NOT_SUPPORTED` · `SAVERS_INCOMPATIBLE_LINES`',
  })
  @ApiResponse({ status: 403, description: '`SAVERS_ACCOUNT_INCOMPLETE` { missing: ["name"] }' })
  @ApiResponse({
    status: 409,
    description:
      '`SAVERS_PRICE_CHANGED` { totalMinor } (show the new total, confirm, new key) · `SAVERS_INSUFFICIENT_STOCK` ' +
      '{ listingId, available } · `SAVERS_LISTING_NOT_AVAILABLE` { listingId } · `SAVERS_PURCHASE_LIMIT` ' +
      '{ listingId, limit, alreadyBought } · `SAVERS_IDEMPOTENCY_CONFLICT` · `SAVERS_RESERVATION_EXPIRED` { orderId }',
  })
  @ApiResponse(RATE_429)
  @ApiResponse({ status: 503, description: '`SAVERS_PAYMENT_FAILED` (retry same key) · `SAVERS_UPSTREAM_UNAVAILABLE`' })
  checkout(@SaversUserId() userId: string, @IdempotencyKey() key: string, @SaversBody() body: CheckoutBodyDto) {
    return this.orders.checkout(userId, key, body);
  }

  @Post('orders/:id/payment-status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'C08 after the payment sheet: ask svforb to check the payment (no body, no key, safe to repeat)',
  })
  @ApiOkResponse({ type: PaymentStatusResponseDto })
  @ApiResponse(NOT_YOURS_404)
  @ApiResponse(UPSTREAM_503)
  paymentStatus(@SaversUserId() userId: string, @Param() p: OrderIdParamDto) {
    return this.orders.paymentStatus(userId, p.id);
  }

  @Get('orders')
  @ApiOperation({ summary: 'My Orders (C12): scope ACTIVE | PAST | GIFTS, paginated (pageSize ≤ 100, default 25)' })
  @ApiOkResponse({ description: '`{ rows: [OrderRow], pagination }` (CONTRACT §C.7; no money for GIFT_RECIPIENT)' })
  @ApiResponse({ status: 400, description: 'scope missing or invalid' })
  @ApiResponse(UPSTREAM_503)
  list(@SaversUserId() userId: string, @Query() q: OrdersQueryDto) {
    return this.orders.list(userId, q);
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'Order detail incl. collection code for the authorised holder (CONTRACT §C.7)' })
  @ApiOkResponse({ description: 'Order detail. GIFT_RECIPIENT: no money at all; savingMinor: purchaser only' })
  @ApiResponse(NOT_YOURS_404)
  @ApiResponse(UPSTREAM_503)
  detail(@SaversUserId() userId: string, @Param() p: OrderIdParamDto) {
    return this.orders.detail(userId, p.id);
  }

  @Get('orders/:id/status')
  @ApiOperation({ summary: 'C10 live status, poll every 5 s (cached 2 s per order and user; events refresh it)' })
  @ApiOkResponse({ type: OrderStatusResponseDto })
  @ApiResponse(NOT_YOURS_404)
  @ApiResponse(UPSTREAM_503)
  status(@SaversUserId() userId: string, @Param() p: OrderIdParamDto) {
    return this.orders.status(userId, p.id);
  }

  @Get('orders/:id/cancel-preview')
  @ApiOperation({ summary: 'C12.1 can I cancel, until when, and what is refunded (purchaser only)' })
  @ApiOkResponse({ type: CancelPreviewResponseDto })
  @ApiResponse(NOT_YOURS_404)
  @ApiResponse(UPSTREAM_503)
  cancelPreview(@SaversUserId() userId: string, @Param() p: OrderIdParamDto) {
    return this.orders.cancelPreview(userId, p.id);
  }

  @Post('orders/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'cancel', limit: 10, windowSeconds: 60 })
  @ApiIdempotencyKey()
  @ApiOperation({ summary: 'C12.1 cancel before the cut-off (R-ORD-20/21); a repeat returns the same 200' })
  @ApiBody({ type: CancelBodyDto })
  @ApiOkResponse({ type: CancelResponseDto })
  @ApiResponse(KEY_400)
  @ApiResponse(NOT_YOURS_404)
  @ApiResponse({ status: 409, description: '`SAVERS_CANCEL_TOO_LATE` { cancelCutoffAt } · ' + STATE_409 })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  cancel(
    @SaversUserId() userId: string,
    @Param() p: OrderIdParamDto,
    @IdempotencyKey() key: string,
    @SaversBody() body: CancelBodyDto,
  ) {
    return this.orders.cancel(userId, p.id, key, body.reason);
  }

  @Post('orders/:id/acknowledge-receipt')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'ack', limit: 20, windowSeconds: 60 })
  @ApiIdempotencyKey()
  @ApiOperation({ summary: 'C11 "I received my food" after a staff handover (food recipient only; idempotent)' })
  @ApiOkResponse({ type: AcknowledgeReceiptResponseDto })
  @ApiResponse(KEY_400)
  @ApiResponse({ status: 403, description: '`SAVERS_NOT_AUTHORISED_COLLECTOR`' })
  @ApiResponse(NOT_YOURS_404)
  @ApiResponse({ status: 409, description: '`SAVERS_RECEIPT_ACK_NOT_REQUIRED` { status, redemptionMethod }' })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  acknowledgeReceipt(@SaversUserId() userId: string, @Param() p: OrderIdParamDto, @IdempotencyKey() key: string) {
    return this.orders.acknowledgeReceipt(userId, p.id, key);
  }
}
