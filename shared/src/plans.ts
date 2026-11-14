import type { BillingCycle, PlanId } from './enums';

/**
 * SaaS plan catalogue. Single source of truth for the pricing page, the billing page
 * and the feature / limit checks. The future backend should serve the same shape.
 */
export const FEATURES = ['referrals', 'brokerNetwork', 'reports', 'customerPortal', 'whiteLabel', 'apiAccess', 'multiBranch', 'prioritySupport'] as const;
export type Feature = (typeof FEATURES)[number];

export const FEATURE_LABELS: Record<Feature, string> = {
  referrals: 'Referral program & referral rewards',
  brokerNetwork: 'Broker network, multi-level commission & promotions',
  reports: 'Advanced reports with PDF / Excel export',
  customerPortal: 'Customer self-service portal',
  whiteLabel: 'White-label branding & custom domain',
  apiAccess: 'REST API & webhooks',
  multiBranch: 'Multiple branches / companies',
  prioritySupport: 'Dedicated account manager & priority support',
};

export const LIMITS = ['projects', 'users', 'leads'] as const;
export type LimitKey = (typeof LIMITS)[number];
export const LIMIT_LABELS: Record<LimitKey, string> = {
  projects: 'Projects',
  users: 'Team members (admins, brokers & assistants)',
  leads: 'Leads in CRM',
};

export interface Plan {
  id: PlanId;
  name: string;
  tagline: string;
  /** Price per month in paise, excluding GST. */
  monthlyPaise: number;
  /** Price per year in paise, excluding GST (two months free). */
  yearlyPaise: number;
  /** null = unlimited */
  limits: Record<LimitKey, number | null>;
  features: Feature[];
  highlight?: boolean;
}

/** Everything every plan gets – shown on the pricing page. */
export const CORE_FEATURES = [
  'Lead management with Kanban pipeline',
  'Follow-ups, reminders & task lists',
  'Site-visit scheduling & feedback',
  'Activity timeline for every lead & customer',
  'Projects, plot inventory & visual layouts',
  'Customers, KYC, bookings & verified payments',
  'Direct broker commission & payout ledger',
  'Payment receipts (PDF)',
];

export const PLANS: Plan[] = [
  {
    id: 'BASIC',
    name: 'Basic',
    tagline: 'For a single-office developer or broker getting organised.',
    monthlyPaise: 2_499_00,
    yearlyPaise: 24_990_00,
    limits: { projects: 3, users: 10, leads: 1000 },
    features: [],
  },
  {
    id: 'COMMERCIAL',
    name: 'Commercial',
    tagline: 'For growing real estate businesses with a broker network.',
    monthlyPaise: 6_999_00,
    yearlyPaise: 69_990_00,
    limits: { projects: 20, users: 50, leads: 10000 },
    features: ['referrals', 'brokerNetwork', 'reports', 'customerPortal'],
    highlight: true,
  },
  {
    id: 'ENTERPRISE',
    name: 'Enterprise',
    tagline: 'For large developers, multi-city teams and channel partners.',
    monthlyPaise: 14_999_00,
    yearlyPaise: 149_990_00,
    limits: { projects: null, users: null, leads: null },
    features: ['referrals', 'brokerNetwork', 'reports', 'customerPortal', 'whiteLabel', 'apiAccess', 'multiBranch', 'prioritySupport'],
  },
];

export const GST_PCT = 18;
export const TRIAL_DAYS = 14;

export const planById = (id: PlanId): Plan => PLANS.find((p) => p.id === id)!;
export const planPrice = (id: PlanId, cycle: BillingCycle) => (cycle === 'YEARLY' ? planById(id).yearlyPaise : planById(id).monthlyPaise);
export const planHas = (id: PlanId, f: Feature) => planById(id).features.includes(f);
/** Cheapest plan that includes a feature – used for "Upgrade to …" prompts. */
export const planFor = (f: Feature): Plan => PLANS.find((p) => p.features.includes(f))!;
