/**
 * The one Savers hook inside an existing sv1 flow: `AuthService.deleteAccount` calls it before deleting the user.
 * Optional injection there, so sv1 works the same without the Savers module. Never throws.
 */
export const SAVERS_ACCOUNT_DELETION = Symbol('SAVERS_ACCOUNT_DELETION');

export interface SaversAccountDeletion {
  beforeDelete(userId: string): Promise<void>;
}
