import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SaversFunnelDaily } from '../../../database/schemas/savers-funnel-daily.schema';
import { SaversFunnelEvent } from '../../../database/schemas/savers-funnel-event.schema';
import { localDay, localTimeOnDay } from '../nearby/time-slots';

export const FUNNEL_TZ = 'Australia/Melbourne';
const DAY_MS = 24 * 3600 * 1000;

type Row = { userId: Types.ObjectId; type: string; at: Date; market: string };

/** [start, end) of a Melbourne calendar day `yyyy-mm-dd`, DST-safe. */
export function melbourneDayRange(day: string): { start: Date; end: Date } {
  const noonUtc = new Date(`${day}T02:00:00.000Z`); // 12:00 or 13:00 in Melbourne: same local day
  const start = localTimeOnDay(noonUtc, FUNNEL_TZ, 0);
  const nextNoon = new Date(noonUtc.getTime() + DAY_MS);
  const end = localTimeOnDay(nextNoon, FUNNEL_TZ, 0);
  return { start, end };
}

/**
 * Nightly `savers_funnel_daily` (R-RPT-13), per Melbourne day and market (the user's country). Rebuilds a day from
 * the events (upsert per date+market), so running it twice, or again the next night, gives the same rows.
 */
@Injectable()
export class FunnelRollupService {
  private readonly logger = new Logger(FunnelRollupService.name);

  constructor(
    @InjectModel(SaversFunnelEvent.name) private readonly events: Model<SaversFunnelEvent>,
    @InjectModel(SaversFunnelDaily.name) private readonly daily: Model<SaversFunnelDaily>,
  ) {}

  /** The nightly run: yesterday and the day before (late conversions within 24 h complete the earlier day). */
  async nightly(now = new Date()): Promise<string[]> {
    const days = [
      localDay(new Date(now.getTime() - DAY_MS), FUNNEL_TZ),
      localDay(new Date(now.getTime() - 2 * DAY_MS), FUNNEL_TZ),
    ];
    const done: string[] = [];
    for (const d of days) {
      try {
        await this.rollup(d);
        done.push(d);
      } catch (e) {
        // A sweep never throws: the next night recomputes the day.
        this.logger.error(JSON.stringify({ msg: 'savers funnel rollup failed', day: d, error: (e as Error).message }));
      }
    }
    return done;
  }

  async rollup(day: string): Promise<number> {
    const { start, end } = melbourneDayRange(day);
    // The day's events plus ORDER_PAID up to 24 h later (notification conversions), with each user's market.
    const rows = await this.events
      .aggregate<Row>([
        {
          $match: {
            $or: [
              { at: { $gte: start, $lt: end } },
              { type: 'ORDER_PAID', at: { $gte: end, $lt: new Date(end.getTime() + DAY_MS) } },
            ],
          },
        },
        { $project: { _id: 0, userId: 1, type: 1, at: 1 } },
        {
          $lookup: {
            from: 'users',
            localField: 'userId',
            foreignField: '_id',
            as: 'u',
            pipeline: [{ $project: { country: 1 } }],
          },
        },
        { $project: { userId: 1, type: 1, at: 1, market: { $ifNull: [{ $first: '$u.country' }, 'UNKNOWN'] } } },
      ])
      .exec();

    const byMarket = new Map<string, Row[]>();
    for (const r of rows) {
      const m = String(r.market || 'UNKNOWN').toUpperCase();
      if (!byMarket.has(m)) byMarket.set(m, []);
      byMarket.get(m)!.push(r);
    }
    let written = 0;
    for (const [market, all] of byMarket) {
      const today = all.filter((r) => r.at >= start && r.at < end);
      if (!today.length) continue;
      const users = (type?: string) =>
        new Set(today.filter((r) => !type || r.type === type).map((r) => String(r.userId))).size;
      const opens = today.filter((r) => r.type === 'NOTIFICATION_OPENED');
      const paid = all.filter((r) => r.type === 'ORDER_PAID');
      const converted = opens.filter((o) =>
        paid.some(
          (p) =>
            String(p.userId) === String(o.userId) &&
            p.at.getTime() >= o.at.getTime() &&
            p.at.getTime() <= o.at.getTime() + DAY_MS,
        ),
      ).length;
      await this.daily.updateOne(
        { date: day, market },
        {
          $set: {
            visitors: users(),
            discoverUsers: users('DISCOVER_VIEWED'),
            listingViewers: users('LISTING_VIEWED'),
            checkoutStarters: users('CHECKOUT_STARTED'),
            purchasers: users('ORDER_PAID'),
            notificationOpens: opens.length,
            notificationPurchases: converted,
          },
        },
        { upsert: true },
      );
      written++;
    }
    return written;
  }
}
