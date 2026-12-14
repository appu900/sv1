import { fixture } from '../../../../test/savers/support/fixtures';
import { SvforbOrderDetail, SvforbOrderRow } from '../svforb/svforb.types';
import { redactOrderDetail, redactOrderRow } from './order-redaction';

const detail = fixture<Record<string, SvforbOrderDetail>>('internal/orders-detail.json');
const list = fixture<Record<string, { rows: SvforbOrderRow[] }>>('internal/orders-list.json');

describe('order redaction (R-GFT-03)', () => {
  it('purchaser: unchanged (same object)', () => {
    const d = detail.response200Purchaser;
    expect(redactOrderDetail(d)).toBe(d);
    const row = list.response200Active.rows[0];
    expect(redactOrderRow(row)).toBe(row);
  });

  it('gift recipient: no total, currency, saving, unit prices or refund', () => {
    const leaky = {
      ...detail.response200GiftRecipient,
      totalMinor: 600,
      currency: 'AUD',
      savingMinor: 1200,
      refund: { state: 'NONE', refundedMinor: 0 },
      lines: detail.response200GiftRecipient.lines.map((l) => ({ ...l, unitPriceMinor: 600 })),
    };
    const out = redactOrderDetail(leaky);
    expect(out).toEqual(detail.response200GiftRecipient);
    expect(JSON.stringify(out)).not.toMatch(/Minor|currency/);
    const row = redactOrderRow({ ...list.response200GiftsReceived.rows[0], totalMinor: 600, currency: 'AUD' });
    expect(row).not.toHaveProperty('totalMinor');
    expect(row).not.toHaveProperty('currency');
  });

  it('nominee: keeps the order total, loses the purchaser-only saving', () => {
    const out = redactOrderDetail({ ...detail.response200Purchaser, role: 'NOMINEE' });
    expect(out).not.toHaveProperty('savingMinor');
    expect(out.totalMinor).toBe(600);
  });
});
