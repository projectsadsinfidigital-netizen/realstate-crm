/** Keeps the frontend-facing enums / permission catalogue in sync with the database. */
import { describe, expect, it } from 'vitest';
import * as shared from '@rems/shared-types';
import * as prismaEnums from '../generated/prisma/enums.js';
import { api } from './helpers.js';
import { db } from '../shared/db.js';

const pairs: [string, readonly string[], Record<string, string>][] = [
  ['CompanyStatus', shared.COMPANY_STATUSES, prismaEnums.CompanyStatus],
  ['UserStatus', shared.USER_STATUSES, prismaEnums.UserStatus],
  ['SubscriptionStatus', shared.SUBSCRIPTION_STATUSES, prismaEnums.SubscriptionStatus],
  ['BillingCycle', shared.BILLING_CYCLES, prismaEnums.BillingCycle],
  ['ProjectType', shared.PROJECT_TYPES, prismaEnums.ProjectType],
  ['ProjectStatus', shared.PROJECT_STATUSES, prismaEnums.ProjectStatus],
  ['PropertyType', shared.PROPERTY_TYPES, prismaEnums.PropertyType],
  ['AreaUnit', shared.AREA_UNITS, prismaEnums.AreaUnit],
  ['PropertyStatus', shared.PROPERTY_STATUSES, prismaEnums.PropertyStatus],
];

describe('shared-types ↔ Prisma schema', () => {
  it.each(pairs)('%s values match', (_name, sharedValues, prismaEnum) => {
    expect([...sharedValues].sort()).toEqual(Object.values(prismaEnum).sort());
  });

  it('the permission catalogue is fully seeded', async () => {
    const keys = await db.system((tx) => tx.permission.findMany({ select: { key: true } }));
    expect(keys.map((k) => k.key).sort()).toEqual([...shared.PERMISSION_KEYS].sort());
  });

  it('no lead / CRM pipeline permissions exist', () => {
    expect(shared.PERMISSION_KEYS.some((k) => /lead|pipeline|campaign/i.test(k))).toBe(false);
  });
});

describe('GET /health', () => {
  it('reports database connectivity without tenant resolution', async () => {
    const res = await api().get('/api/v1/health').set('Host', 'unknown-host.example');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', database: 'ok' });
  });
});
