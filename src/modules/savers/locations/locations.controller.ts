import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PageQueryDto } from '../common/pagination';
import { SaversConsumerController, SaversUserId } from '../common/savers-auth';
import { SaversBody } from '../common/savers-validation';
import {
  CreateLocationDto,
  LocationIdParamDto,
  LocationResponseDto,
  LocationsPageDto,
  UpdateLocationDto,
} from './locations.dto';
import { LocationsService } from './locations.service';

@ApiTags('savers-locations')
@SaversConsumerController()
@Controller('savers/locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @ApiOperation({ summary: 'Saved places (oldest first)' })
  @ApiOkResponse({ type: LocationsPageDto })
  list(@SaversUserId() userId: string, @Query() q: PageQueryDto) {
    return this.locations.list(userId, q);
  }

  @Post()
  @ApiOperation({ summary: 'Save a place (the first one becomes the default)' })
  @ApiBody({ type: CreateLocationDto })
  @ApiCreatedResponse({ type: LocationResponseDto })
  @ApiResponse({ status: 400, description: 'Validation (label 1–40, address 1–200, lat/lng)' })
  @ApiResponse({ status: 409, description: '`SAVERS_LOCATION_LIMIT`: already 10 places' })
  create(@SaversUserId() userId: string, @SaversBody() dto: CreateLocationDto) {
    return this.locations.create(userId, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Edit a place; isDefault=true makes it the default' })
  @ApiBody({ type: UpdateLocationDto })
  @ApiOkResponse({ type: LocationResponseDto })
  @ApiResponse({ status: 404, description: 'SAVERS_LOCATION_NOT_FOUND: not one of your places' })
  update(@SaversUserId() userId: string, @Param() p: LocationIdParamDto, @SaversBody() dto: UpdateLocationDto) {
    return this.locations.update(userId, p.id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a place (deleting the default promotes the oldest remaining one)' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 404, description: 'SAVERS_LOCATION_NOT_FOUND: not one of your places' })
  async delete(@SaversUserId() userId: string, @Param() p: LocationIdParamDto): Promise<void> {
    await this.locations.delete(userId, p.id);
  }
}
