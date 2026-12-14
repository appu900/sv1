import { Controller, HttpCode, HttpStatus, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import { OrderIdParamDto } from '../orders/orders.dto';
import {
  CreateIssueBodyDto,
  IssueResponseDto,
  LineIdParamDto,
  PresignBodyDto,
  PresignResponseDto,
  RatingBodyDto,
  RatingResponseDto,
} from './feedback.dto';
import { FeedbackService } from './feedback.service';

const UPSTREAM_503 = { status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE`: svforb unreachable. Retry.' };
const RATE_429 = { status: 429, description: '`SAVERS_RATE_LIMITED`' };

@ApiTags('savers-orders')
@SaversConsumerController()
@Controller('savers')
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Post('orders/:id/issues')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'issue', limit: 10, windowSeconds: 60 })
  @ApiOperation({
    summary: 'C12.2 report a problem (purchaser of a paid order; one open report per order: a repeat returns it)',
  })
  @ApiBody({ type: CreateIssueBodyDto })
  @ApiOkResponse({ type: IssueResponseDto })
  @ApiResponse({ status: 400, description: 'validation; an `uploadId` that is not the caller’s (svforb)' })
  @ApiResponse({ status: 404, description: 'Not the caller’s paid order' })
  @ApiResponse({ status: 409, description: '`SAVERS_ISSUE_WINDOW_CLOSED` { closedAt }' })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  createIssue(@SaversUserId() userId: string, @Param() p: OrderIdParamDto, @SaversBody() body: CreateIssueBodyDto) {
    return this.feedback.createIssue(userId, p.id, body);
  }

  @Post('uploads/presign')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'presign', limit: 10, windowSeconds: 60 })
  @ApiOperation({ summary: 'Photo for a problem report: get an upload URL (PUT within 5 minutes), up to 3 per report' })
  @ApiBody({ type: PresignBodyDto })
  @ApiOkResponse({ type: PresignResponseDto })
  @ApiResponse({ status: 400, description: 'contentType not JPEG, PNG, WebP or HEIC/HEIF' })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  presign(@SaversUserId() userId: string, @SaversBody() body: PresignBodyDto) {
    return this.feedback.presign(userId, body.contentType);
  }

  @Put('order-lines/:lineId/rating')
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'rating', limit: 30, windowSeconds: 60 })
  @ApiOperation({ summary: 'Five-fork rating of a collected line (food recipient only; again → replaced)' })
  @ApiBody({ type: RatingBodyDto })
  @ApiOkResponse({ type: RatingResponseDto })
  @ApiResponse({ status: 400, description: 'score not an integer 1–5' })
  @ApiResponse({
    status: 403,
    description: '`SAVERS_RATING_NOT_ALLOWED` (not collected yet, or not the food recipient)',
  })
  @ApiResponse({ status: 404, description: 'Unknown line, or no relation to its order' })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  rate(@SaversUserId() userId: string, @Param() p: LineIdParamDto, @SaversBody() body: RatingBodyDto) {
    return this.feedback.rate(userId, p.lineId, body.score);
  }
}
