import { applyDecorators, createParamDecorator, ExecutionContext, UseGuards, UsePipes } from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Roles } from '../../../common/decorators/role.decorators';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { UserRole } from '../../../database/schemas/user.auth.schema';
import { SaversEnabledGuard } from './savers-enabled.guard';
import { SaversValidationPipe } from './savers-validation';

/**
 * Every consumer Savers controller (`/api/savers/*`): feature flag first (404 while off, before auth), then the
 * consumer JWT, any signed-in role. Strict body validation. The caller always acts as itself: the user id comes only
 * from the token (`@SaversUserId()`), never from the body or query.
 */
export function SaversConsumerController() {
  return applyDecorators(
    UseGuards(SaversEnabledGuard, JwtAuthGuard, RolesGuard),
    Roles(UserRole.USER, UserRole.CHEF, UserRole.ADMIN),
    UsePipes(SaversValidationPipe),
    ApiBearerAuth('JWT'),
    ApiUnauthorizedResponse({ description: 'Missing, expired or invalid JWT access token.' }),
    ApiNotFoundResponse({ description: 'Not found, or Saveful Savers is switched off (`SAVERS_ENABLED=false`).' }),
  );
}

/** The signed-in user's id from the JWT (`req.user.userId`). */
export const SaversUserId = createParamDecorator((_d: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<{ user?: { userId?: string } }>();
  const id = req.user?.userId;
  if (!id) throw new Error('SaversUserId used on a route without JwtAuthGuard');
  return String(id);
});
