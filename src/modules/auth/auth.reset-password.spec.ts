import { BadRequestException } from '@nestjs/common';
import { AuthService } from './auth.service';

// ESM-only; session ids are not needed here.
jest.mock('nanoid', () => ({ nanoid: () => 'test-id' }));

/** Redis as the auth service uses it: JSON values, reset-attempt counter, sessions. */
function fakeRedis() {
  const store = new Map<string, string>();
  const attempts = new Map<string, number>();
  return {
    store,
    get: jest.fn(async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : null)),
    set: jest.fn(async (key: string, value: unknown, _ttlSeconds?: number) =>
      void store.set(key, JSON.stringify(value)),
    ),
    del: jest.fn(async (key: string) => void store.delete(key)),
    incrementResetAttempts: jest.fn(async (email: string) => {
      const n = (attempts.get(email) ?? 0) + 1;
      attempts.set(email, n);
      return n;
    }),
    deleteResetAttempts: jest.fn(async (email: string) => void attempts.delete(email)),
    deleteAllUserSessions: jest.fn(async () => undefined),
  };
}

function makeService() {
  const redis = fakeRedis();
  const userService = {
    findByEmail: jest.fn(async () => ({ _id: { toString: () => 'user-1' }, role: 'user' })),
    updatePasswordHash: jest.fn(async () => undefined),
  };
  const service = new AuthService(
    {} as any,
    redis as any,
    userService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, redis, userService };
}

const email = 'person@example.com';
const reset = (otp: string, newPassword = 'new-secret-1') => ({
  email,
  otp,
  newPassword,
  confirmPassword: newPassword,
});

const messageOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).message;
  }
  throw new Error('expected the reset to be refused');
};

describe('AuthService.resetPassword', () => {
  it('changes the password once with the emailed code', async () => {
    const { service, redis, userService } = makeService();
    await redis.set(`auth:reset-otp:${email}`, '482913', 900);

    await expect(service.resetPassword(reset('482913'))).resolves.toEqual(
      expect.objectContaining({ success: true }),
    );
    expect(userService.updatePasswordHash).toHaveBeenCalledTimes(1);
    expect(redis.store.has(`auth:reset-otp:${email}`)).toBe(false);
  });

  it('says the password was already changed when the used code is sent again (5 Dec 2026)', async () => {
    const { service, redis, userService } = makeService();
    await redis.set(`auth:reset-otp:${email}`, '482913', 900);
    await service.resetPassword(reset('482913'));

    const message = await messageOf(service.resetPassword(reset('482913')));
    expect(message).toMatch(/already been used and your password has been changed/);
    expect(userService.updatePasswordHash).toHaveBeenCalledTimes(1);
  });

  it('still calls a different code expired or invalid once the code is used', async () => {
    const { service, redis } = makeService();
    await redis.set(`auth:reset-otp:${email}`, '482913', 900);
    await service.resetPassword(reset('482913'));

    expect(await messageOf(service.resetPassword(reset('111111')))).toBe(
      'OTP expired or invalid. Please request a new one.',
    );
  });

  it('rejects a wrong code without changing anything', async () => {
    const { service, redis, userService } = makeService();
    await redis.set(`auth:reset-otp:${email}`, '482913', 900);

    expect(await messageOf(service.resetPassword(reset('482910')))).toBe(
      'Invalid OTP. Please check the code and try again.',
    );
    expect(userService.updatePasswordHash).not.toHaveBeenCalled();
    expect(redis.store.has(`auth:reset-otp:${email}`)).toBe(true);
  });

  it('after five tries asks the person to wait, since a new code does not reset the count', async () => {
    const { service, redis, userService } = makeService();
    await redis.set(`auth:reset-otp:${email}`, '482913', 900);
    for (let i = 0; i < 5; i++) await messageOf(service.resetPassword(reset('000000')));

    expect(await messageOf(service.resetPassword(reset('482913')))).toBe(
      'Too many attempts. Please wait 15 minutes, then try again.',
    );
    expect(userService.updatePasswordHash).not.toHaveBeenCalled();
  });
});
