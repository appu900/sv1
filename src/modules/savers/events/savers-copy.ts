import { clip } from './savers-format';

/**
 * Every consumer-facing Savers push string (V3). No design copy exists yet: these are listed in the V3 handoff and
 * the morning report for content sign-off. `data.type` values are what the app routes on.
 */
export const PUSH_TYPE = {
  ORDER_PAID: 'savers_order_paid',
  COLLECTION_OPENING: 'savers_collection_opening',
  ORDER_NO_SHOW: 'savers_order_no_show',
  ORDER_CANCELLED: 'savers_order_cancelled',
  ORDER_REFUNDED: 'savers_order_refunded',
  RECALL: 'savers_recall',
  GIFT_COLLECTED: 'savers_gift_collected',
  GIFT_ACCEPTED: 'savers_gift_accepted',
  GIFT_DECLINED: 'savers_gift_declined',
  GIFT_EXPIRED: 'savers_gift_expired',
  GIFT_REMINDER: 'savers_gift_reminder',
  ISSUE_RESOLVED: 'savers_issue_resolved',
  OFFER_NEARBY: 'savers_offer_nearby',
  OFFER_FAVOURITE: 'savers_offer_favourite',
  OFFER_RESTOCKED: 'savers_offer_restocked',
  OFFER_NEW_RETAILER: 'savers_offer_new_retailer',
} as const;

export const COPY = {
  orderPaid: (siteName: string | null, when: string | null) => ({
    title: 'Order confirmed',
    body: clip(
      siteName && when
        ? `Collect from ${siteName}, ${when}. Show your order in the app when you arrive.`
        : 'Your Saveful Savers order is confirmed. Open the app to see when to collect it.',
    ),
  }),
  collectionOpening: (siteName: string | null, at: string | null) => ({
    title: 'Collection opens soon',
    body: clip(
      siteName && at
        ? `Your order at ${siteName} is ready to collect from ${at}.`
        : 'Your Saveful Savers order is ready to collect soon.',
    ),
  }),
  noShow: (siteName: string | null) => ({
    title: 'Order not collected',
    body: clip(
      siteName
        ? `Your order at ${siteName} wasn't collected in time, so it can no longer be picked up.`
        : "Your Saveful Savers order wasn't collected in time, so it can no longer be picked up.",
    ),
  }),
  cancelledByShop: (siteName: string | null, refund: string) => ({
    title: 'Order cancelled',
    body: clip(`${siteName ?? 'The shop'} had to cancel your order. ${refund} is being refunded to your card.`),
  }),
  cancelledBySaveful: (refund: string) => ({
    title: 'Order cancelled',
    body: clip(`We had to cancel your Saveful Savers order. ${refund} is being refunded to your card.`),
  }),
  refunded: (amount: string, partial: boolean) => ({
    title: 'Refund processed',
    body: clip(
      `${partial ? 'A partial refund of ' : ''}${amount} is on its way back to your card. It can take 5–10 business days to appear.`,
    ),
  }),
  recall: (productName: string, businessName: string) => ({
    title: 'Important food recall',
    body: clip(`${businessName} has recalled ${productName}. Please don't eat it. Tap for what to do.`),
  }),
  giftCollected: (recipientName: string | null, siteName: string | null) => ({
    title: 'Your gift was collected',
    body: clip(
      `${recipientName ?? 'Your friend'} collected the food you sent${siteName ? ` from ${siteName}` : ''}. Thanks for saving good food!`,
    ),
  }),
  // V5 gifts (R-GFT-05/06) and problem reports (R-ORD-34)
  giftAccepted: (recipientName: string | null, siteName: string | null) => ({
    title: 'Your gift was claimed',
    body: clip(
      `${recipientName ?? 'Your friend'} claimed the food you sent${siteName ? ` from ${siteName}` : ''}. We'll let you know when it's collected.`,
    ),
  }),
  giftDeclined: (recipientName: string | null) => ({
    title: 'Your gift was declined',
    body: clip(
      `${recipientName ?? 'Your friend'} can't collect the food you sent. Send it to someone else or collect it yourself.`,
    ),
  }),
  giftExpired: (siteName: string | null) => ({
    title: "Your gift wasn't claimed",
    body: clip(`The food you sent${siteName ? ` from ${siteName}` : ''} wasn't claimed before collection closed.`),
  }),
  giftReminder: (siteName: string | null) => ({
    title: "Your gift hasn't been claimed yet",
    body: clip(
      `Collection${siteName ? ` at ${siteName}` : ''} opens in an hour. Remind them, send it to someone else, or collect it yourself.`,
    ),
  }),
  issueResolved: (siteName: string | null, refund: string | null) => ({
    title: 'Problem report outcome',
    body: clip(
      `We've looked into the problem you reported with your order${siteName ? ` from ${siteName}` : ''}. ` +
        (refund ? `${refund} is being refunded to your card.` : 'Tap to see what we found.'),
    ),
  }),
  // V6 discovery (marketing; SPEC §9). `offer` = "{name}: {saver price} instead of {usual}. Collect {window}."
  offerNearby: (business: string, offer: string) => ({
    title: `${business} has food to save near you`,
    body: clip(offer),
  }),
  offerFavourite: (business: string, offer: string) => ({ title: `New from ${business}`, body: clip(offer) }),
  offerRestocked: (business: string, offer: string) => ({ title: `Back in stock at ${business}`, body: clip(offer) }),
  offerNewRetailer: (business: string, offer: string) => ({ title: `New on Saveful: ${business}`, body: clip(offer) }),
};
