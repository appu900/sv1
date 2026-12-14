import { Controller, Delete, Get, HttpCode, HttpStatus, Param, UseGuards } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { PaymentMethodIdParamDto, PaymentMethodsPageDto } from './payment-methods.dto';
import { PaymentMethodsService } from './payment-methods.service';

const UPSTREAM_503 = { status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE`: svforb unreachable. Retry.' };

@ApiTags('savers-account')
@SaversConsumerController()
@Controller('savers/payment-methods')
export class PaymentMethodsController {
  constructor(private readonly cards: PaymentMethodsService) {}

  @Get()
  @ApiOperation({ summary: 'Saved cards, newest first (one page; empty before the first checkout)' })
  @ApiOkResponse({ type: PaymentMethodsPageDto })
  @ApiResponse(UPSTREAM_503)
  list(@SaversUserId() userId: string) {
    return this.cards.list(userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'card-delete', limit: 10, windowSeconds: 60 })
  @ApiOperation({ summary: 'Remove a saved card' })
  @ApiNoContentResponse()
  @ApiResponse({ status: 404, description: 'Not one of the caller’s cards' })
  @ApiResponse({ status: 429, description: '`SAVERS_RATE_LIMITED`' })
  @ApiResponse(UPSTREAM_503)
  async remove(@SaversUserId() userId: string, @Param() p: PaymentMethodIdParamDto): Promise<void> {
    await this.cards.remove(userId, p.id);
  }
}
