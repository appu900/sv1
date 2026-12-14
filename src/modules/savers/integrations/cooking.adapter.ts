import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { FoodSavedEventLog } from '../../../database/schemas/food-saved-event-log.schema';
import { AnalyticsService } from '../../analytics/analytics.service';
import { CookingSavings, SaversCooking } from './ports';

const toMinor = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/**
 * My Savings `cooking` from Track, not recomputed differently: lifetime = `AnalyticsService.getUserStats` (the
 * `/analytics/stats` figures); a period = the same `foodsavedeventlogs` sum `AnalyticsService.getUserStatsSince`
 * uses for Track's 30-day view (that method is private, so its two-line aggregation is repeated here unchanged).
 */
@Injectable()
export class SaversCookingAdapter implements SaversCooking {
  constructor(
    private readonly analytics: AnalyticsService,
    @InjectModel(FoodSavedEventLog.name) private readonly log: Model<FoodSavedEventLog>,
  ) {}

  async summary(userId: string, since: Date | null): Promise<CookingSavings> {
    if (!since) {
      const s = await this.analytics.getUserStats(userId);
      return { potentialSavedMinor: toMinor(s.total_cost_savings), meals: Number(s.completed_meals_count ?? 0) };
    }
    const [row] = await this.log.aggregate<{ money: number; meals: number }>([
      { $match: { userId: new Types.ObjectId(userId), createdAt: { $gte: since } } },
      { $group: { _id: null, money: { $sum: '$moneySaved' }, meals: { $sum: 1 } } },
    ]);
    return { potentialSavedMinor: toMinor(row?.money), meals: row?.meals ?? 0 };
  }
}
