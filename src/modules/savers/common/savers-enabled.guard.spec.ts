import { ExecutionContext, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SaversEnabledGuard } from './savers-enabled.guard';
import { SaversConfig } from './savers.config';

const ctx = (method: string, url: string) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ method, originalUrl: url, url }) }) }) as unknown as ExecutionContext;

/** A stub, not ConfigService itself: ConfigService also reads process.env, which .env.test fills in test:savers. */
const cfg = (env: Record<string, string | undefined>) =>
  new SaversConfig({ get: (k: string) => env[k] } as unknown as ConfigService);
const guardWith = (env: Record<string, string | undefined>) => new SaversEnabledGuard(cfg(env));

describe('SaversEnabledGuard (V0 flag)', () => {
  it('lets requests through when SAVERS_ENABLED=true', () => {
    expect(guardWith({ SAVERS_ENABLED: 'true' }).canActivate(ctx('GET', '/api/savers/discover'))).toBe(true);
  });

  it.each([{}, { SAVERS_ENABLED: 'false' }, { SAVERS_ENABLED: '' }, { SAVERS_ENABLED: 'yes' }])(
    'answers like an unknown route when off (%p)',
    (env) => {
      try {
        guardWith(env).canActivate(ctx('POST', '/api/internal/savers/events?x=1'));
        fail('expected 404');
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(404);
        expect(err.getResponse()).toEqual({
          message: 'Cannot POST /api/internal/savers/events',
          error: 'Not Found',
          statusCode: 404,
        });
      }
    },
  );

  it('discovery notifications need both flags', () => {
    expect(cfg({ SAVERS_ENABLED: 'true' }).discoveryNotificationsEnabled).toBe(false);
    expect(
      cfg({ SAVERS_ENABLED: 'false', SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED: 'true' }).discoveryNotificationsEnabled,
    ).toBe(false);
    expect(
      cfg({ SAVERS_ENABLED: 'true', SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED: 'true' }).discoveryNotificationsEnabled,
    ).toBe(true);
  });
});
