import { createParamDecorator, ExecutionContext, HttpStatus } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { Request } from 'express';
import { saversError } from './savers.errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The app's `Idempotency-Key` (uuid), required on every Savers money or state POST (checkout, cancel, collect,
 * acknowledge-receipt). Forwarded to svforb unchanged, so a retry with the same key returns the same result there.
 * Missing or not a uuid → 400 `SAVERS_IDEMPOTENCY_KEY_REQUIRED` before anything is sent.
 */
export const IdempotencyKey = createParamDecorator((_d: unknown, ctx: ExecutionContext): string => {
  const raw = ctx.switchToHttp().getRequest<Request>().headers['idempotency-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (!key || !UUID.test(key)) {
    throw saversError(
      HttpStatus.BAD_REQUEST,
      'SAVERS_IDEMPOTENCY_KEY_REQUIRED',
      'Idempotency-Key header (uuid) is required.',
    );
  }
  return key.toLowerCase();
});

export const ApiIdempotencyKey = () =>
  ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'uuid v4 made by the app per attempt; resend the SAME key when retrying the same action',
  });
