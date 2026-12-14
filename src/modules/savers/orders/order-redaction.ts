import { SvforbOrderDetail, SvforbOrderRow } from '../svforb/svforb.types';

/**
 * Defence in depth for R-GFT-03 ("gift price never shown to recipients"): svforb already omits money for a
 * GIFT_RECIPIENT and `savingMinor` for anyone but the purchaser (CONTRACT §C.7). sv1 removes the same fields again so a
 * svforb regression can never show a recipient what the gift cost.
 */
export function redactOrderRow(row: SvforbOrderRow): SvforbOrderRow {
  if (row.role !== 'GIFT_RECIPIENT') return row;
  const { totalMinor: _t, currency: _c, ...rest } = row;
  return rest;
}

export function redactOrderDetail(d: SvforbOrderDetail): SvforbOrderDetail {
  if (d.role === 'PURCHASER') return d;
  const { savingMinor: _s, ...rest } = d;
  if (d.role !== 'GIFT_RECIPIENT') return rest;
  const { totalMinor: _t, currency: _c, ...noMoney } = rest;
  return {
    ...noMoney,
    lines: d.lines.map(({ unitPriceMinor: _u, ...line }) => line),
    refund: null,
  };
}
