import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Error codes sv1 raises itself (CONTRACT §I). Every other `SAVERS_*` code comes from svforb and is passed through
 * unchanged by SvforbClient. Clients branch on `code`, never on `message`.
 */
export const SV1_SAVERS_ERROR = {
  UPSTREAM_UNAVAILABLE: 'SAVERS_UPSTREAM_UNAVAILABLE',
  ACCOUNT_INCOMPLETE: 'SAVERS_ACCOUNT_INCOMPLETE',
  INTERNAL_AUTH_INVALID: 'INTERNAL_AUTH_INVALID',
  LISTING_NOT_AVAILABLE: 'SAVERS_LISTING_NOT_AVAILABLE',
} as const;

export interface SaversErrorBody {
  statusCode: number;
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

/** CONTRACT §A error body: `{ statusCode, code, message, details? }`. */
export function saversError(
  status: HttpStatus | number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): HttpException {
  const body: SaversErrorBody = { statusCode: status, code, message, ...(details ? { details } : {}) };
  return new HttpException(body, status);
}

export const upstreamUnavailable = (): HttpException =>
  saversError(
    HttpStatus.SERVICE_UNAVAILABLE,
    SV1_SAVERS_ERROR.UPSTREAM_UNAVAILABLE,
    'Saveful Savers is temporarily unavailable. Please try again shortly.',
  );

export const accountIncomplete = (): HttpException =>
  saversError(
    HttpStatus.FORBIDDEN,
    SV1_SAVERS_ERROR.ACCOUNT_INCOMPLETE,
    'Add your name to your account before buying.',
    { missing: ['name'] },
  );

export const internalAuthInvalid = (): HttpException =>
  saversError(HttpStatus.UNAUTHORIZED, SV1_SAVERS_ERROR.INTERNAL_AUTH_INVALID, 'Internal authentication failed');

/** The same 404 Nest gives for a route that does not exist, so a switched-off feature is indistinguishable. */
export const routeNotFound = (method: string, url: string): HttpException =>
  new HttpException(
    { message: `Cannot ${method} ${url.split('?')[0]}`, error: 'Not Found', statusCode: HttpStatus.NOT_FOUND },
    HttpStatus.NOT_FOUND,
  );
