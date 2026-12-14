import { HttpStatus, Injectable } from '@nestjs/common';
import { pageParams, PageQueryDto, toPage } from '../common/pagination';
import { saversError } from '../common/savers.errors';
import { CreateLocationDto, MAX_SAVED_LOCATIONS, UpdateLocationDto } from './locations.dto';
import { LocationRow, LocationsRepository } from './locations.repository';

export const toLocationResponse = (r: LocationRow) => ({
  id: String(r._id),
  label: r.label,
  address: r.address,
  lat: r.location.coordinates[1],
  lng: r.location.coordinates[0],
  isDefault: r.isDefault,
  createdAt: new Date(r.createdAt).toISOString(),
  updatedAt: new Date(r.updatedAt).toISOString(),
});

/** Saved places (C02.1/C03). A user always acts on their own places only. */
@Injectable()
export class LocationsService {
  constructor(private readonly repo: LocationsRepository) {}

  async list(userId: string, q: PageQueryDto) {
    const { page, pageSize, skip } = pageParams(q);
    const { rows, total } = await this.repo.page(userId, skip, pageSize);
    return toPage(rows.map(toLocationResponse), total, page, pageSize);
  }

  async create(userId: string, dto: CreateLocationDto) {
    if ((await this.repo.count(userId)) >= MAX_SAVED_LOCATIONS) {
      throw saversError(
        HttpStatus.CONFLICT,
        'SAVERS_LOCATION_LIMIT',
        `You can save up to ${MAX_SAVED_LOCATIONS} places.`,
        {
          limit: MAX_SAVED_LOCATIONS,
        },
      );
    }
    const row = await this.repo.create(userId, { ...dto, isDefault: dto.isDefault ?? false });
    return toLocationResponse(row);
  }

  async update(userId: string, id: string, dto: UpdateLocationDto) {
    const row = await this.repo.update(userId, id, dto);
    if (!row) throw locationNotFound();
    return toLocationResponse(row);
  }

  async delete(userId: string, id: string): Promise<void> {
    if (!(await this.repo.delete(userId, id))) throw locationNotFound();
  }
}

/** Same answer for "not yours" and "gone": never reveals another user's place ids. */
function locationNotFound() {
  return saversError(HttpStatus.NOT_FOUND, 'SAVERS_LOCATION_NOT_FOUND', 'Saved place not found');
}
