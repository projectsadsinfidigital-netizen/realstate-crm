/**
 * Global search (Ctrl + K) inside a company workspace.
 * Only record types the user may read are searched, with the same scoping as the list pages:
 *  - brokers: projects / properties of assigned projects (API filter + RLS), only their own bookings
 *  - customers and brokers lists are not searched for brokers
 * At most 5 hits per type. LIKE wildcards in the term are escaped.
 * Each record type runs in its own read-only transaction in parallel (one round trip instead of five).
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { humanize, type SearchResultDto } from '@rems/shared-types';
import { actorOf, companyOf } from '../../shared/context.js';
import { db, type Tx } from '../../shared/db.js';
import { brokerScope, inAssignedProjects } from '../../shared/scope.js';
import { parse } from '../../shared/validation.js';

const querySchema = z.object({
  q: z
    .string()
    .trim()
    .min(2, 'Type at least 2 characters.')
    .max(60)
    .transform((s) => s.replace(/[\\%_]/g, '\\$&')),
});
const LIMIT = 5;

export const searchRouter = Router();

searchRouter.get('/', async (req: Request, res: Response) => {
  const { q } = parse(querySchema, req.query);
  const companyId = companyOf(req).id;
  const p = actorOf(req).permissions;
  const isBroker = p.has('self:broker');
  const ci = { contains: q, mode: 'insensitive' as const };
  const digits = q.replace(/\D/g, '');
  const t = <T>(fn: (tx: Tx) => Promise<T>) => db.tenant(companyId, fn);
  const none = Promise.resolve([] as never[]);

  // A broker whose profile is not set up yet simply gets no bookings (search itself must not fail).
  const scope = isBroker && p.has('bookings:read') ? await t((tx) => brokerScope(tx, req)).catch(() => 'NONE') : null;
  const canBookings = p.has('bookings:read') && scope !== 'NONE';
  const [projects, properties, customers, bookings, brokers] = await Promise.all([
    p.has('projects:read')
      ? t((tx) =>
          tx.project.findMany({
            where: { companyId, archivedAt: null, OR: [{ projectName: ci }, { projectCode: ci }, { city: ci }] },
            select: { id: true, projectName: true, projectCode: true, city: true },
            take: LIMIT,
          }),
        )
      : none,
    p.has('inventory:read')
      ? t((tx) =>
          tx.property.findMany({
            where: { companyId, ...inAssignedProjects(), OR: [{ propertyCode: ci }, { plotNumber: ci }, { unitNumber: ci }] },
            select: { id: true, propertyCode: true, propertyType: true, status: true, project: { select: { projectName: true } } },
            take: LIMIT,
          }),
        )
      : none,
    p.has('customers:read') && !isBroker
      ? t((tx) =>
          tx.customer.findMany({
            where: {
              companyId,
              OR: [{ fullName: ci }, { customerCode: ci }, { email: ci }, ...(digits.length >= 4 ? [{ mobile: { contains: digits } }] : [])],
            },
            select: { id: true, fullName: true, customerCode: true, mobile: true },
            take: LIMIT,
          }),
        )
      : none,
    canBookings
      ? t((tx) =>
          tx.booking.findMany({
            where: {
              companyId,
              ...(scope ? { brokerId: scope } : {}),
              OR: [{ bookingNumber: ci }, { customer: { fullName: ci } }, { property: { propertyCode: ci } }],
            },
            select: { id: true, bookingNumber: true, status: true, customer: { select: { fullName: true } }, property: { select: { propertyCode: true } } },
            orderBy: { createdAt: 'desc' },
            take: LIMIT,
          }),
        )
      : none,
    p.has('brokers:read') && !isBroker
      ? t((tx) =>
          tx.brokerProfile.findMany({
            where: { companyId, OR: [{ brokerCode: ci }, { user: { fullName: ci } }] },
            select: { id: true, brokerCode: true, user: { select: { fullName: true } } },
            take: LIMIT,
          }),
        )
      : none,
  ]);

  const results: SearchResultDto[] = [
    ...customers.map((c) => ({ type: 'customer' as const, id: c.id, title: c.fullName, subtitle: `${c.customerCode} · ${c.mobile}`, href: `/customers/${c.id}` })),
    ...properties.map((x) => ({
      type: 'property' as const,
      id: x.id,
      title: x.propertyCode,
      subtitle: `${humanize(x.propertyType)} · ${x.project.projectName} · ${humanize(x.status)}`,
      href: `/inventory/${x.id}`,
    })),
    ...bookings.map((b) => ({
      type: 'booking' as const,
      id: b.id,
      title: b.bookingNumber,
      subtitle: `${b.customer.fullName} · ${b.property.propertyCode} · ${humanize(b.status)}`,
      href: `/bookings/${b.id}`,
    })),
    ...projects.map((x) => ({ type: 'project' as const, id: x.id, title: x.projectName, subtitle: [x.projectCode, x.city].filter(Boolean).join(' · '), href: `/projects/${x.id}` })),
    ...brokers.map((b) => ({ type: 'broker' as const, id: b.id, title: b.user.fullName, subtitle: b.brokerCode, href: `/brokers/${b.id}` })),
  ];
  res.json({ results });
});
