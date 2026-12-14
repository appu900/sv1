import { BadRequestException } from '@nestjs/common';
import { parseBatch } from './event-envelope';

describe('parseBatch', () => {
  it('rejects anything but { events: [] } with ≤ 100 events', () => {
    for (const body of [null, [], {}, { events: {} }, 'x']) expect(() => parseBatch(body)).toThrow(BadRequestException);
    expect(() => parseBatch({ events: Array.from({ length: 101 }, (_, i) => ({ eventId: `e${i}` })) })).toThrow(
      BadRequestException,
    );
  });

  it('keeps events with a usable id (once), normalises the rest of the envelope, counts unusable ones', () => {
    const { events, unusable } = parseBatch({
      events: [
        { eventId: 'a', type: 'savers.order.paid', occurredAt: '2026-11-30T00:00:00.000Z', version: 1, data: { x: 1 } },
        { eventId: 'a', type: 'dup' },
        { eventId: 'b', type: 5, occurredAt: 'not a date', data: [] },
        { eventId: 'has space' },
        { type: 'no id' },
        42,
      ],
    });
    expect(unusable).toBe(3);
    expect(events).toEqual([
      { eventId: 'a', type: 'savers.order.paid', occurredAt: '2026-11-30T00:00:00.000Z', version: 1, data: { x: 1 } },
      { eventId: 'b', type: '', occurredAt: null, version: null, data: {} },
    ]);
  });
});
