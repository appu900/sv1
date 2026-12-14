/** Typed `data` of the CONTRACT §F events sv1 handles. Every field is read defensively (svforb may add fields). */

export interface EventLine {
  lineId: string;
  name: string;
  quantity: number;
  kind: string | null;
  foodType: string | null;
  categoryKey: string | null;
  referencePriceMinor: number | null;
  unitPriceMinor: number | null;
  netWeightKg: number | null;
  productId: string | null;
  foodDateType: string | null;
  foodDate: string | null;
}

export interface OrderPaidData {
  orderId: string;
  reference: string;
  purchaserRef: string;
  fulfilmentType: string;
  siteName: string;
  lines: EventLine[];
  totalMinor: number;
  savingMinor: number;
  currency: string;
  collectionStart: string;
  collectionEnd: string;
  siteTimezone: string;
  receipt: { businessName: string; abn: string | null; gstMinor: number; gstRegistered: boolean };
}

export interface OrderNoShowData {
  orderId: string;
  purchaserRef: string;
}

export interface OrderCancelledData {
  orderId: string;
  purchaserRef: string;
  by: 'CONSUMER' | 'BUSINESS' | 'ADMIN';
  reason: string | null;
  refundMinor: number;
}

export interface OrderRefundedData {
  orderId: string;
  purchaserRef: string;
  refundMinor: number;
  totalRefundedMinor: number;
  partial: boolean;
}

export interface RecallIssuedData {
  recallId: string;
  orderIds: string[];
  purchaserRefs: string[];
  productName: string;
  reason: string;
  instructions: string;
  businessName: string;
}

export const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const date = (v: unknown): Date | null => {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function lines(v: unknown): EventLine[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((l): l is Record<string, unknown> => typeof l === 'object' && l !== null)
    .filter((l) => str(l.lineId) && str(l.name))
    .map((l) => ({
      lineId: str(l.lineId)!,
      name: str(l.name)!,
      quantity: num(l.quantity) ?? 1,
      kind: str(l.kind),
      foodType: str(l.foodType),
      categoryKey: str(l.categoryKey),
      referencePriceMinor: num(l.referencePriceMinor),
      unitPriceMinor: num(l.unitPriceMinor),
      netWeightKg: num(l.netWeightKg),
      productId: str(l.productId),
      foodDateType: str(l.foodDateType),
      foodDate: str(l.foodDate),
    }));
}
