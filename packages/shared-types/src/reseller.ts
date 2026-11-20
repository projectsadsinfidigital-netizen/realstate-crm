/** Reseller (white-label partner) module – values shared by the API and the frontends. */

export const RESELLER_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'CANCELLED'] as const;
export type ResellerStatus = (typeof RESELLER_STATUSES)[number];

/**
 * RESELLER_ADMIN      – runs the partner account: team, companies, branding, domains, KYC, billing view
 * SUB_RESELLER_ADMIN  – staff member who only sees the companies assigned to them
 */
export const RESELLER_USER_ROLES = ['RESELLER_ADMIN', 'SUB_RESELLER_ADMIN'] as const;
export type ResellerUserRole = (typeof RESELLER_USER_ROLES)[number];

export const RESELLER_USER_ROLE_LABELS: Record<ResellerUserRole, string> = {
  RESELLER_ADMIN: 'Partner admin',
  SUB_RESELLER_ADMIN: 'Partner staff',
};

export const RESELLER_DOMAIN_STATUSES = ['PENDING', 'VERIFIED', 'FAILED', 'EXPIRED'] as const;
export const RESELLER_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID'] as const;
export type ResellerInvoiceStatus = (typeof RESELLER_INVOICE_STATUSES)[number];
export const PARTNER_DOCUMENT_TYPES = ['GST_CERTIFICATE', 'PAN_CARD', 'ADDRESS_PROOF', 'ID_PROOF', 'AGREEMENT', 'OTHER'] as const;
export type PartnerDocumentType = (typeof PARTNER_DOCUMENT_TYPES)[number];
export const DOCUMENT_REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** Platform settings used by the reseller module (defaults; the Super Admin can change them). */
export const RESELLER_SETTING_DEFAULTS = {
  resellerTrialDays: 14,
  resellerTrialCompanyLimit: 2,
  resellerGraceDays: 7,
  /** Days before the due date on which reminders are sent (0 = on the due date). */
  resellerReminderDays: [7, 1, 0],
  /** Unpaid-trial data is kept this many days after the trial ends. */
  resellerTrialRetentionDays: 30,
} as const;

/** The reseller context of a signed-in reseller user (reseller portal). */
export interface ResellerSession {
  resellerUserId: string;
  resellerId: string;
  resellerName: string;
  resellerSlug: string;
  resellerStatus: ResellerStatus;
  role: ResellerUserRole;
  email: string;
  fullName: string;
}
