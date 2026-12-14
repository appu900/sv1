import { Injectable } from '@nestjs/common';
import { SaversEventEnvelope } from './event-envelope';

/** What a handler did: PROCESSED, or SKIPPED with a reason (unknown user, stale, nothing to do…). */
export type HandleResult = { status: 'PROCESSED' } | { status: 'SKIPPED'; reason: string };
export const processed = (): HandleResult => ({ status: 'PROCESSED' });
export const skipped = (reason: string): HandleResult => ({ status: 'SKIPPED', reason });

/**
 * One handler per svforb event type (CONTRACT §F; strategy pattern). A handler must be idempotent and tolerate
 * out-of-order delivery: it may run more than once for the same event (retries, recovery), and side effects go
 * through `DeliveriesService.once` so nobody is notified twice. Throwing = retry later.
 */
export interface SaversEventHandler {
  readonly type: string;
  handle(event: SaversEventEnvelope): Promise<HandleResult>;
}

/** Feature modules register their handlers on init (V3 orders/recall, V4 collection, V5 gifts/issues, V6 listings). */
@Injectable()
export class SaversEventHandlerRegistry {
  private readonly handlers = new Map<string, SaversEventHandler>();

  register(handler: SaversEventHandler): void {
    if (this.handlers.has(handler.type)) throw new Error(`Two handlers for ${handler.type}`);
    this.handlers.set(handler.type, handler);
  }

  get(type: string): SaversEventHandler | undefined {
    return this.handlers.get(type);
  }

  types(): string[] {
    return [...this.handlers.keys()].sort();
  }
}
