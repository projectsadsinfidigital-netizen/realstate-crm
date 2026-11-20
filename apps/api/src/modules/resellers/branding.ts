/**
 * Reseller branding (white label).
 *
 *   portal  GET /branding, PUT /branding (admins of an ACTIVE reseller; RLS enforces it too)
 *   public  GET /api/v1/site/branding on any host:
 *             company host       → the partner who provides the company (if any)
 *             reseller domain    → that partner
 *             partners / platform → platform default (partner = null)
 *   Builders' pages show "Powered by <partner>" when showPoweredBy is on.
 */
import { Router, type Request, type Response } from 'express';
import type { PublicBrandingDto, ResellerBrandingInput } from '@rems/shared-types';
import type { Prisma } from '../../generated/prisma/client.js';
import { db } from '../../shared/db.js';
import { cached } from '../../shared/auth-cache.js';
import { resellerOf } from './reseller-auth.js';
import { writeResellerAudit } from './reseller-common.js';

type BrandingRow = Prisma.ResellerBrandingGetPayload<object>;

/** Public logo URL. Logos are uploaded with the storage phase; until then there is none. */
let logoUrlFor: (objectKey: string) => string | null = () => null;
export function setLogoUrlResolver(fn: (objectKey: string) => string | null) {
  logoUrlFor = fn;
}

export function brandingDto(b: BrandingRow | null, resellerName: string) {
  return {
    displayName: b?.displayName ?? null,
    name: b?.displayName ?? resellerName,
    logoUrl: b?.logoObjectKey ? logoUrlFor(b.logoObjectKey) : null,
    primaryColor: b?.primaryColor ?? null,
    accentColor: b?.accentColor ?? null,
    supportEmail: b?.supportEmail ?? null,
    supportPhone: b?.supportPhone ?? null,
    supportWhatsapp: b?.supportWhatsapp ?? null,
    websiteUrl: b?.websiteUrl ?? null,
    reraNumber: b?.reraNumber ?? null,
    footerText: b?.footerText ?? null,
    showPoweredBy: b?.showPoweredBy ?? true,
    updatedAt: b?.updatedAt.toISOString() ?? null,
  };
}

export async function getBranding(req: Request) {
  const r = resellerOf(req);
  const b = await db.reseller(r.resellerUserId, (tx) => tx.resellerBranding.findUnique({ where: { resellerId: r.resellerId } }));
  return brandingDto(b, r.resellerName);
}

export async function saveBranding(req: Request, input: ResellerBrandingInput) {
  const r = resellerOf(req);
  const data = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Prisma.ResellerBrandingUpdateInput;
  const b = await db.reseller(r.resellerUserId, async (tx) => {
    const row = await tx.resellerBranding.upsert({
      where: { resellerId: r.resellerId },
      create: { ...(data as Prisma.ResellerBrandingUncheckedCreateInput), resellerId: r.resellerId, updatedById: r.resellerUserId },
      update: { ...data, updatedById: r.resellerUserId },
    });
    await writeResellerAudit(tx, req, { resellerId: r.resellerId, action: 'RESELLER_BRANDING_UPDATED', entityType: 'ResellerBranding', entityId: r.resellerId, metadata: input as Prisma.InputJsonValue });
    return row;
  });
  return brandingDto(b, r.resellerName);
}

// ------------------------------------------------------------------ public
async function partnerBranding(resellerId: string): Promise<PublicBrandingDto['partner']> {
  const r = await db.system((tx) =>
    tx.reseller.findFirst({ where: { id: resellerId, status: { in: ['ACTIVE', 'SUSPENDED', 'PENDING'] } }, include: { branding: true } }),
  );
  if (!r) return null;
  const b = brandingDto(r.branding, r.name);
  return {
    name: b.name,
    logoUrl: b.logoUrl,
    primaryColor: b.primaryColor,
    accentColor: b.accentColor,
    supportEmail: b.supportEmail ?? r.email,
    supportPhone: b.supportPhone ?? r.phone,
    supportWhatsapp: b.supportWhatsapp,
    websiteUrl: b.websiteUrl,
    reraNumber: b.reraNumber,
    footerText: b.footerText,
    showPoweredBy: b.showPoweredBy,
  };
}

export const publicBrandingRouter = Router();

publicBrandingRouter.get('/', async (req: Request, res: Response) => {
  const t = req.tenant!;
  let body: PublicBrandingDto;
  if (t.kind === 'COMPANY') {
    const company = t.company;
    const partner = await cached(`branding:company:${company.id}`, async () => {
      const link = await db.system((tx) => tx.resellerAgency.findFirst({ where: { companyId: company.id, detachedAt: null }, select: { resellerId: true } }));
      return { partner: link ? await partnerBranding(link.resellerId) : null };
    });
    body = { kind: 'COMPANY', partner: partner.partner, company: { name: company.name, slug: company.slug } };
  } else if (t.kind === 'RESELLER' && t.resellerId) {
    const id = t.resellerId;
    const partner = await cached(`branding:reseller:${id}`, async () => ({ partner: await partnerBranding(id) }));
    body = { kind: 'RESELLER', partner: partner.partner, company: null };
  } else {
    body = { kind: t.kind === 'RESELLER' ? 'RESELLER' : 'PLATFORM', partner: null, company: null };
  }
  res.set('Cache-Control', 'public, max-age=60');
  res.json(body);
});
