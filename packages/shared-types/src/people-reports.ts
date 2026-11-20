/** Customer and broker reports (admin, date-wise). */
import { z } from 'zod';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

export const peopleReportQuerySchema = z
  .object({
    from: dateString.optional(),
    to: dateString.optional(),
    projectId: z.uuid().optional(),
    brokerId: z.uuid().optional(),
    search: z.string().trim().max(100).optional(),
    /**
     * active = only people with something in the period (registered / joined, booked, paid,
     * commission); all = everyone, with the period columns showing 0 where nothing happened.
     */
    scope: z.enum(['active', 'all']).default('active'),
    format: z.enum(['json', 'csv']).optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'], message: '"To" must be on or after "From".' });
export type PeopleReportQuery = z.infer<typeof peopleReportQuerySchema>;

export interface CustomerReportRow {
  id: string;
  customerCode: string;
  fullName: string;
  mobile: string;
  alternateMobile: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  kycStatus: string;
  status: string;
  registeredOn: string;
  brokers: string[];
  projects: string[];
  units: string[];
  bookings: number;
  cancelledBookings: number;
  bookingsInPeriod: number;
  agreedValue: string;
  payable: string;
  receivedInPeriod: string;
  refundedInPeriod: string;
  totalReceived: string;
  outstanding: string;
  overdue: string;
  nextDueDate: string | null;
  nextDueAmount: string | null;
  lastPaymentDate: string | null;
  lastPaymentAmount: string | null;
}

export interface CustomerReportDto {
  from: string;
  to: string;
  rows: CustomerReportRow[];
  totals: {
    customers: number;
    bookingsInPeriod: number;
    receivedInPeriod: string;
    totalReceived: string;
    outstanding: string;
    overdue: string;
  };
}

export interface BrokerReportRow {
  id: string;
  brokerCode: string;
  fullName: string;
  phone: string | null;
  email: string;
  level: string;
  upline: string | null;
  status: string;
  joiningDate: string;
  projects: string[];
  customers: number;
  customerNames: string[];
  bookingsInPeriod: number;
  salesInPeriod: string;
  cancelledInPeriod: number;
  totalBookings: number;
  totalSales: string;
  collectedInPeriod: string;
  outstanding: string;
  commissionEarnedInPeriod: string;
  commissionPaidInPeriod: string;
  commissionPendingApproval: string;
  commissionPayable: string;
  commissionPaidTotal: string;
}

export interface BrokerReportDto {
  from: string;
  to: string;
  rows: BrokerReportRow[];
  totals: {
    brokers: number;
    bookingsInPeriod: number;
    salesInPeriod: string;
    collectedInPeriod: string;
    commissionEarnedInPeriod: string;
    commissionPayable: string;
  };
}
