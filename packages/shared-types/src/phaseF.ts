/**
 * Phase F: buildings / floors / units, expenses and reports.
 */
import { z } from 'zod';
import { AREA_UNITS, type PropertyStatus, type PropertyType } from './enums.js';
import { areaSchema, moneySchema, paginationQuerySchema } from './schemas.js';
import { PAYMENT_METHODS, type PaymentMethod } from './phase45.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' || v === undefined ? null : v));
const dateString = z.iso.date('Use YYYY-MM-DD.');
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Up to 20 capital letters, digits or hyphens.');

// ------------------------------------------------------------------ buildings (towers / blocks)

export const UNIT_PROPERTY_TYPES = ['FLAT', 'APARTMENT', 'COMMERCIAL_SHOP', 'OFFICE', 'OTHER'] as const;

export const buildingSchema = z.object({
  projectId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  code,
  /** Highest floor above ground, e.g. 12 for "G + 12". */
  floorsAboveGround: z.number().int().min(0).max(200),
  basements: z.number().int().min(0).max(5).default(0),
  description: optionalText(500),
});
export type BuildingInput = z.infer<typeof buildingSchema>;
export const updateBuildingSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  code: code.optional(),
  floorsAboveGround: z.number().int().min(0).max(200).optional(),
  basements: z.number().int().min(0).max(5).optional(),
  description: optionalText(500),
});
export const buildingListQuerySchema = paginationQuerySchema.extend({
  projectId: z.uuid().optional(),
  archived: z.enum(['true', 'false']).optional(),
});

/** Creates many units at once: for each floor in range, `unitsPerFloor` units numbered 101, 102 … (G01 on ground, B1-01 in basements). */
export const bulkUnitsSchema = z
  .object({
    floorFrom: z.number().int().min(-5).max(200),
    floorTo: z.number().int().min(-5).max(200),
    unitsPerFloor: z.number().int().min(1).max(50),
    propertyType: z.enum(UNIT_PROPERTY_TYPES),
    area: areaSchema,
    areaUnit: z.enum(AREA_UNITS),
    carpetArea: areaSchema.nullable().optional(),
    ratePerUnit: moneySchema,
    rateUnit: z.enum(AREA_UNITS).optional(),
    facing: optionalText(30),
    /** Property-code prefix; defaults to the building code. */
    codePrefix: code.optional(),
  })
  .refine((v) => v.floorTo >= v.floorFrom, { path: ['floorTo'], message: '"To floor" must be ≥ "From floor".' })
  .refine((v) => (v.floorTo - v.floorFrom + 1) * v.unitsPerFloor <= 2000, { path: ['unitsPerFloor'], message: 'At most 2,000 units at a time.' });
export type BulkUnitsInput = z.infer<typeof bulkUnitsSchema>;

/** Unit number for floor + position: 0 → G01, 7 → 701, 12 → 1201, -1 → B1-01. */
export function unitNumberFor(floor: number, n: number) {
  const nn = String(n).padStart(2, '0');
  if (floor === 0) return `G${nn}`;
  if (floor < 0) return `B${-floor}-${nn}`;
  return `${floor}${nn}`;
}
export const floorLabel = (floor: number) => (floor === 0 ? 'Ground' : floor < 0 ? `Basement ${-floor}` : `Floor ${floor}`);

export interface BuildingDto {
  id: string;
  projectId: string;
  projectName: string;
  name: string;
  code: string;
  floorsAboveGround: number;
  basements: number;
  description: string | null;
  archivedAt: string | null;
  createdAt: string;
  units: { total: number; available: number; booked: number; sold: number; other: number };
}

export interface BuildingUnitCell {
  id: string;
  propertyCode: string;
  unitNumber: string | null;
  propertyType: PropertyType;
  area: string;
  areaUnit: string;
  totalPrice: string;
  status: PropertyStatus;
}
export interface BuildingGridDto {
  building: BuildingDto;
  /** Top floor first. */
  floors: { floor: number; label: string; units: BuildingUnitCell[] }[];
}

// ------------------------------------------------------------------ expenses

/** Default expense heads. Stored as text so new heads can be added later without a schema change. */
export const EXPENSE_CATEGORIES = [
  'LAND_PURCHASE',
  'CONSTRUCTION',
  'MATERIALS',
  'LABOUR',
  'APPROVALS_LEGAL',
  'MARKETING',
  'SALARIES',
  'OFFICE_UTILITIES',
  'TAXES_FEES',
  'MAINTENANCE',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_STATUSES = ['RECORDED', 'VOID'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

const positiveMoney = moneySchema.refine((v) => Number(v) > 0, 'Must be greater than 0.');

export const expenseSchema = z.object({
  /** Empty = company-level expense (office, salaries …). */
  projectId: z.uuid().nullable().optional(),
  category: z.enum(EXPENSE_CATEGORIES),
  expenseDate: dateString,
  amount: positiveMoney,
  paymentMethod: z.enum(PAYMENT_METHODS),
  paidTo: z.string().trim().min(2, 'Who was paid?').max(150),
  referenceNumber: optionalText(80),
  description: optionalText(1000),
});
export type ExpenseInput = z.infer<typeof expenseSchema>;
export const updateExpenseSchema = expenseSchema.partial();
export const voidExpenseSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(500) });
export const expenseListQuerySchema = paginationQuerySchema.extend({
  projectId: z.union([z.uuid(), z.literal('none')]).optional(),
  category: z.enum(EXPENSE_CATEGORIES).optional(),
  status: z.enum(EXPENSE_STATUSES).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  format: z.enum(['json', 'csv']).optional(),
});

export interface ExpenseDto {
  id: string;
  expenseNumber: string;
  projectId: string | null;
  projectName: string | null;
  category: ExpenseCategory;
  expenseDate: string;
  amount: string;
  paymentMethod: PaymentMethod;
  paidTo: string;
  referenceNumber: string | null;
  description: string | null;
  status: ExpenseStatus;
  voidReason: string | null;
  voidedAt: string | null;
  receipt: { fileId: string; name: string } | null;
  createdBy: string | null;
  createdAt: string;
}

// ------------------------------------------------------------------ reports

export const reportQuerySchema = z
  .object({
    from: dateString.optional(),
    to: dateString.optional(),
    projectId: z.uuid().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'], message: '"To" must be on or after "From".' });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export interface ReportsDto {
  range: { from: string; to: string };
  projectId: string | null;
  /** Operational (reports:read). */
  sales: {
    bookings: number;
    value: string;
    cancelled: number;
    byMonth: { month: string; bookings: number; value: string }[];
    byProject: { projectId: string; projectName: string; bookings: number; value: string }[];
  } | null;
  inventory: {
    projectId: string;
    projectName: string;
    total: number;
    available: number;
    reserved: number;
    booked: number;
    sold: number;
    blocked: number;
    availableValue: string;
  }[] | null;
  brokers: { brokerId: string; name: string; bookings: number; salesValue: string; commissionEarned: string; commissionPaid: string }[] | null;
  /** Financial (reports:financial). */
  collections: {
    collected: string;
    refunded: string;
    net: string;
    byMonth: { month: string; collected: string; refunded: string }[];
    byMethod: { method: string; amount: string }[];
    byProject: { projectId: string; projectName: string; collected: string }[];
  } | null;
  dues: {
    outstanding: string;
    overdue: string;
    aging: { bucket: string; count: number; amount: string }[];
  } | null;
  expenses: {
    total: string;
    byCategory: { category: string; amount: string }[];
    byMonth: { month: string; amount: string }[];
    byProject: { projectId: string | null; projectName: string; amount: string }[];
  } | null;
  /** Money in (verified payments − refunds) vs money out (expenses) per project, in the date range. */
  projectCash: { projectId: string | null; projectName: string; collected: string; expenses: string; net: string }[] | null;
}
