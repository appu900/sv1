import { Types } from 'mongoose';
import { SaversCookingAdapter } from './cooking.adapter';

describe('SaversCookingAdapter (Track figures)', () => {
  const userId = new Types.ObjectId().toString();

  it('ALL → AnalyticsService.getUserStats, money in minor units', async () => {
    const analytics = {
      getUserStats: jest.fn().mockResolvedValue({ total_cost_savings: '12.35', completed_meals_count: 4 }),
    };
    const log = { aggregate: jest.fn() };
    const a = new SaversCookingAdapter(analytics as never, log as never);
    expect(await a.summary(userId, null)).toEqual({ potentialSavedMinor: 1235, meals: 4 });
    expect(log.aggregate).not.toHaveBeenCalled();
  });

  it('no Track profile yet → zeros', async () => {
    const analytics = {
      getUserStats: jest.fn().mockResolvedValue({ total_cost_savings: null, completed_meals_count: 0 }),
    };
    const a = new SaversCookingAdapter(analytics as never, { aggregate: jest.fn() } as never);
    expect(await a.summary(userId, null)).toEqual({ potentialSavedMinor: 0, meals: 0 });
  });

  it('a period → the event-log sum Track uses (createdAt ≥ since)', async () => {
    const since = new Date('2026-11-02T00:00:00Z');
    const log = { aggregate: jest.fn().mockResolvedValue([{ money: 7.5, meals: 3 }]) };
    const a = new SaversCookingAdapter({ getUserStats: jest.fn() } as never, log as never);
    expect(await a.summary(userId, since)).toEqual({ potentialSavedMinor: 750, meals: 3 });
    const [pipeline] = log.aggregate.mock.calls[0] as [Array<Record<string, any>>]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(String(pipeline[0].$match.userId)).toBe(userId);
    expect(pipeline[0].$match.createdAt).toEqual({ $gte: since });
    expect(pipeline[1].$group).toEqual({ _id: null, money: { $sum: '$moneySaved' }, meals: { $sum: 1 } });
  });
});
