import { fixture } from '../../../../test/savers/support/fixtures';

/**
 * Contract check (TESTING §5): the svforb fixtures (written by svforb's own contract specs from real responses) must
 * have exactly the fields sv1's types in svforb.types.ts mirror. A field svforb adds, renames or drops fails here
 * first, before it can surprise a proxy. Update CONTRACT.md + svforb.types.ts together, then this list.
 */
type Json = Record<string, unknown>;
const keys = (o: unknown) => Object.keys(o as Json).sort();

export const CARD_KEYS = [
  'id',
  'siteRef',
  'siteName',
  'businessName',
  'businessType',
  'kind',
  'name',
  'imageUrl',
  'categoryKey',
  'foodType',
  'referencePriceMinor',
  'saverPriceMinor',
  'savingMinor',
  'savingPct',
  'currency',
  'remaining',
  'collectionStart',
  'collectionEnd',
  'siteTimezone',
  'lat',
  'lng',
  'distanceMeters',
].sort();
const OFFER_EXTRA = [
  'description',
  'allergens',
  'mayContainAllergens',
  'dietary',
  'typicalContents',
  'storage',
  'instructions',
  'foodDateType',
  'foodDate',
  'foodDateTime',
  'maxPerCustomer',
  'site',
];
const OFFER_SITE = [
  'siteRef',
  'name',
  'businessName',
  'businessType',
  'address',
  'postcode',
  'lat',
  'lng',
  'siteTimezone',
  'collectionInstructions',
].sort();
const PAGINATION = ['page', 'pageSize', 'total', 'totalPages'];
const BATCH_ROW = ['siteRef', 'name', 'businessName', 'businessType', 'distanceMeters', 'liveOfferCount'].sort();
const ERROR = ['statusCode', 'code', 'message'];

export const SVFORB_CONTRACT: Array<[string, (fx: Json) => void]> = [
  [
    'internal/discover.json',
    (fx) => {
      const r = fx.response200 as { rows: Json[]; pagination: Json };
      expect(keys(r)).toEqual(['pagination', 'rows']);
      expect(keys(r.pagination)).toEqual([...PAGINATION].sort());
      for (const row of r.rows) expect(keys(row)).toEqual(CARD_KEYS);
    },
  ],
  [
    'internal/listing.json',
    (fx) => {
      const r = fx.response200 as Json;
      expect(keys(r)).toEqual([...CARD_KEYS, ...OFFER_EXTRA].sort());
      expect(keys(r.site)).toEqual(OFFER_SITE);
      expect(keys(fx.response404NotAvailable)).toEqual([...ERROR].sort());
      expect((fx.response404NotAvailable as Json).code).toBe('SAVERS_LISTING_NOT_AVAILABLE');
    },
  ],
  [
    'internal/sites-batch.json',
    (fx) => {
      expect(keys(fx.request)).toEqual(['lat', 'lng', 'siteRefs']);
      for (const row of (fx.response200 as { rows: Json[] }).rows) expect(keys(row)).toEqual(BATCH_ROW);
    },
  ],
];

describe('svforb internal fixtures match the shapes sv1 mirrors (CONTRACT §C)', () => {
  it.each(SVFORB_CONTRACT)('%s', (file, check) => check(fixture<Json>(file)));
});
