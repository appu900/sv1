import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../common/decorators/role.decorators';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../../database/schemas/user.auth.schema';
import { SubscriptionController } from './subscription.controller';

/** V0 fix: `@Roles('admin')` never matched the stored role `ADMIN`, so admin revoke always returned 403. */
describe('SubscriptionController admin revoke roles', () => {
  const handler = SubscriptionController.prototype['adminRevoke' as keyof SubscriptionController] as unknown as object;
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const ctx = (role: string): ExecutionContext =>
    ({
      getHandler: () => handler,
      getClass: () => SubscriptionController,
      switchToHttp: () => ({ getRequest: () => ({ user: { userId: 'u1', role } }) }),
    }) as unknown as ExecutionContext;

  it('requires the UserRole.ADMIN enum value', () => {
    expect(handler).toBeDefined();
    expect(reflector.get(ROLES_KEY, handler as never)).toEqual([UserRole.ADMIN]);
  });

  it('lets an ADMIN through and refuses a USER', () => {
    const logSpy = jest.spyOn(console, 'log');
    expect(guard.canActivate(ctx(UserRole.ADMIN))).toBe(true);
    expect(() => guard.canActivate(ctx(UserRole.USER))).toThrow(ForbiddenException);
    expect(logSpy).not.toHaveBeenCalled(); // V0: the guard no longer logs user objects
    logSpy.mockRestore();
  });
});
