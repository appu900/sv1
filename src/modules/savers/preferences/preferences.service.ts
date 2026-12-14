import { HttpStatus, Injectable } from '@nestjs/common';
import { saversError } from '../common/savers.errors';
import { UpdatePreferencesDto } from './preferences.dto';
import { PreferencesRepository, PreferencesRow } from './preferences.repository';

export const DEFAULT_PREFERENCES: PreferencesRow = {
  notifyFavourites: true,
  discovery: {
    enabled: false,
    radiusKm: 5,
    categories: [],
    times: ['LUNCH', 'DINNER'],
    maxPerDay: 2,
    pausedUntil: null,
  },
  locationConsent: false,
  marketingConsent: false,
  lastKnownLocation: null,
};

/** DEFAULT_PREFERENCES as dotted paths, for `$setOnInsert`. */
export const FLAT_DEFAULTS: Record<string, unknown> = {
  notifyFavourites: DEFAULT_PREFERENCES.notifyFavourites,
  ...Object.fromEntries(Object.entries(DEFAULT_PREFERENCES.discovery).map(([k, v]) => [`discovery.${k}`, v])),
  locationConsent: DEFAULT_PREFERENCES.locationConsent,
  marketingConsent: DEFAULT_PREFERENCES.marketingConsent,
  lastKnownLocation: null,
};

export const toPreferencesResponse = (p: PreferencesRow) => ({
  notifyFavourites: p.notifyFavourites,
  discovery: {
    enabled: p.discovery.enabled,
    radiusKm: p.discovery.radiusKm,
    categories: p.discovery.categories,
    times: p.discovery.times,
    maxPerDay: p.discovery.maxPerDay,
    pausedUntil: p.discovery.pausedUntil ? new Date(p.discovery.pausedUntil).toISOString() : null,
  },
  locationConsent: p.locationConsent,
  marketingConsent: p.marketingConsent,
});

/** Savers preferences and consents (CONTRACT §G; R-SEC-04: location and marketing consent separate). */
@Injectable()
export class PreferencesService {
  constructor(private readonly repo: PreferencesRepository) {}

  /** Defaults until the user saves something (nothing is written by a read). */
  async get(userId: string) {
    return toPreferencesResponse((await this.repo.find(userId)) ?? DEFAULT_PREFERENCES);
  }

  async update(userId: string, dto: UpdatePreferencesDto) {
    const set: Record<string, unknown> = {};
    const unset: string[] = [];
    if (dto.notifyFavourites !== undefined) set.notifyFavourites = dto.notifyFavourites;
    if (dto.marketingConsent !== undefined) set.marketingConsent = dto.marketingConsent;
    if (dto.locationConsent !== undefined) {
      set.locationConsent = dto.locationConsent;
      if (!dto.locationConsent) unset.push('lastKnownLocation');
    }
    const d = dto.discovery;
    if (d) {
      for (const k of ['enabled', 'radiusKm', 'categories', 'times', 'maxPerDay'] as const) {
        if (d[k] !== undefined) set[`discovery.${k}`] = d[k];
      }
      if (d.pausedUntil !== undefined) set['discovery.pausedUntil'] = d.pausedUntil ? new Date(d.pausedUntil) : null;
    }
    return toPreferencesResponse(await this.repo.patch(userId, set, unset, FLAT_DEFAULTS));
  }

  /** Consented foreground location for nearby notifications; overwritten, never a history. 403 without consent. */
  async saveLastKnown(userId: string, lat: number, lng: number): Promise<void> {
    const stored = await this.repo.setLastKnownIfConsented(userId, lat, lng, new Date());
    if (!stored) {
      throw saversError(
        HttpStatus.FORBIDDEN,
        'SAVERS_LOCATION_CONSENT_REQUIRED',
        'Turn on location for nearby offers first.',
      );
    }
  }
}
