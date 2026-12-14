import { Logger } from '@nestjs/common';
import { SaversConfig } from '../common/savers.config';
import { EventReceiptsRepository } from './event-receipts.repository';
import { EventsRecoveryService } from './events-recovery.service';
import { JOB } from './events.constants';
import { SaversEventsProcessor } from './events.processor';

/** V8 alerts: SAVERS_EVENT_LAG (occurredAt → handled > 2 min), SAVERS_EVENTS_FAILED_JOBS (failed > 10 min). */
describe('Savers event alerts (V8)', () => {
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('event lag', () => {
    const p = new SaversEventsProcessor(
      ...([{}, {}, {}, {}, {}, {}] as unknown as ConstructorParameters<typeof SaversEventsProcessor>),
    );
    const now = new Date('2026-12-14T10:00:00Z');

    it('over 2 min → SAVERS_EVENT_LAG with the lag, no payload', () => {
      expect(p.checkLag('ev1', 'savers.order.paid', new Date(now.getTime() - 121_000), now)).toBe(121_000);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = JSON.parse(warn.mock.calls[0][0] as string);
      expect(line).toEqual({
        msg: 'savers event handled late',
        eventId: 'ev1',
        type: 'savers.order.paid',
        lagMs: 121_000,
        alert: 'SAVERS_EVENT_LAG',
      });
    });

    it('within 2 min, or no occurredAt → no alert', () => {
      expect(p.checkLag('ev2', 'x', new Date(now.getTime() - 120_000), now)).toBe(120_000);
      expect(p.checkLag('ev3', 'x', null, now)).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('failed event jobs', () => {
    const now = new Date('2026-12-14T10:00:00Z');
    const job = (name: string, minutesAgo: number) => ({ name, finishedOn: now.getTime() - minutesAgo * 60_000 });
    const svc = (failed: unknown[] | Error) =>
      new EventsRecoveryService(
        {} as EventReceiptsRepository,
        { enabled: true } as SaversConfig,
        { getFailed: () => (failed instanceof Error ? Promise.reject(failed) : Promise.resolve(failed)) } as never,
      );

    it('counts event jobs failed 10 min – 24 h ago and raises SAVERS_EVENTS_FAILED_JOBS', async () => {
      const n = await svc([
        job(JOB.EVENT, 11),
        job(JOB.EVENT, 60),
        job(JOB.EVENT, 5),
        job(JOB.EVENT, 25 * 60),
        job(JOB.RECOVER, 30),
      ]).alertFailedJobs(now);
      expect(n).toBe(2);
      expect(JSON.parse(error.mock.calls[0][0] as string)).toMatchObject({
        failedJobs: 2,
        alert: 'SAVERS_EVENTS_FAILED_JOBS',
      });
    });

    it('none old enough → no alert; Redis error → 0, never throws', async () => {
      expect(await svc([job(JOB.EVENT, 9)]).alertFailedJobs(now)).toBe(0);
      expect(await svc(new Error('redis down')).alertFailedJobs(now)).toBe(0);
      expect(error).not.toHaveBeenCalled();
    });
  });
});
