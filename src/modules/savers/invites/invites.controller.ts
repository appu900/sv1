import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import { OrderIdParamDto } from '../orders/orders.dto';
import {
  AcceptInviteResponseDto,
  CreateInviteBodyDto,
  CreateInviteResponseDto,
  InviteIdParamDto,
  InviteStatusResponseDto,
  InviteTokenBodyDto,
  InviteTokenQueryDto,
  ResolveInviteResponseDto,
} from './invites.dto';
import { InvitesService } from './invites.service';

const UPSTREAM_503 = { status: 503, description: '`SAVERS_UPSTREAM_UNAVAILABLE`: svforb unreachable. Retry.' };
const RATE_429 = { status: 429, description: '`SAVERS_RATE_LIMITED`' };
const LINK_ERRORS = [
  { status: 404, description: '`SAVERS_INVITE_INVALID` (unknown, revoked, declined, own link, order over)' },
  { status: 409, description: '`SAVERS_INVITE_ALREADY_CLAIMED`' },
  { status: 410, description: '`SAVERS_INVITE_EXPIRED`' },
];
const STATE_409 =
  '`SAVERS_ALREADY_COLLECTED` · `SAVERS_NO_SHOW_FINAL` · `SAVERS_ORDER_CANCELLED` · `SAVERS_ORDER_REFUNDED` · ' +
  '`SAVERS_NOT_IN_WINDOW` (deadline passed)';

@ApiTags('savers-gifts')
@SaversConsumerController()
@Controller('savers')
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Post('orders/:id/invites')
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'invite', limit: 10, windowSeconds: 60 })
  @ApiOperation({
    summary: 'C08B/C08C share link for a nominee or a gift (purchaser only; replaces any earlier link)',
    description: 'No Idempotency-Key: each call makes a new link and revokes the previous one (svforb C.6).',
  })
  @ApiBody({ type: CreateInviteBodyDto })
  @ApiCreatedResponse({ type: CreateInviteResponseDto })
  @ApiResponse({ status: 400, description: 'validation (GIFT needs recipientName 1–80; message ≤ 150)' })
  @ApiResponse({ status: 404, description: 'Not the caller’s order' })
  @ApiResponse({ status: 409, description: STATE_409 })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  create(@SaversUserId() userId: string, @Param() p: OrderIdParamDto, @SaversBody() body: CreateInviteBodyDto) {
    return this.invites.create(userId, p.id, body);
  }

  @Post('invites/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'invite', limit: 10, windowSeconds: 60 })
  @ApiOperation({
    summary: 'Take the link back / "Collect it myself" (purchaser only; an ended link returns its status)',
  })
  @ApiOkResponse({ type: InviteStatusResponseDto })
  @ApiResponse({ status: 404, description: 'Not the caller’s invite' })
  @ApiResponse({ status: 409, description: STATE_409 })
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  revoke(@SaversUserId() userId: string, @Param() p: InviteIdParamDto) {
    return this.invites.revoke(userId, p.id);
  }

  @Get('invites/resolve')
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'invite-link', limit: 30, windowSeconds: 60 })
  @ApiOperation({
    summary: 'C09 gift / nominee landing for a signed-in user (sign in first, then call with the link token)',
    description: 'Never contains a price or any money field. The token is never logged.',
  })
  @ApiOkResponse({ type: ResolveInviteResponseDto })
  @ApiResponse({ status: 400, description: 'token missing or malformed' })
  @ApiResponse(LINK_ERRORS[0])
  @ApiResponse(LINK_ERRORS[1])
  @ApiResponse(LINK_ERRORS[2])
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  resolve(@SaversUserId() userId: string, @Query() q: InviteTokenQueryDto) {
    return this.invites.resolve(userId, q.token);
  }

  @Post('invites/accept')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'invite-link', limit: 30, windowSeconds: 60 })
  @ApiOperation({ summary: 'C09.1 claim the gift / accept collecting (the same user again → the same 200)' })
  @ApiBody({ type: InviteTokenBodyDto })
  @ApiOkResponse({ type: AcceptInviteResponseDto })
  @ApiResponse(LINK_ERRORS[0])
  @ApiResponse(LINK_ERRORS[1])
  @ApiResponse(LINK_ERRORS[2])
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  accept(@SaversUserId() userId: string, @SaversBody() body: InviteTokenBodyDto) {
    return this.invites.accept(userId, body.token);
  }

  @Post('invites/decline')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'invite-link', limit: 30, windowSeconds: 60 })
  @ApiOperation({ summary: 'C09.2 "No thanks" (before accepting; a repeat → the same 200)' })
  @ApiBody({ type: InviteTokenBodyDto })
  @ApiOkResponse({ type: InviteStatusResponseDto })
  @ApiResponse(LINK_ERRORS[0])
  @ApiResponse(LINK_ERRORS[1])
  @ApiResponse(LINK_ERRORS[2])
  @ApiResponse(RATE_429)
  @ApiResponse(UPSTREAM_503)
  decline(@SaversUserId() userId: string, @SaversBody() body: InviteTokenBodyDto) {
    return this.invites.decline(userId, body.token);
  }
}
