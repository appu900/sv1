import { Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiHeader, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { SaversEnabledGuard } from '../common/savers-enabled.guard';
import { SaversEventsHmacGuard } from './events-hmac.guard';
import { EventsIngestService } from './events-ingest.service';

const H = (name: string, description: string) => ApiHeader({ name, required: true, description });

/** CONTRACT §H: svforb's outbox delivers §F events here. Not for apps. */
@ApiTags('savers-internal')
@Controller('internal/savers')
@UseGuards(SaversEnabledGuard, SaversEventsHmacGuard)
export class SaversEventsController {
  constructor(private readonly ingest: EventsIngestService) {}

  @Post('events')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'svforb → sv1 event batch (HMAC, CONTRACT §F/§H)',
    description:
      'Body `{ events: [envelope] }` (≤ 100). Each event is stored once by `eventId` and handled asynchronously. Reply ' +
      '`{ accepted: [eventId] }`; anything not accepted is sent again by svforb. Duplicates are accepted without ' +
      'reprocessing; unknown types are accepted and skipped.',
  })
  @H('X-Saveful-Key-Id', '`SVFORB_EVENTS_KEY_ID`')
  @H('X-Saveful-Timestamp', 'ms since epoch, ±300 s')
  @H('X-Saveful-Nonce', 'uuid, single use (10 min)')
  @H('X-Saveful-Signature', 'hex HMAC-SHA256 (ARCHITECTURE §4)')
  @ApiBody({
    schema: {
      example: { events: [{ eventId: 'uuid', type: 'savers.order.paid', occurredAt: '…', version: 1, data: {} }] },
    },
  })
  @ApiOkResponse({ schema: { example: { accepted: ['a59f7241-eabb-4842-b4ad-cc181068145a'] } } })
  @ApiResponse({ status: 400, description: 'Not `{ events: [] }`, or more than 100 events' })
  @ApiResponse({
    status: 401,
    description: '`INTERNAL_AUTH_INVALID`: bad/missing signature, stale timestamp, replayed nonce',
  })
  @ApiResponse({ status: 404, description: 'SAVERS_ENABLED=false' })
  receive(@Req() req: Request): Promise<{ accepted: string[] }> {
    return this.ingest.ingest(req.body);
  }
}
