import { SQFT_PER_UNIT, type AreaUnit } from '@rems/shared-types';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * total = area (converted from areaUnit into rateUnit) × rate per rateUnit, rounded half-up to paise.
 *
 *   1200 SQFT @ ₹2,500/SQFT               = ₹30,00,000.00
 *   200 SQYD  @ ₹2,500/SQFT (200×9 sqft)  = ₹45,00,000.00
 */
export function calculateTotalPrice(area: string, areaUnit: AreaUnit, rate: string, rateUnit: AreaUnit): Prisma.Decimal {
  const areaInRateUnits = new Prisma.Decimal(area).mul(SQFT_PER_UNIT[areaUnit]).div(SQFT_PER_UNIT[rateUnit]);
  return areaInRateUnits.mul(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}
