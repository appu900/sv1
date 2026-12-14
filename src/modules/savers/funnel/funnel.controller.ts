import { Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import { FunnelEventBodyDto } from './funnel.dto';
import { FunnelService } from './funnel.service';

@ApiTags('savers-analytics')
@SaversConsumerController()
@Controller('savers')
export class FunnelController {
  constructor(private readonly funnel: FunnelService) {}

  @Post('events')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'funnel', limit: 60, windowSeconds: 60 })
  @ApiOperation({
    summary: 'Funnel capture from the app (R-RPT-13): Savers tab opened, Savers notification opened',
    description: 'Always 202 once valid; stored in the background (a storage problem never fails the app).',
  })
  @ApiBody({ type: FunnelEventBodyDto })
  @ApiAcceptedResponse({ description: 'No body' })
  @ApiResponse({ status: 400, description: 'validation' })
  @ApiResponse({ status: 429, description: '`SAVERS_RATE_LIMITED`' })
  capture(@SaversUserId() userId: string, @SaversBody() body: FunnelEventBodyDto): void {
    this.funnel.record(userId, body.type, {
      listingId: body.listingId,
      notificationType: body.notificationType,
      source: body.source,
    });
  }
}
