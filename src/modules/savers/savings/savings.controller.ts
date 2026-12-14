import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SavingsQueryDto, SavingsResponseDto } from './savings.dto';
import { SavingsService } from './savings.service';

@ApiTags('savers-account')
@SaversConsumerController()
@Controller('savers/savings')
export class SavingsController {
  constructor(private readonly savings: SavingsService) {}

  @Get()
  @ApiOperation({ summary: 'C13 My Savings: Savers purchases (after refunds) + cooking savings from Track' })
  @ApiOkResponse({ type: SavingsResponseDto })
  @ApiResponse({ status: 400, description: 'period not WEEK, MONTH, YEAR or ALL' })
  get(@SaversUserId() userId: string, @Query() q: SavingsQueryDto) {
    return this.savings.get(userId, q.period ?? 'ALL');
  }
}
