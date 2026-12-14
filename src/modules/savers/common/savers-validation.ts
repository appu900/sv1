import { createParamDecorator, ExecutionContext, ValidationPipe } from '@nestjs/common';
import { Request } from 'express';

/**
 * Strict validation for Savers request bodies: unknown fields → 400 (whitelist + forbidNonWhitelisted).
 *
 * The app-wide ValidationPipe (main.ts) strips unknown fields silently and runs first, so a route-level pipe would
 * never see them. `@SaversBody()` is a custom param decorator, which the global pipe skips
 * (`validateCustomDecorators` is false there), and `SaversValidationPipe` validates it. Use it with `@ApiBody`.
 */
export const SaversBody = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return (req.body ?? {}) as unknown;
});

export const SaversValidationPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  validateCustomDecorators: true,
});
