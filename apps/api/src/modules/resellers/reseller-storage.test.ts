/**
 * Reseller module – Phase 5: storage (local driver). Content checks, size limits, tenant-prefixed
 * keys, signed-link tampering / expiry, cross-tenant access, invoice PDF, property media, and the
 * storage read rule used by the Supabase storage.objects policy.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { authAdmin } from '../../shared/auth-admin.js';
import { db } from '../../shared/db.js';
import { signBucketToken } from '../../shared/buckets.js';
import { api, client, clientFor, hostFor, ROOT, superAdminToken, tokenFor } from '../../test/helpers.js';
import { runResellerBilling } from './billing.service.js';

const tag = Date.now().toString(36);
const PARTNERS = `partners.${ROOT}`;

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 3)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300, 1)]);
const HTML = Buffer.from('<html><script>alert(document.cookie)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');

type Method = 'get' | 'post' | 'put' | 'delete';
async function portal(authUserId: string) {
  const t = await tokenFor(authUserId);
  const make = (m: Method) => (path: string) => api()[m](`/api/v1${path}`).set('Host', PARTNERS).set('Authorization', `Bearer ${t}`);
  return { get: make('get'), post: make('post'), put: make('put'), delete: make('delete') };
}
const authOf = async (email: string) => (await authAdmin().findUserIdByEmail(email))!;
/** Follows a signed link (local driver serves it from this API). */
const fetchLink = (url: string) => api().get(url).buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

type C = Awaited<ReturnType<typeof client>>;
let sa: C;
const A = { id: '', auth: '', staffAuth: '', slug: `st-a-${tag}`, companyId: '', ownerAuth: '' };
const B = { id: '', auth: '', slug: `st-b-${tag}`, companyId: '', ownerAuth: '' };

async function mkPartner(x: typeof A | typeof B, name: string) {
  const email = `storage.${name}.${tag}@example.com`;
  const res = await sa.post('/platform/resellers').send({ businessName: `Storage ${name} ${tag}`, contactName: 'St Admin', email, password: 'Password#123', planCode: 'PARTNER_20', startWithTrial: false });
  expect(res.status).toBe(201);
  x.id = res.body.id;
  x.auth = await authOf(email);
  const c = await (await portal(x.auth)).post('/companies').send({ companyName: `Storage Builder ${name}`, slug: x.slug, ownerName: 'St Owner', ownerEmail: `st.owner.${name}.${tag}@example.com`, ownerPassword: 'Password#123' });
  expect(c.status).toBe(201);
  x.companyId = c.body.id;
  x.ownerAuth = await authOf(`st.owner.${name}.${tag}@example.com`);
}

beforeAll(async () => {
  sa = await client(null, 'SUPER_ADMIN', await superAdminToken());
  await mkPartner(A, 'a');
  await mkPartner(B, 'b');
  const staff = await (await portal(A.auth)).post('/team').send({ fullName: 'St Staff', email: `st.staff.${tag}@example.com`, password: 'Password#123', role: 'SUB_RESELLER_ADMIN' });
  expect(staff.status).toBe(201);
  A.staffAuth = await authOf(`st.staff.${tag}@example.com`);
});

// ------------------------------------------------------------------------------------------------
describe('Logo (public bucket)', () => {
  it('accepts real images only, within 1 MB, from partner admins', async () => {
    const p = await portal(A.auth);
    for (const [buf, name] of [[SVG, 'logo.svg'], [HTML, 'logo.png'], [EXE, 'logo.png'], [PDF, 'logo.png']] as const) {
      const res = await p.post('/branding/logo').attach('file', buf, { filename: name, contentType: 'image/png' });
      expect(res.status, name).toBe(415);
      expect(res.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    }
    const big = await p.post('/branding/logo').attach('file', Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]), { filename: 'big.png', contentType: 'image/png' });
    expect(big.status).toBe(413);
    expect((await (await portal(A.staffAuth)).post('/branding/logo').attach('file', PNG, 'logo.png')).status).toBe(403);
    expect((await p.post('/branding/logo')).status).toBe(400);

    const ok = await p.post('/branding/logo').attach('file', PNG, { filename: '../../evil name.png', contentType: 'text/html' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.logoUrl).toMatch(new RegExp(`^/api/v1/public-files/reseller-logos/${A.id}/[0-9a-f-]{36}\\.png$`));

    const img = await fetchLink(ok.body.logoUrl);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(img.body as Buffer, PNG)).toBe(0);

    // Shown on the builder's pages.
    const branding = await api().get('/api/v1/site/branding').set('Host', hostFor(A.slug));
    expect(branding.body.partner.logoUrl).toBe(ok.body.logoUrl);

    // Replacing removes the old file.
    const again = await p.post('/branding/logo').attach('file', JPG, 'logo.jpg');
    expect(again.status).toBe(201);
    expect((await fetchLink(ok.body.logoUrl)).status).toBe(404);
    expect((await p.delete('/branding/logo')).status).toBe(204);
    expect((await fetchLink(again.body.logoUrl)).status).toBe(404);
  });

  it('the public route never serves private buckets or odd paths', async () => {
    for (const path of [`/api/v1/public-files/reseller-assets/${A.id}/kyc/x.pdf`, `/api/v1/public-files/reseller-logos/../../.env`, `/api/v1/public-files/reseller-logos/${A.id}/x.exe`, '/api/v1/public-files/nope/x.png']) {
      const res = await api().get(path);
      expect(res.status, path).toBeGreaterThanOrEqual(400);
      expect(res.status, path).toBeLessThan(500);
    }
  });
});

// ------------------------------------------------------------------------------------------------
describe('KYC documents (private bucket)', () => {
  let docId: string;

  it('a pending applicant uploads KYC; types are checked by content', async () => {
    const email = `kyc.applicant.${tag}@example.com`;
    const app = await api().post('/api/v1/partners/apply').set('Host', ROOT).send({
      businessName: `Kyc Applicant ${tag}`, contactName: 'Kyc Person', email, phone: '+91 98111 22233', password: 'Password#123', city: 'Thane', expectedCompanies: 5,
    });
    expect(app.status).toBe(201);
    const p = await portal(await authOf(email));
    const bad = await p.post('/documents').field('docType', 'PAN_CARD').field('title', 'PAN').attach('file', EXE, { filename: 'pan.pdf', contentType: 'application/pdf' });
    expect(bad.status).toBe(415);
    const ok = await p.post('/documents').field('docType', 'PAN_CARD').field('title', 'PAN card').attach('file', PDF, { filename: 'pan.pdf', contentType: 'application/octet-stream' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ docType: 'PAN_CARD', status: 'PENDING', mimeType: 'application/pdf' });
    const key = (await db.system((tx) => tx.resellerDocument.findUniqueOrThrow({ where: { id: ok.body.id } }))).objectKey;
    expect(key.startsWith(`${app.body.id}/kyc/`)).toBe(true);
  });

  it('upload, list, download through a 60-second signed link', async () => {
    const p = await portal(A.auth);
    const up = await p.post('/documents').field('docType', 'GST_CERTIFICATE').field('title', 'GST certificate').attach('file', PDF, 'gst.pdf');
    expect(up.status).toBe(201);
    docId = up.body.id;
    expect((await p.get('/documents')).body.data.map((d: { id: string }) => d.id)).toContain(docId);
    expect((await p.post('/documents').field('docType', 'NOPE').field('title', 'x').attach('file', PDF, 'x.pdf')).status).toBe(400);

    const link = await p.get(`/documents/${docId}/download`);
    expect(link.status).toBe(200);
    expect(link.body).toMatchObject({ expiresInSeconds: 60, fileName: 'gst.pdf', mimeType: 'application/pdf' });
    const file = await fetchLink(link.body.url);
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['cache-control']).toContain('no-store');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
  });

  it('signed links cannot be tampered with or reused after expiry', async () => {
    const link = (await (await portal(A.auth)).get(`/documents/${docId}/download`)).body.url as string;
    const token = link.split('/').pop()!;
    const [payload, sig] = token.split('.');
    const flipped = `${payload}.${sig!.slice(0, -2)}${sig!.slice(-2) === 'AA' ? 'BB' : 'AA'}`;
    expect((await api().get(`/api/v1/bucket-files/${flipped}`)).status).toBe(404);
    const other = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    const swapped = Buffer.from(JSON.stringify({ ...other, k: `${B.id}/kyc/x.pdf` })).toString('base64url');
    expect((await api().get(`/api/v1/bucket-files/${swapped}.${sig}`)).status).toBe(404);
    expect((await api().get(`/api/v1/bucket-files/${token}.extra`)).status).toBe(404);
    const expired = signBucketToken({ ...other, e: Date.now() - 1000 });
    expect((await api().get(`/api/v1/bucket-files/${expired}`)).status).toBe(410);
  });

  it('other resellers, staff and companies cannot reach it', async () => {
    expect((await (await portal(B.auth)).get(`/documents/${docId}/download`)).status).toBe(404);
    expect((await (await portal(A.staffAuth)).get(`/documents/${docId}/download`)).status).toBe(403);
    expect((await (await clientFor(A.slug, A.ownerAuth)).get(`/documents/${docId}`)).status).toBe(404);
  });

  it('the platform reviews it; suspended partners cannot change documents', async () => {
    const list = await sa.get(`/platform/resellers/${A.id}/documents`);
    expect(list.body.data.some((d: { id: string }) => d.id === docId)).toBe(true);
    expect((await sa.get(`/platform/resellers/documents/${docId}/download`)).body.url).toMatch(/^\/api\/v1\/bucket-files\//);
    const rev = await sa.post(`/platform/resellers/documents/${docId}/review`).send({ status: 'APPROVED', note: 'Matches GSTIN' });
    expect(rev.status).toBe(200);
    expect(rev.body).toMatchObject({ status: 'APPROVED', reviewNote: 'Matches GSTIN' });

    await sa.post(`/platform/resellers/${A.id}/suspend`).send({ reason: 'Storage test' });
    const p = await portal(A.auth);
    expect((await p.post('/documents').field('docType', 'OTHER').field('title', 'x').attach('file', PDF, 'x.pdf')).status).toBe(403);
    expect((await p.delete(`/documents/${docId}`)).status).toBe(403);
    expect((await p.get(`/documents/${docId}/download`)).status).toBe(200); // still readable
    await sa.post(`/platform/resellers/${A.id}/reactivate`).send({});
    expect((await p.delete(`/documents/${docId}`)).status).toBe(204);
    expect((await p.get('/documents')).body.data.some((d: { id: string }) => d.id === docId)).toBe(false);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Company documents (private bucket)', () => {
  it('the partner and the company share them; nobody else sees them', async () => {
    const p = await portal(A.auth);
    const up = await p.post(`/companies/${A.companyId}/documents`).field('docType', 'AGREEMENT').field('title', 'Partner agreement').attach('file', PDF, 'agreement.pdf');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect((await p.post(`/companies/${B.companyId}/documents`).field('docType', 'AGREEMENT').field('title', 'Not mine').attach('file', PDF, 'x.pdf')).status).toBe(404);

    const owner = await clientFor(A.slug, A.ownerAuth);
    const list = await owner.get('/agency-documents');
    expect(list.body.data.map((d: { id: string }) => d.id)).toContain(up.body.id);
    const link = await owner.get(`/agency-documents/${up.body.id}/download`);
    expect((await fetchLink(link.body.url)).status).toBe(200);
    const id = await owner.post('/agency-documents').field('docType', 'ID_PROOF').field('title', 'Owner PAN').attach('file', JPG, 'pan.jpg');
    expect(id.status).toBe(201);
    expect((await p.get(`/companies/${A.companyId}/documents`)).body.data.map((d: { id: string }) => d.id)).toContain(id.body.id);

    const other = await clientFor(B.slug, B.ownerAuth);
    expect((await other.get(`/agency-documents/${up.body.id}/download`)).status).toBe(404);
    expect((await other.get('/agency-documents')).body.data.some((d: { id: string }) => d.id === up.body.id)).toBe(false);
    expect((await (await portal(B.auth)).get(`/companies/${A.companyId}/documents/${up.body.id}/download`)).status).toBe(404);
    expect((await (await portal(A.staffAuth)).get(`/companies/${A.companyId}/documents`)).status).toBe(404); // not assigned
  });
});

// ------------------------------------------------------------------------------------------------
describe('Licence invoice PDF', () => {
  it('is generated once, stored privately and readable by the partner admin and the platform', async () => {
    await runResellerBilling(new Date(), A.id);
    const inv = await db.system((tx) => tx.resellerInvoice.findFirstOrThrow({ where: { resellerId: A.id } }));
    const p = await portal(A.auth);
    const first = await p.get(`/invoices/${inv.id}/pdf`);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.fileName).toBe(`${inv.invoiceNumber.replace(/\//g, '-')}.pdf`);
    const file = await fetchLink(first.body.url);
    expect(file.status).toBe(200);
    const text = (file.body as Buffer).toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain(inv.invoiceNumber.replace(/\//g, '/'));
    expect(text).toContain('TAX INVOICE');
    expect(text).toContain('Rs. 5,898.82');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);

    const stored = await db.system((tx) => tx.resellerInvoice.findUniqueOrThrow({ where: { id: inv.id } }));
    expect(stored.pdfObjectKey).toBe(`${A.id}/invoices/${inv.id}.pdf`);
    const second = await p.get(`/invoices/${inv.id}/pdf`);
    expect(second.status).toBe(200);
    expect((await sa.get(`/platform/reseller-billing/invoices/${inv.id}/pdf`)).status).toBe(200);
    expect((await (await portal(B.auth)).get(`/invoices/${inv.id}/pdf`)).status).toBe(404);
    expect((await (await portal(A.staffAuth)).get(`/invoices/${inv.id}/pdf`)).status).toBe(403);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Property media (public listing photos and brochures)', () => {
  it('photos must be images (≤ 5 MB), brochures PDFs; other companies cannot use them', async () => {
    const owner = await clientFor(A.slug, A.ownerAuth);
    const project = await owner.post('/projects').send({ projectName: 'Sky Park', projectCode: `SP-${tag}`, projectType: 'RESIDENTIAL' });
    expect(project.status).toBe(201);
    const pid = project.body.id;

    expect((await owner.post('/property-media').field('projectId', pid).field('kind', 'PHOTO').attach('file', PDF, 'a.jpg')).status).toBe(415);
    expect((await owner.post('/property-media').field('projectId', pid).field('kind', 'BROCHURE').attach('file', JPG, 'b.pdf')).status).toBe(415);
    expect((await owner.post('/property-media').field('projectId', pid).field('kind', 'PHOTO').attach('file', Buffer.concat([JPG, Buffer.alloc(5 * 1024 * 1024)]), 'big.jpg')).status).toBe(413);
    expect((await owner.post('/property-media').field('projectId', randomUUID()).field('kind', 'PHOTO').attach('file', JPG, 'x.jpg')).status).toBe(404);

    const photo = await owner.post('/property-media').field('projectId', pid).field('kind', 'PHOTO').field('title', 'Front view').attach('file', JPG, 'front.jpg');
    expect(photo.status, JSON.stringify(photo.body)).toBe(201);
    expect(photo.body.url).toMatch(new RegExp(`^/api/v1/public-files/property-media/${A.companyId}/${pid}/[0-9a-f-]{36}\\.jpg$`));
    const brochure = await owner.post('/property-media').field('projectId', pid).field('kind', 'BROCHURE').attach('file', PDF, 'brochure.pdf');
    expect(brochure.status).toBe(201);
    expect((await fetchLink(photo.body.url)).status).toBe(200);

    expect((await owner.get(`/property-media?projectId=${pid}`)).body.data).toHaveLength(2);
    const other = await clientFor(B.slug, B.ownerAuth);
    expect((await other.get(`/property-media?projectId=${pid}`)).body.data).toHaveLength(0);
    expect((await other.post('/property-media').field('projectId', pid).field('kind', 'PHOTO').attach('file', JPG, 'x.jpg')).status).toBe(404);
    expect((await other.delete(`/property-media/${photo.body.id}`)).status).toBe(404);

    expect((await owner.delete(`/property-media/${photo.body.id}`)).status).toBe(204);
    expect((await owner.get(`/property-media?projectId=${pid}`)).body.data).toHaveLength(1);
    await expect(db.tenant(A.companyId, (tx) => tx.propertyMedia.deleteMany({}))).rejects.toThrow(/permission denied/i);
  });
});

// ------------------------------------------------------------------------------------------------
describe('Storage read rule (Supabase storage.objects policy)', () => {
  const canRead = (uid: string | null, bucket: string, name: string) =>
    db.system(async (tx) => {
      await tx.$queryRaw`SELECT set_config('role', 'none', true)`;
      const [row] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT storage_policies.can_read_as(${uid}::uuid, ${bucket}, ${name}) AS ok`;
      return row!.ok;
    });

  it('allows owners only, by the first path segment', async () => {
    expect(await canRead(A.auth, 'reseller-assets', `${A.id}/kyc/x.pdf`)).toBe(true);
    expect(await canRead(A.auth, 'reseller-invoices', `${A.id}/invoices/x.pdf`)).toBe(true);
    expect(await canRead(B.auth, 'reseller-assets', `${A.id}/kyc/x.pdf`)).toBe(false);
    expect(await canRead(A.staffAuth, 'reseller-assets', `${A.id}/kyc/x.pdf`)).toBe(false);
    expect(await canRead(A.ownerAuth, 'agency-documents', `${A.companyId}/x.pdf`)).toBe(true);
    expect(await canRead(A.auth, 'agency-documents', `${A.companyId}/x.pdf`)).toBe(true); // its partner
    expect(await canRead(B.ownerAuth, 'agency-documents', `${A.companyId}/x.pdf`)).toBe(false);
    expect(await canRead(B.auth, 'agency-documents', `${A.companyId}/x.pdf`)).toBe(false);
    expect(await canRead(A.auth, 'agency-documents', '../etc/passwd')).toBe(false);
    expect(await canRead(null, 'agency-documents', `${A.companyId}/x.pdf`)).toBe(false);
    expect(await canRead(null, 'property-media', 'anything')).toBe(true);
  });

  it('is not callable by the application role', async () => {
    await expect(db.system((tx) => tx.$queryRaw`SELECT storage_policies.can_read_as(${A.auth}::uuid, 'reseller-assets', 'x')`)).rejects.toThrow(/permission denied/i);
  });
});
