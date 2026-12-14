// nanoid is ESM-only and neither jest config transforms node_modules; AuthService only needs it for OTP ids.
jest.mock('nanoid', () => ({ nanoid: () => 'test-id' }));

import { AuthService } from '../../auth/auth.service';
import { buildAppUniversalLink, buildEmailDeepLink } from '../../../common/email/app-deep-links';

/** The one change inside AuthService: the Savers hook runs before the user is deleted, and is optional. */
describe('AuthService.deleteAccount + Savers hook', () => {
  const make = (hook?: { beforeDelete: jest.Mock }) => {
    const calls: string[] = [];
    const userService = {
      findById: jest.fn().mockResolvedValue({ email: 'm@example.com', name: 'Mia' }),
      deleteUser: jest.fn().mockImplementation(() => (calls.push('deleteUser'), Promise.resolve())),
    };
    const redis = { deleteAllUserSessions: jest.fn().mockResolvedValue(undefined) };
    const emailQueue = { queueAccountDeletionEmail: jest.fn().mockResolvedValue(undefined) };
    if (hook) hook.beforeDelete.mockImplementation(() => (calls.push('savers'), Promise.resolve()));
    const svc = new AuthService(
      {} as never,
      redis as never,
      userService as never,
      emailQueue as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      hook as never,
    );
    return { svc, calls, userService };
  };

  it('calls Savers before deleting the user', async () => {
    const hook = { beforeDelete: jest.fn() };
    const { svc, calls } = make(hook);
    await expect(svc.deleteAccount('665f1c2ab3d4e5f6a7b8c9d0')).resolves.toEqual({
      success: true,
      message: 'Account deleted successfully',
    });
    expect(hook.beforeDelete).toHaveBeenCalledWith('665f1c2ab3d4e5f6a7b8c9d0');
    expect(calls).toEqual(['savers', 'deleteUser']);
  });

  it('works unchanged without the Savers module', async () => {
    const { svc, userService } = make();
    await svc.deleteAccount('665f1c2ab3d4e5f6a7b8c9d0');
    expect(userService.deleteUser).toHaveBeenCalled();
  });
});

describe('Savers deep-link destinations (APP_DEEP_LINK_PATHS)', () => {
  it('email links go through /api/deeplink and land on the app paths', () => {
    expect(buildEmailDeepLink('savers')).toMatch(/\/api\/deeplink\/savers$/);
    expect(buildEmailDeepLink('savers-orders')).toMatch(/\/api\/deeplink\/savers-orders$/);
    expect(buildAppUniversalLink('savers')).toMatch(/\/savers$/);
    expect(buildAppUniversalLink('savers-orders')).toMatch(/\/savers\/orders$/);
    expect(buildAppUniversalLink('inventory')).toMatch(/\/inventory$/);
  });
});
