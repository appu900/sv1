import { applyRefund } from './savings.repository';

describe('applyRefund', () => {
  const o = { retail: 3200, paid: 1200, saved: 2000 };
  it('no refund → unchanged, ACTIVE', () => {
    expect(applyRefund(o, 0)).toEqual({ retailValueMinor: 3200, paidMinor: 1200, savedMinor: 2000, status: 'ACTIVE' });
  });
  it('partial → scaled by what was kept', () => {
    expect(applyRefund(o, 300)).toEqual({
      retailValueMinor: 2400,
      paidMinor: 900,
      savedMinor: 1500,
      status: 'REDUCED',
    });
  });
  it('full or more → REVERSED, all zero', () => {
    expect(applyRefund(o, 1200)).toMatchObject({
      status: 'REVERSED',
      paidMinor: 0,
      savedMinor: 0,
      retailValueMinor: 0,
    });
    expect(applyRefund(o, 5000)).toMatchObject({ status: 'REVERSED' });
  });
  it('free order (paid 0) → unchanged; negative refund ignored', () => {
    expect(applyRefund({ retail: 500, paid: 0, saved: 500 }, 100).status).toBe('ACTIVE');
    expect(applyRefund(o, -5).status).toBe('ACTIVE');
  });
});
