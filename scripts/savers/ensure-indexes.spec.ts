import { saversIndexSpecs } from './ensure-indexes';

describe('ensure-indexes specs', () => {
  const specs = saversIndexSpecs();

  it('touches the existing userinventoryitems only for the Savers partial unique index', () => {
    const inv = specs.filter((s) => s.collection === 'userinventoryitems');
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({
      keys: { userId: 1, saversOrderId: 1, saversLineId: 1 },
      options: {
        unique: true,
        name: 'savers_order_line_unique',
        partialFilterExpression: { saversOrderId: { $exists: true } },
      },
    });
  });

  it('every other index is on a new savers_* collection; TTLs as documented', () => {
    expect(
      specs.filter((s) => s.collection !== 'userinventoryitems').every((s) => s.collection.startsWith('savers_')),
    ).toBe(true);
    const ttl = (c: string) =>
      specs.find((s) => s.collection === c && s.options.expireAfterSeconds)?.options.expireAfterSeconds;
    expect(ttl('savers_funnel_events')).toBe(400 * 24 * 3600);
    expect(ttl('savers_deliveries')).toBe(60 * 24 * 3600);
    expect(ttl('savers_event_receipts')).toBe(180 * 24 * 3600);
    expect(specs).toHaveLength(23);
  });
});
