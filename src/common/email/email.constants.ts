export const EMAIL_QUEUE_NAME = 'email';

export enum EmailJobType {
  OTP = 'otp',
  WELCOME = 'welcome',
  PASSWORD_RESET = 'password-reset',
  ACCOUNT_DELETION = 'account-deletion',
  CHEF_REFERRAL_STATEMENT = 'chef-referral-statement',
  SAVERS_RECEIPT = 'savers-receipt',
  SAVERS_RECALL = 'savers-recall',
}

export interface OTPEmailJobData {
  type: EmailJobType.OTP;
  email: string;
  otpCode: string;
  expiryMinutes: number;
}

export interface WelcomeEmailJobData {
  type: EmailJobType.WELCOME;
  email: string;
  userName: string;
}

export interface PasswordResetEmailJobData {
  type: EmailJobType.PASSWORD_RESET;
  email: string;
  otpCode: string;
  expiryMinutes: number;
}

export interface AccountDeletionEmailJobData {
  type: EmailJobType.ACCOUNT_DELETION;
  email: string;
  userName: string;
}

export interface ChefReferralStatementEmailJobData {
  type: EmailJobType.CHEF_REFERRAL_STATEMENT;
  email: string;
  chefName: string;
  quarter: string;
  /** Pre-formatted, e.g. "A$123.45". */
  paidAmount: string;
  paidAt: string;
  paymentReference: string;
  /** Earned amounts per currency included in this payout. */
  lines: Array<{ label: string; amount: string }>;
  portalUrl: string;
}

/** Saveful Savers receipt (R-ORD-10). Amounts and times are pre-formatted by the Savers module. */
export interface SaversReceiptEmailJobData {
  type: EmailJobType.SAVERS_RECEIPT;
  email: string;
  firstName: string | null;
  reference: string;
  businessName: string;
  abn: string | null;
  siteName: string;
  collectionWindow: string;
  lines: Array<{ label: string; amount: string }>;
  total: string;
  saving: string | null;
  gstLine: string;
  orderUrl: string;
}

/** Saveful Savers food recall alert. */
export interface SaversRecallEmailJobData {
  type: EmailJobType.SAVERS_RECALL;
  email: string;
  firstName: string | null;
  productName: string;
  businessName: string;
  reason: string;
  instructions: string;
}

export type EmailJobData =
  | OTPEmailJobData
  | WelcomeEmailJobData
  | PasswordResetEmailJobData
  | AccountDeletionEmailJobData
  | ChefReferralStatementEmailJobData
  | SaversReceiptEmailJobData
  | SaversRecallEmailJobData;

/**
 * The address as it may appear in logs. Savers emails never log a full address (Savers privacy rule); the other
 * types keep their existing log lines unchanged.
 */
export function emailForLog(data: Pick<EmailJobData, 'type' | 'email'>): string {
  if (data.type !== EmailJobType.SAVERS_RECEIPT && data.type !== EmailJobType.SAVERS_RECALL) return data.email;
  const [local = '', domain = ''] = data.email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}
