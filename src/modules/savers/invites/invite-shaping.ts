import { SvforbInvite, SvforbInviteResolve } from '../svforb/svforb.types';

/**
 * Share-sheet text (svforb returns only the link; C.6 "sv1 builds the share text around `url`"). Written in the
 * purchaser's voice because it is sent from their phone. `shop` is known once sv1 has the order's paid event.
 */
export function shareText(
  invite: Pick<SvforbInvite, 'kind' | 'url'>,
  shop: string | null,
  recipientName?: string,
): string {
  const from = shop ? ` from ${shop}` : '';
  if (invite.kind === 'GIFT') {
    const hi = recipientName ? `Hi ${recipientName}! ` : '';
    return `${hi}I've sent you some food${from} with Saveful. It's already paid for: claim it here ${invite.url}`;
  }
  return `Could you collect my Saveful order${from}? Open this link to get the collection details: ${invite.url}`;
}

/**
 * The C09 landing, rebuilt field by field: whatever svforb adds later, no price, total or other money field reaches a
 * recipient through sv1 (R-GFT-03; the V5 acceptance line).
 */
export function shapeResolve(r: SvforbInviteResolve): SvforbInviteResolve {
  const s = r.site ?? ({} as SvforbInviteResolve['site']);
  return {
    inviteId: r.inviteId,
    kind: r.kind,
    status: r.status,
    senderName: r.senderName ?? null,
    recipientName: r.recipientName ?? null,
    message: r.message ?? null,
    orderReference: r.orderReference,
    collectionStart: r.collectionStart,
    collectionEnd: r.collectionEnd,
    siteTimezone: r.siteTimezone,
    expiresAt: r.expiresAt,
    site: {
      name: s.name,
      businessName: s.businessName,
      address: s.address ?? null,
      lat: s.lat ?? null,
      lng: s.lng ?? null,
      collectionInstructions: s.collectionInstructions ?? null,
    },
    lines: (r.lines ?? []).map((l) => ({
      name: l.name,
      quantity: l.quantity,
      kind: l.kind,
      foodType: l.foodType,
      categoryKey: l.categoryKey ?? null,
      allergens: l.allergens ?? [],
      mayContainAllergens: !!l.mayContainAllergens,
      dietary: l.dietary ?? [],
      foodDateType: l.foodDateType,
      foodDate: l.foodDate ?? null,
    })),
  };
}
