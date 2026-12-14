import { fixture } from '../../../../test/savers/support/fixtures';
import { UPLOAD_ID } from './svforb.types';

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
  [
    'internal/checkout.json',
    (fx) => {
      expect(keys(fx.request)).toEqual([
        'expectedTotalMinor',
        'fulfilmentType',
        'lines',
        'saveCard',
        'siteRef',
        'termsAccepted',
      ]);
      const r = fx.response201 as Json;
      expect(keys(r)).toEqual([
        'currency',
        'orderId',
        'payment',
        'reference',
        'reservationExpiresAt',
        'savingMinor',
        'totalMinor',
      ]);
      expect(keys(r.payment)).toEqual([
        'clientSecret',
        'customerId',
        'ephemeralKeySecret',
        'merchantCountry',
        'provider',
      ]);
      for (const [k, v] of Object.entries(fx))
        if (k.startsWith('response409')) expect((v as Json).code).toMatch(/^SAVERS_/);
    },
  ],
  [
    'internal/payment-status.json',
    (fx) => {
      for (const v of Object.values(fx)) expect(keys(v)).toEqual(['failureReason', 'orderId', 'reference', 'status']);
    },
  ],
  [
    'internal/orders-list.json',
    (fx) => {
      const row = [
        'collectionEnd',
        'collectionStart',
        'consumerStatusLabel',
        'fulfilmentType',
        'gift',
        'lines',
        'orderId',
        'receiptAckState',
        'reference',
        'role',
        'siteName',
        'siteTimezone',
        'status',
      ];
      for (const page of Object.values(fx) as Array<{ rows: Json[] }>) {
        for (const r of page.rows) {
          const money = r.role === 'GIFT_RECIPIENT' ? [] : ['currency', 'totalMinor'];
          expect(keys(r)).toEqual([...row, ...money].sort());
        }
      }
    },
  ],
  [
    'internal/orders-detail.json',
    (fx) => {
      const base = [
        'canCancel',
        'canSwipeNow',
        'cancelCutoffAt',
        'code',
        'collectionEnd',
        'collectionStart',
        'consumerStatusLabel',
        'fulfilmentType',
        'gift',
        'issue',
        'lines',
        'orderId',
        'rating',
        'receiptAckState',
        'receiptUrl',
        'reference',
        'refund',
        'role',
        'site',
        'status',
      ];
      for (const d of Object.values(fx) as Json[]) {
        const money =
          d.role === 'PURCHASER'
            ? ['currency', 'savingMinor', 'totalMinor']
            : d.role === 'NOMINEE'
              ? ['currency', 'totalMinor']
              : [];
        expect(keys(d)).toEqual([...base, ...money].sort());
      }
    },
  ],
  [
    'internal/order-status.json',
    (fx) => {
      for (const v of Object.values(fx)) {
        expect(keys(v)).toEqual([
          'canSwipeNow',
          'collectedAt',
          'collectionEnd',
          'collectionStart',
          'lateUntil',
          'orderId',
          'receiptAckState',
          'redemptionMethod',
          'status',
        ]);
      }
    },
  ],
  [
    'internal/cancel-preview.json',
    (fx) => {
      for (const v of Object.values(fx)) {
        expect(keys(v)).toEqual([
          'blockedReason',
          'canCancel',
          'cancelCutoffAt',
          'currency',
          'orderId',
          'refundMinor',
          'siteTimezone',
        ]);
      }
    },
  ],
  [
    'internal/cancel.json',
    (fx) => {
      expect(keys(fx.response200)).toEqual(['currency', 'orderId', 'refundMinor', 'status']);
    },
  ],
  [
    'internal/acknowledge-receipt.json',
    (fx) => {
      expect(keys(fx.response200)).toEqual(['receiptAckState']);
    },
  ],
  // V4
  [
    'internal/redeem.json',
    (fx) => {
      expect(keys(fx.response200)).toEqual(['collectedAt', 'status']);
    },
  ],
  // V5
  [
    'internal/invites-create.json',
    (fx) => {
      expect(keys(fx.request)).toEqual(['kind', 'message', 'recipientName']);
      for (const k of ['response201', 'response201Nominee']) {
        expect(keys(fx[k])).toEqual(['expiresAt', 'inviteId', 'kind', 'url']);
      }
    },
  ],
  [
    'internal/invites-revoke.json',
    (fx) => {
      expect(keys(fx.response200)).toEqual(['inviteId', 'status']);
    },
  ],
  [
    'internal/invites-decline.json',
    (fx) => {
      expect(keys(fx.request)).toEqual(['token']);
      expect(keys(fx.response200)).toEqual(['inviteId', 'status']);
    },
  ],
  [
    'internal/invites-accept.json',
    (fx) => {
      expect(keys(fx.request)).toEqual(['token']);
      expect(keys(fx.response200)).toEqual(['orderId', 'role']);
    },
  ],
  [
    'internal/invites-resolve.json',
    (fx) => {
      for (const k of ['response200', 'response200Nominee']) {
        const r = fx[k] as Json;
        expect(keys(r)).toEqual(INVITE_RESOLVE_KEYS);
        expect(keys(r.site)).toEqual(['address', 'businessName', 'collectionInstructions', 'lat', 'lng', 'name']);
        for (const l of r.lines as Json[]) expect(keys(l)).toEqual(INVITE_LINE_KEYS);
        // R-GFT-03: svforb itself sends no money on the landing
        expect(JSON.stringify(r)).not.toMatch(/Minor"|"currency"/);
      }
    },
  ],
  [
    'internal/issues-create.json',
    (fx) => {
      expect(keys(fx.response200)).toEqual(['id', 'orderId', 'reason', 'reportedAt', 'status']);
    },
  ],
  [
    'internal/uploads-presign.json',
    (fx) => {
      expect(keys(fx.response200)).toEqual(['uploadId', 'uploadUrl']);
      expect(fx.response200).toMatchObject({ uploadId: expect.stringMatching(UPLOAD_ID) });
    },
  ],
  [
    'internal/rating.json',
    (fx) => {
      expect(keys(fx.request)).toEqual(['score']);
      expect(keys(fx.response200)).toEqual(['lineId', 'score']);
    },
  ],
  [
    'internal/payment-methods.json',
    (fx) => {
      for (const c of fx.response200 as Json[]) {
        expect(keys(c)).toEqual(['brand', 'expMonth', 'expYear', 'id', 'last4']);
      }
    },
  ],
];

const INVITE_RESOLVE_KEYS = [
  'inviteId',
  'kind',
  'status',
  'senderName',
  'recipientName',
  'message',
  'orderReference',
  'collectionStart',
  'collectionEnd',
  'siteTimezone',
  'expiresAt',
  'site',
  'lines',
].sort();
const INVITE_LINE_KEYS = [
  'name',
  'quantity',
  'kind',
  'foodType',
  'categoryKey',
  'allergens',
  'mayContainAllergens',
  'dietary',
  'foodDateType',
  'foodDate',
].sort();

/** Every `data` field a V3+ handler reads must be in svforb's event fixtures (CONTRACT §F). */
export const EVENT_FIELDS: Record<string, string[]> = {
  'savers.order.paid': [
    'orderId',
    'reference',
    'purchaserRef',
    'fulfilmentType',
    'siteName',
    'lines',
    'totalMinor',
    'savingMinor',
    'currency',
    'collectionStart',
    'collectionEnd',
    'siteTimezone',
    'receipt',
  ],
  'savers.order.collected': [
    'orderId',
    'purchaserRef',
    'foodRecipientRef',
    'collectorRef',
    'method',
    'collectedAt',
    'currency',
    'totalMinor',
    'savingMinor',
    'lines',
    'receiptAckRequired',
  ],
  'savers.order.no_show': ['orderId', 'purchaserRef'],
  'savers.order.cancelled': ['orderId', 'purchaserRef', 'by', 'reason', 'refundMinor'],
  'savers.order.refunded': ['orderId', 'purchaserRef', 'refundMinor', 'totalRefundedMinor', 'partial'],
  'savers.gift.updated': ['orderId', 'purchaserRef', 'recipientRef', 'state'],
  'savers.gift.reminder_due': ['orderId', 'purchaserRef'],
  'savers.issue.updated': ['issueId', 'orderId', 'purchaserRef', 'status'],
  'savers.recall.issued': [
    'recallId',
    'orderIds',
    'purchaserRefs',
    'productName',
    'reason',
    'instructions',
    'businessName',
  ],
};
const LINE_FIELDS = [
  'lineId',
  'name',
  'quantity',
  'kind',
  'foodType',
  'categoryKey',
  'referencePriceMinor',
  'unitPriceMinor',
  'netWeightKg',
  'productId',
  'foodDateType',
  'foodDate',
];

describe('svforb event fixtures carry what sv1 handlers read (CONTRACT §F)', () => {
  it.each(Object.entries(EVENT_FIELDS))('%s', (type, fields) => {
    const fx = fixture<Json>(`events/${type}.json`);
    const env = Array.isArray(fx.events) ? (fx.events as Json[])[0] : fx;
    expect(env.type).toBe(type);
    const data = env.data as Json;
    for (const f of fields) expect(data).toHaveProperty(f);
    if (Array.isArray(data.lines))
      for (const l of data.lines as Json[]) expect(keys(l)).toEqual([...LINE_FIELDS].sort());
    if (type === 'savers.order.paid')
      expect(keys(data.receipt)).toEqual(['abn', 'businessName', 'gstMinor', 'gstRegistered']);
  });
});

describe('svforb internal fixtures match the shapes sv1 mirrors (CONTRACT §C)', () => {
  it.each(SVFORB_CONTRACT)('%s', (file, check) => check(fixture<Json>(file)));
});
