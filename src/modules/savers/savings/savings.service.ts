import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SaversOrderStateDoc } from '../../../database/schemas/savers-order-state.schema';
import { SaversSaving, SaversSavingDocument } from '../../../database/schemas/savers-saving.schema';
import { SAVERS_COOKING, SaversCooking } from '../integrations/ports';
import { SavingsPeriod, SavingsResponseDto } from './savings.dto';
import { lastWeekStarts, weekStart, weeksFrom } from './savings-weeks';

const DAY_MS = 24 * 3600 * 1000;
export const PERIOD_DAYS: Record<SavingsPeriod, number | null> = { WEEK: 7, MONTH: 30, YEAR: 365, ALL: null };

type Totals = { saved: number; retail: number; spent: number; purchases: number; bags: number; items: number };

/**
 * C13 My Savings (R-PST-03, R-GFT-07). From `savers_savings` (one row per person and collected order, already
 * adjusted for refunds) plus Track's cooking figures. Money counts only the user's own purchases; gifts they received
 * count as food (byKind) and show without money. Fully refunded orders (REVERSED) are not purchases.
 */
@Injectable()
export class SavingsService {
  constructor(
    @InjectModel(SaversSaving.name) private readonly model: Model<SaversSavingDocument>,
    @InjectModel(SaversOrderStateDoc.name) private readonly states: Model<SaversOrderStateDoc>,
    @Inject(SAVERS_COOKING) private readonly cooking: SaversCooking,
  ) {}

  async get(userId: string, period: SavingsPeriod = 'ALL', now = new Date()): Promise<SavingsResponseDto> {
    const uid = new Types.ObjectId(userId);
    const days = PERIOD_DAYS[period];
    const since = days ? new Date(now.getTime() - days * DAY_MS) : null;
    const match: Record<string, unknown> = { userId: uid, ...(since ? { collectedAt: { $gte: since } } : {}) };
    const own = { $ne: ['$gift', true] };
    const kept = { $ne: ['$status', 'REVERSED'] };

    const [facet] = await this.model
      .aggregate<{ totals: Totals[]; currency: { currency: string }[]; recent: SaversSaving[] }>([
        { $match: match },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  saved: { $sum: { $cond: [own, '$savedMinor', 0] } },
                  retail: { $sum: { $cond: [own, '$retailValueMinor', 0] } },
                  spent: { $sum: { $cond: [own, '$paidMinor', 0] } },
                  purchases: { $sum: { $cond: [{ $and: [own, kept] }, 1, 0] } },
                  bags: { $sum: { $cond: [kept, '$bags', 0] } },
                  items: { $sum: { $cond: [kept, '$items', 0] } },
                },
              },
            ],
            currency: [
              { $match: { gift: { $ne: true } } },
              { $sort: { collectedAt: -1 } },
              { $limit: 1 },
              { $project: { _id: 0, currency: 1 } },
            ],
            recent: [
              { $sort: { collectedAt: -1 } },
              { $limit: 5 },
              {
                $project: {
                  _id: 0,
                  orderId: 1,
                  collectedAt: 1,
                  gift: 1,
                  savedMinor: 1,
                  retailValueMinor: 1,
                  paidMinor: 1,
                  currency: 1,
                  bags: 1,
                  items: 1,
                  status: 1,
                },
              },
            ],
          },
        },
      ])
      .exec();

    const t: Totals = facet?.totals?.[0] ?? { saved: 0, retail: 0, spent: 0, purchases: 0, bags: 0, items: 0 };
    const recentRows = facet?.recent ?? [];
    const sites = new Map(
      (
        await this.states
          .find({ orderId: { $in: recentRows.map((r) => r.orderId) } }, { _id: 0, orderId: 1, siteName: 1 })
          .lean<{ orderId: string; siteName: string | null }[]>()
          .exec()
      ).map((s) => [s.orderId, s.siteName]),
    );

    const [weekly, cooking] = [await this.weekly(uid, now), await this.cooking.summary(userId, since)];
    return {
      period,
      savers: {
        moneySavedMinor: t.saved,
        retailValueMinor: t.retail,
        spentMinor: t.spent,
        purchases: t.purchases,
        currency: facet?.currency?.[0]?.currency ?? null,
        weekly,
        byKind: { bags: t.bags, items: t.items },
        recent: recentRows.map((r) => ({
          orderId: r.orderId,
          collectedAt: new Date(r.collectedAt).toISOString(),
          siteName: sites.get(r.orderId) ?? null,
          gift: r.gift === true,
          moneySavedMinor: r.gift ? null : r.savedMinor,
          retailValueMinor: r.gift ? null : r.retailValueMinor,
          spentMinor: r.gift ? null : r.paidMinor,
          currency: r.gift ? null : r.currency,
          bags: r.bags ?? 0,
          items: r.items ?? 0,
          status: r.status,
        })),
      },
      cooking,
    };
  }

  /** Last 12 Monday-weeks (Melbourne), own purchases only; bucketed here so no Mongo 5+ date operator is needed. */
  private async weekly(uid: Types.ObjectId, now: Date) {
    const rows = await this.model
      .find(
        { userId: uid, collectedAt: { $gte: weeksFrom(now) }, gift: { $ne: true } },
        { _id: 0, collectedAt: 1, savedMinor: 1, status: 1 },
      )
      .lean<{ collectedAt: Date; savedMinor: number; status: string }[]>()
      .exec();
    const weeks = lastWeekStarts(now);
    const out = new Map(weeks.map((w) => [w, { weekStart: w, moneySavedMinor: 0, purchases: 0 }]));
    for (const r of rows) {
      const w = out.get(weekStart(new Date(r.collectedAt)));
      if (!w) continue;
      w.moneySavedMinor += r.savedMinor ?? 0;
      if (r.status !== 'REVERSED') w.purchases += 1;
    }
    return weeks.map((w) => out.get(w)!);
  }
}
