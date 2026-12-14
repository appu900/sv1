import { Controller, Get, HttpCode, HttpStatus, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversRateLimit, SaversRateLimitGuard } from '../common/rate-limit.guard';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import { LastKnownLocationDto } from '../locations/locations.dto';
import { PreferencesResponseDto, UpdatePreferencesDto } from './preferences.dto';
import { PreferencesService } from './preferences.service';

@ApiTags('savers-preferences')
@SaversConsumerController()
@Controller('savers')
export class PreferencesController {
  constructor(private readonly prefs: PreferencesService) {}

  @Get('preferences')
  @ApiOperation({ summary: 'Savers notification preferences and consents (defaults until first saved)' })
  @ApiOkResponse({ type: PreferencesResponseDto })
  get(@SaversUserId() userId: string) {
    return this.prefs.get(userId);
  }

  @Put('preferences')
  @ApiOperation({
    summary: 'Update preferences (send only what changed)',
    description: 'locationConsent=false also deletes the stored last-known location.',
  })
  @ApiBody({ type: UpdatePreferencesDto })
  @ApiOkResponse({ type: PreferencesResponseDto })
  @ApiResponse({ status: 400, description: 'Out of range (radius 1–25, maxPerDay 1–5), unknown time, unknown field' })
  update(@SaversUserId() userId: string, @SaversBody() dto: UpdatePreferencesDto) {
    return this.prefs.update(userId, dto);
  }

  @Post('locations/last-known')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(SaversRateLimitGuard)
  @SaversRateLimit({ name: 'last-known', limit: 30, windowSeconds: 60 })
  @ApiOperation({
    summary: 'Store the consented foreground location for nearby notifications (overwritten, never a history)',
  })
  @ApiBody({ type: LastKnownLocationDto })
  @ApiResponse({ status: 204, description: 'Stored' })
  @ApiResponse({
    status: 403,
    description: '`SAVERS_LOCATION_CONSENT_REQUIRED`: locationConsent is off; nothing stored',
  })
  @ApiResponse({ status: 429, description: 'More than 30 a minute' })
  async lastKnown(@SaversUserId() userId: string, @SaversBody() dto: LastKnownLocationDto): Promise<void> {
    await this.prefs.saveLastKnown(userId, dto.lat, dto.lng);
  }
}
