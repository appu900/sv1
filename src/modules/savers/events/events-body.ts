import * as bodyParser from 'body-parser';
import type { RequestHandler } from 'express';
import { EVENTS_BODY_LIMIT } from './events.constants';

export type RequestWithRawBody = { rawBody?: Buffer };

/**
 * JSON parser for `POST /api/internal/savers/events` that also keeps the exact bytes: svforb signs sha256(raw body).
 * Mount it on EVENTS_PATH BEFORE the app-wide JSON parser (main.ts), which would otherwise consume the body first.
 */
export function saversEventsBodyParser(): RequestHandler {
  const parse = bodyParser.json({
    limit: EVENTS_BODY_LIMIT,
    verify: (req, _res, buf) => {
      (req as unknown as RequestWithRawBody).rawBody = Buffer.from(buf);
    },
  });
  // Named wrapper: Nest skips its own app-wide JSON parser when it finds a middleware named `jsonParser` (the name of
  // body-parser's function), so mounting body-parser directly on one path would leave every other route unparsed.
  return function saversEventsBodyParser(req, res, next) {
    return parse(req, res, next);
  };
}
