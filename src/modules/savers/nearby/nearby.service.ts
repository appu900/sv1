import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { SaversDiscoveryTime } from '../../../database/schemas/savers-preferences.schema';
import { SaversConfig } from '../common/savers.config';
import { SAVERS_DEEP_LINK } from '../events/events.constants';
import { COPY, PUSH_TYPE } from '../events/savers-copy';
import { formatMoney, formatWindow } from '../events/savers-format';
import { SAVERS_PUSH, SaversPush } from '../integrations/ports';
import { SVFORB_API, SvforbApi } from '../svforb/svforb.api';
import { SvforbOfferDetail } from '../svforb/svforb.types';
import { Candidate, NearbyCandidatesRepository } from './nearby-candidates.repository';
import { DISCOVERY_BATCH, DISCOVERY_JOB, discoveryJobId, SAVERS_DISCOVERY_QUEUE } from './nearby.constants';
import { NotifyGate } from './notify-gate';
import { laterSlotStarts, localDay, slotAt } from './time-slots';

/** What a listing event tells the matcher (CONTRACT §F `savers.listing.published` / `restocked`). */
export interface ListingSignal {
  listingId: string;
  siteRef: string;
  lat: number;
  lng: number;
  categoryKey: string | null;
  collectionEnd: string;
  siteTimezone: string | null;
  isNewRetailer: boolean;
  restocked: boolean;
}

export type RunOutcome = 'SENT' | 'OFF' | 'OVER' | 'OUTSIDE_SLOT' | 'GONE';

export interface RunResult {
  outcome: RunOutcome;
  favourites: number;
  nearby: number;
  notified: number;
  ms: number;
}

/**
 * V6 discovery notifications (SPEC §9; ARCHITECTURE §6). On a listing event: if the shop's local time is inside
 * lunch or dinner, match and send now; also queue a run at each later slot start (today and tomorrow) before the
 * collection ends, for people who only want the other slot or who were capped earlier. Each run re-checks that the
 * offer is still buyable (svforb), then: favourite-shop people (no radius) and nearby people → Redis gate (repeat
 * suppression + daily cap, atomic) → push in batches of 500. At most once per person and listing.
 */
@Injectable()
export class NearbyService {
  private readonly logger = new Logger(NearbyService.name);

  constructor(
    private readonly config: SaversConfig,
    private readonly candidates: NearbyCandidatesRepository,
    private readonly gate: NotifyGate,
    @Inject(SAVERS_PUSH) private readonly push: SaversPush,
    @Inject(SVFORB_API) private readonly svforb: SvforbApi,
    @InjectQueue(SAVERS_DISCOVERY_QUEUE) private readonly queue: Queue,
  ) {}

  /** Returns what happened now plus how many later runs were queued. */
  async onListing(sig: ListingSignal, now = new Date()): Promise<{ now: RunResult | null; scheduled: number }> {
    const slot = slotAt(now, sig.siteTimezone);
    const result = slot ? await this.run(sig, slot, now) : null;
    let scheduled = 0;
    for (const later of laterSlotStarts(now, sig.siteTimezone, new Date(sig.collectionEnd))) {
      await this.queue.add(
        DISCOVERY_JOB,
        { sig, slot: later.slot },
        {
          jobId: discoveryJobId(sig.listingId, later.slot, localDay(later.at, sig.siteTimezone)),
          delay: Math.max(0, later.at.getTime() - now.getTime()),
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: { count: 2_000 },
          removeOnFail: { age: 7 * 24 * 3600 },
        },
      );
      scheduled++;
    }
    return { now: result, scheduled };
  }

  async run(sig: ListingSignal, slot: SaversDiscoveryTime, now = new Date()): Promise<RunResult> {
    const started = Date.now();
    const done = (outcome: RunOutcome, favourites = 0, nearby = 0, notified = 0): RunResult => {
      const r = { outcome, favourites, nearby, notified, ms: Date.now() - started };
      this.logger.log(JSON.stringify({ msg: 'savers discovery run', listingId: sig.listingId, slot, ...r }));
      return r;
    };
    if (!this.config.discoveryNotificationsEnabled) return done('OFF');
    if (new Date(sig.collectionEnd).getTime() <= now.getTime()) return done('OVER');
    if (slotAt(now, sig.siteTimezone) !== slot) return done('OUTSIDE_SLOT');

    const offer = await this.liveOffer(sig.listingId);
    if (!offer) return done('GONE');

    const favourites = await this.candidates.favourites(sig.siteRef, slot, now);
    const favIds = new Set(favourites.map((c) => c.userId));
    const nearby = (
      await this.candidates.nearby({ lng: sig.lng, lat: sig.lat, categoryKey: sig.categoryKey, slot, now })
    ).filter((c) => !favIds.has(c.userId));

    const day = localDay(now, sig.siteTimezone);
    const text = this.offerText(offer, sig);
    const business = offer.businessName || offer.siteName;
    const data = { listingId: sig.listingId };
    const deepLink = SAVERS_DEEP_LINK.offer(sig.listingId);
    let notified = 0;
    notified += await this.sendGroup(sig.listingId, day, favourites, {
      ...(sig.restocked ? COPY.offerRestocked(business, text) : COPY.offerFavourite(business, text)),
      data: { ...data, type: sig.restocked ? PUSH_TYPE.OFFER_RESTOCKED : PUSH_TYPE.OFFER_FAVOURITE },
      deepLink,
    });
    const nearbyCopy = sig.restocked
      ? { ...COPY.offerRestocked(business, text), type: PUSH_TYPE.OFFER_RESTOCKED }
      : sig.isNewRetailer
        ? { ...COPY.offerNewRetailer(business, text), type: PUSH_TYPE.OFFER_NEW_RETAILER }
        : { ...COPY.offerNearby(business, text), type: PUSH_TYPE.OFFER_NEARBY };
    notified += await this.sendGroup(sig.listingId, day, nearby, {
      title: nearbyCopy.title,
      body: nearbyCopy.body,
      data: { ...data, type: nearbyCopy.type },
      deepLink,
    });
    return done('SENT', favourites.length, nearby.length, notified);
  }

  private async sendGroup(
    listingId: string,
    day: string,
    group: Candidate[],
    message: { title: string; body: string; data: Record<string, string>; deepLink: string },
  ): Promise<number> {
    let sent = 0;
    for (let i = 0; i < group.length; i += DISCOVERY_BATCH) {
      const admitted = await this.gate.admit(listingId, day, group.slice(i, i + DISCOVERY_BATCH));
      if (!admitted.length) continue;
      await this.push.sendMany(admitted, message);
      sent += admitted.length;
    }
    return sent;
  }

  /** The offer as svforb sees it now (name, shop, prices for the copy); null once it is not buyable. */
  private async liveOffer(listingId: string): Promise<SvforbOfferDetail | null> {
    try {
      const offer = await this.svforb.listing(listingId);
      return offer && (offer.remaining ?? 0) > 0 ? offer : null;
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === 404) return null;
      throw e;
    }
  }

  private offerText(offer: SvforbOfferDetail, sig: ListingSignal): string {
    const tz = offer.siteTimezone || sig.siteTimezone || 'Australia/Melbourne';
    const price = formatMoney(offer.saverPriceMinor, offer.currency);
    const usual = formatMoney(offer.referencePriceMinor, offer.currency);
    const when = formatWindow(new Date(offer.collectionStart), new Date(offer.collectionEnd), tz);
    return `${offer.name}: ${price} instead of ${usual}. Collect ${when}.`;
  }
}
