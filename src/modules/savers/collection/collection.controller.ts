import { Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiIdempotencyKey, IdempotencyKey } from '../common/idempotency-key';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { OrderIdParamDto } from '../orders/orders.dto';
import { CollectResponseDto, PostCollectionResponseDto } from './collection.dto';
import { CollectionService } from './collection.service';

@ApiTags('savers-orders')
@SaversConsumerController()
@Controller('savers/orders')
export class CollectionController {
  constructor(private readonly collection: CollectionService) {}

  @Post(':id/collect')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'collect', limit: 20, windowSeconds: 60 })
  @ApiIdempotencyKey()
  @ApiOperation({ summary: 'C10 "Swipe to collect" (svforb redeem). Same key → same 200' })
  @ApiOkResponse({ type: CollectResponseDto })
  @ApiResponse({ status: 400, description: '`SAVERS_IDEMPOTENCY_KEY_REQUIRED`' })
  @ApiResponse({ status: 403, description: '`SAVERS_NOT_AUTHORISED_COLLECTOR` (access revoked)' })
  @ApiResponse({ status: 404, description: 'Not an order the caller may collect' })
  @ApiResponse({
    status: 409,
    description:
      '`SAVERS_ALREADY_COLLECTED` { collectedAt, method } · `SAVERS_NOT_IN_WINDOW` { collectionStart, collectionEnd, ' +
      'lateUntil } · `SAVERS_NO_SHOW_FINAL` · `SAVERS_ORDER_CANCELLED` · `SAVERS_ORDER_REFUNDED`',
  })
  @ApiResponse({ status: 429, description: '`SAVERS_RATE_LIMITED`' })
  @ApiResponse({ status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE`' })
  collect(@SaversUserId() userId: string, @Param() p: OrderIdParamDto, @IdempotencyKey() key: string) {
    return this.collection.collect(userId, p.id, key);
  }

  @Get(':id/post-collection')
  @ApiOperation({
    summary: 'C11/C14 after collecting: what you saved, what went into My Kitchen, recipes to cook (food recipient)',
  })
  @ApiOkResponse({ type: PostCollectionResponseDto })
  @ApiResponse({ status: 404, description: 'Not an order the caller may see' })
  @ApiResponse({ status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE` (only while not ready)' })
  postCollection(@SaversUserId() userId: string, @Param() p: OrderIdParamDto) {
    return this.collection.postCollection(userId, p.id);
  }
}
