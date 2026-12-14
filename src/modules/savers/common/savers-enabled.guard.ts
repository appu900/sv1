import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { SaversConfig } from './savers.config';
import { routeNotFound } from './savers.errors';

/**
 * `SAVERS_ENABLED=false` → every Savers route answers exactly like an unknown route (404 "Cannot GET …"), before
 * authentication, so nothing about the feature leaks while it is off (V0, TESTING §7).
 */
@Injectable()
export class SaversEnabledGuard implements CanActivate {
  constructor(private readonly config: SaversConfig) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.config.enabled) return true;
    const req = context.switchToHttp().getRequest<Request>();
    throw routeNotFound(req.method, req.originalUrl ?? req.url);
  }
}
