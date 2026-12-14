import { Injectable } from '@nestjs/common';
import { SaversConfig } from '../common/savers.config';
import { SaversEventEnvelope } from '../events/event-envelope';
import { HandleResult, processed, SaversEventHandler, skipped } from '../events/event-handlers.registry';
import { str } from '../events/handlers/event-data';
import { ListingSignal, NearbyService } from './nearby.service';

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function listingSignal(e: SaversEventEnvelope, restocked: boolean): ListingSignal | null {
  const d = e.data;
  const listingId = str(d.listingId);
  const siteRef = str(d.siteRef);
  const lat = finite(d.lat);
  const lng = finite(d.lng);
  const collectionEnd = str(d.collectionEnd);
  if (!listingId || !siteRef || lat === null || lng === null || !collectionEnd) return null;
  if (Number.isNaN(new Date(collectionEnd).getTime())) return null;
  return {
    listingId,
    siteRef,
    lat,
    lng,
    categoryKey: str(d.categoryKey),
    collectionEnd,
    siteTimezone: str(d.siteTimezone),
    isNewRetailer: d.isNewRetailer === true,
    restocked,
  };
}

/** Decorated so its constructor's parameter types are emitted for Nest to inject into the subclasses. */
@Injectable()
abstract class ListingHandler implements SaversEventHandler {
  abstract readonly type: string;
  protected abstract readonly restocked: boolean;

  constructor(
    private readonly config: SaversConfig,
    private readonly nearby: NearbyService,
  ) {}

  async handle(e: SaversEventEnvelope): Promise<HandleResult> {
    if (!this.config.discoveryNotificationsEnabled) return skipped('discovery notifications off');
    const sig = listingSignal(e, this.restocked);
    if (!sig) return skipped('incomplete listing');
    if (new Date(sig.collectionEnd).getTime() <= Date.now()) return skipped('collection over');
    await this.nearby.onListing(sig);
    return processed();
  }
}

/** `savers.listing.published` (incl. relists and new retailers). */
@Injectable()
export class ListingPublishedHandler extends ListingHandler {
  readonly type = 'savers.listing.published';
  protected readonly restocked = false;
}

/** `savers.listing.restocked`: remaining went 0 → > 0 on a live listing ("back in stock"). */
@Injectable()
export class ListingRestockedHandler extends ListingHandler {
  readonly type = 'savers.listing.restocked';
  protected readonly restocked = true;
}
