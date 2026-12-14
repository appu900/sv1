/**
 * svforb internal API shapes (CONTRACT §C), mirrored field for field. Never add a field here that CONTRACT does not
 * have: these types are checked against docs/savers/contracts/fixtures/internal/*.json in svforb-contract.spec.ts.
 */

export type ProductKind = 'BAG' | 'ITEM';
export type FoodType = 'READY_TO_EAT' | 'INGREDIENT' | 'MIXED';
export type FoodDateType = 'USE_BY' | 'BEST_BEFORE' | 'NOT_APPLICABLE';
export type DiscoverCollection = 'NOW' | 'TODAY' | 'TOMORROW' | 'ANY';
export type DiscoverUseBy = 'ANY' | 'TODAY' | 'TOMORROW';
export type DiscoverSort = 'NEAREST' | 'ENDING_SOON' | 'BIGGEST_SAVING' | 'LOWEST_PRICE';

export const PRODUCT_KINDS: readonly ProductKind[] = ['BAG', 'ITEM'];
export const FOOD_TYPES: readonly FoodType[] = ['READY_TO_EAT', 'INGREDIENT', 'MIXED'];
export const DISCOVER_COLLECTIONS: readonly DiscoverCollection[] = ['NOW', 'TODAY', 'TOMORROW', 'ANY'];
export const DISCOVER_USE_BY: readonly DiscoverUseBy[] = ['ANY', 'TODAY', 'TOMORROW'];
export const DISCOVER_SORTS: readonly DiscoverSort[] = ['NEAREST', 'ENDING_SOON', 'BIGGEST_SAVING', 'LOWEST_PRICE'];
export const DISCOVER_MAX_RADIUS_KM = 25;
export const SITES_BATCH_MAX = 100;
export const SITE_REF = /^site_[1-9]\d{0,9}$/;

export interface SvforbPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface SvforbPage<T> {
  rows: T[];
  pagination: SvforbPagination;
}

/** C.1 Card (discover rows, shop offers; R-DSC-02). */
export interface SvforbCard {
  id: string;
  siteRef: string;
  siteName: string;
  businessName: string;
  businessType: string | null;
  kind: ProductKind;
  name: string;
  imageUrl: string | null;
  categoryKey: string;
  foodType: FoodType;
  referencePriceMinor: number;
  saverPriceMinor: number;
  savingMinor: number;
  savingPct: number;
  currency: string;
  remaining: number;
  collectionStart: string;
  collectionEnd: string;
  siteTimezone: string;
  lat: number;
  lng: number;
  distanceMeters: number | null;
}

export interface SvforbOfferSite {
  siteRef: string;
  name: string;
  businessName: string;
  businessType: string | null;
  address: string;
  postcode: string | null;
  lat: number;
  lng: number;
  siteTimezone: string;
  collectionInstructions: string | null;
}

/** C.1 `GET /internal/savers/listings/:publicId`. */
export interface SvforbOfferDetail extends SvforbCard {
  description: string | null;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  typicalContents: string[];
  storage: string | null;
  instructions: string | null;
  foodDateType: FoodDateType | null;
  foodDate: string | null;
  foodDateTime: string | null;
  maxPerCustomer: number | null;
  site: SvforbOfferSite;
}

/** C.1 discover query (everything optional except the point). Lists are sent comma-separated. */
export interface SvforbDiscoverQuery {
  lat: number;
  lng: number;
  radiusKm?: number;
  q?: string;
  kind?: ProductKind;
  categories?: string[];
  foodType?: FoodType;
  businessTypes?: string[];
  collection?: DiscoverCollection;
  maxPriceMinor?: number;
  minSavingPct?: number;
  useBy?: DiscoverUseBy;
  dietary?: string[];
  siteRefs?: string[];
  sort?: DiscoverSort;
  page?: number;
  pageSize?: number;
}

export interface SvforbSiteBatchRow {
  siteRef: string;
  name: string;
  businessName: string;
  businessType: string | null;
  distanceMeters: number | null;
  liveOfferCount: number;
}

/** Who the call is for (`X-Saveful-Consumer` / `X-Saveful-Consumer-Name`). */
export interface SvforbConsumer {
  /** `usr_<ObjectId>` */
  ref: string;
  /** First name; URI-encoded into the header by the client. */
  name?: string | null;
}

// ---- Orders (CONTRACT §C.2–C.5, C.7) ----

export type FulfilmentType = 'SELF_COLLECT' | 'NOMINATED_COLLECTOR' | 'GIFT' | 'DELIVERY';
export const FULFILMENT_TYPES: readonly FulfilmentType[] = ['SELF_COLLECT', 'NOMINATED_COLLECTOR', 'GIFT', 'DELIVERY'];
export type OrdersScope = 'ACTIVE' | 'PAST' | 'GIFTS';
export const ORDERS_SCOPES: readonly OrdersScope[] = ['ACTIVE', 'PAST', 'GIFTS'];
export type OrderRole = 'PURCHASER' | 'NOMINEE' | 'GIFT_RECIPIENT';
export const CHECKOUT_MAX_LINES = 10;
export const CHECKOUT_MAX_QUANTITY = 99;
/** svforb public ids (cuid) and anything else sv1 forwards as a path segment. */
export const PUBLIC_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface SvforbCheckoutRequest {
  siteRef: string;
  lines: Array<{ listingId: string; quantity: number }>;
  fulfilmentType: FulfilmentType;
  termsAccepted: boolean;
  saveCard: boolean;
  expectedTotalMinor: number;
}

export interface SvforbCheckoutResponse {
  orderId: string;
  reference: string;
  totalMinor: number;
  currency: string;
  savingMinor: number;
  reservationExpiresAt: string;
  payment: {
    provider: string;
    clientSecret: string;
    customerId: string;
    ephemeralKeySecret: string;
    merchantCountry: string;
  };
}

export interface SvforbPaymentStatus {
  orderId: string;
  reference: string;
  status: string;
  failureReason: 'DECLINED' | 'CANCELLED' | 'EXPIRED' | 'STOCK_GONE' | null;
}

/** My Orders row. Money fields are absent for a GIFT_RECIPIENT. */
export interface SvforbOrderRow {
  orderId: string;
  reference: string;
  status: string;
  consumerStatusLabel: string;
  role: OrderRole;
  fulfilmentType: FulfilmentType;
  siteName: string;
  siteTimezone: string;
  collectionStart: string;
  collectionEnd: string;
  lines: Array<{ name: string; quantity: number }>;
  totalMinor?: number;
  currency?: string;
  gift: { state: string; recipientName: string | null } | null;
  receiptAckState: ReceiptAckState;
}

export type ReceiptAckState = 'NOT_REQUIRED' | 'PENDING' | 'ACKNOWLEDGED';

export interface SvforbOrderLine {
  lineId: string;
  name: string;
  quantity: number;
  kind: ProductKind;
  foodType: FoodType;
  categoryKey: string;
  unitPriceMinor?: number;
  rating: number | null;
}

export interface SvforbOrderDetail {
  orderId: string;
  reference: string;
  status: string;
  consumerStatusLabel: string;
  fulfilmentType: FulfilmentType;
  role: OrderRole;
  site: { name: string; address: string; lat: number; lng: number; siteTimezone: string };
  lines: SvforbOrderLine[];
  totalMinor?: number;
  currency?: string;
  savingMinor?: number;
  collectionStart: string;
  collectionEnd: string;
  canSwipeNow: boolean;
  canCancel: boolean;
  cancelCutoffAt: string | null;
  code: string | null;
  gift: { state: string; recipientName: string | null; message: string | null } | null;
  refund: { state: string; refundedMinor: number } | null;
  issue: { state: string };
  receiptAckState: ReceiptAckState;
  rating: { allowed: boolean };
  receiptUrl: string | null;
}

export interface SvforbOrderStatus {
  orderId: string;
  status: string;
  canSwipeNow: boolean;
  collectionStart: string;
  collectionEnd: string;
  lateUntil: string | null;
  collectedAt: string | null;
  redemptionMethod: 'CONSUMER_SWIPE' | 'RETAILER_CODE' | null;
  receiptAckState: ReceiptAckState;
}

export interface SvforbCancelPreview {
  orderId: string;
  canCancel: boolean;
  cancelCutoffAt: string;
  refundMinor: number;
  currency: string;
  siteTimezone: string;
  blockedReason: 'TOO_LATE' | 'NOT_CANCELLABLE' | null;
}

export interface SvforbCancelResult {
  orderId: string;
  status: string;
  refundMinor: number;
  currency: string;
}

// ---- Invites: nominees and gifts (CONTRACT §C.6) ----

export type InviteKind = 'NOMINEE' | 'GIFT';
export const INVITE_KINDS: readonly InviteKind[] = ['NOMINEE', 'GIFT'];
/** 32 random bytes, base64url (43 chars) today; allow some room without accepting anything that is not base64url. */
export const INVITE_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;
export const INVITE_RECIPIENT_NAME_MAX = 80;
export const INVITE_MESSAGE_MAX = 150;

export interface SvforbInviteCreateRequest {
  kind: InviteKind;
  recipientName?: string;
  message?: string;
}

export interface SvforbInvite {
  inviteId: string;
  kind: InviteKind;
  url: string;
  expiresAt: string;
}

export interface SvforbInviteStatus {
  inviteId: string;
  status: string;
}

export interface SvforbInviteSite {
  name: string;
  businessName: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  collectionInstructions: string | null;
}

export interface SvforbInviteLine {
  name: string;
  quantity: number;
  kind: ProductKind;
  foodType: FoodType;
  categoryKey: string | null;
  allergens: string[];
  mayContainAllergens: boolean;
  dietary: string[];
  foodDateType: FoodDateType;
  foodDate: string | null;
}

/** C09 landing. svforb sends no money for either kind; sv1 re-builds it field by field so none can slip through. */
export interface SvforbInviteResolve {
  inviteId: string;
  kind: InviteKind;
  status: 'READY' | 'ACCEPTED';
  senderName: string | null;
  recipientName: string | null;
  message: string | null;
  orderReference: string;
  collectionStart: string;
  collectionEnd: string;
  siteTimezone: string;
  expiresAt: string;
  site: SvforbInviteSite;
  lines: SvforbInviteLine[];
}

export interface SvforbInviteAccept {
  orderId: string;
  role: 'NOMINEE' | 'GIFT_RECIPIENT';
}

// ---- Issues, photo uploads, ratings (CONTRACT §C issues / presign, C.8) ----

export type IssueReason =
  | 'NOT_AS_DESCRIBED'
  | 'MISSING_ITEMS'
  | 'QUALITY_OR_SAFETY'
  | 'SHOP_CLOSED_OR_NOT_FOUND'
  | 'OTHER';
export const ISSUE_REASONS: readonly IssueReason[] = [
  'NOT_AS_DESCRIBED',
  'MISSING_ITEMS',
  'QUALITY_OR_SAFETY',
  'SHOP_CLOSED_OR_NOT_FOUND',
  'OTHER',
];
export const ISSUE_DETAILS_MAX = 1000;
export const ISSUE_PHOTOS_MAX = 3;
export const ISSUE_PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;
/** svforb upload ids are S3 keys (`savers/issues/<hash>/<name>`). */
export const UPLOAD_ID = /^[A-Za-z0-9/_.-]{1,256}$/;

export interface SvforbIssueCreateRequest {
  reason: IssueReason;
  details: string;
  photoUploadIds?: string[];
}

export interface SvforbIssue {
  id: string;
  orderId: string;
  status: string;
  reason: IssueReason;
  reportedAt: string;
}

export interface SvforbPresign {
  uploadId: string;
  uploadUrl: string;
}

export interface SvforbRating {
  lineId: string;
  score: number;
}

// ---- Saved cards (CONTRACT §C.3) ----

export interface SvforbPaymentMethod {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}
