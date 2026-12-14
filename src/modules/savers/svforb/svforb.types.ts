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
