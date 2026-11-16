import { SignJWT } from 'jose';
import request from 'supertest';
import { createApp } from '../app.js';
import { db } from '../shared/db.js';
import { DEMO_COMPANIES, DEMO_SUPER_ADMIN } from '../../../../prisma/seed.js';

export { DEMO_COMPANIES, DEMO_SUPER_ADMIN };

const secret = new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET);
const issuer = `${process.env.SUPABASE_URL}/auth/v1`;

export const app = createApp();
export const api = () => request(app);

export const ROOT = 'rems.test';
export const hostFor = (slug: string) => `${slug}.${ROOT}`;

interface TokenOptions {
  expiresIn?: string | number;
  secret?: Uint8Array;
  issuer?: string;
  audience?: string;
  role?: string;
  isAnonymous?: boolean;
}

/** Mints a Supabase-shaped access token (same claims Supabase Auth issues). */
export function tokenFor(authUserId: string, opts: TokenOptions = {}) {
  return new SignJWT({
    role: opts.role ?? 'authenticated',
    email: 'someone@example.com',
    session_id: crypto.randomUUID(),
    is_anonymous: opts.isAnonymous ?? false,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(authUserId)
    .setIssuer(opts.issuer ?? issuer)
    .setAudience(opts.audience ?? 'authenticated')
    .setIssuedAt()
    .setExpirationTime(opts.expiresIn ?? '1h')
    .sign(opts.secret ?? secret);
}

export function demoUser(slug: string, role: string) {
  const u = DEMO_COMPANIES.find((c) => c.slug === slug)?.users.find((x) => x.role === role);
  if (!u) throw new Error(`No demo user ${slug}/${role}`);
  return u;
}

export const tokenAs = (slug: string, role: string) => tokenFor(demoUser(slug, role).authUserId);

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Request builder for a host + token: `const a = await client('sunrise', 'COMPANY_ADMIN'); a.get('/projects')`. */
export async function client(slug: string | null, role: string | 'SUPER_ADMIN', token?: string) {
  const t = token ?? (role === 'SUPER_ADMIN' ? await superAdminToken() : await tokenAs(slug!, role));
  const host = slug ? hostFor(slug) : ROOT;
  const make = (m: Method) => (path: string) => api()[m](`/api/v1${path}`).set('Host', host).set('Authorization', `Bearer ${t}`);
  return { get: make('get'), post: make('post'), patch: make('patch'), put: make('put'), delete: make('delete') };
}

/** Client for an arbitrary host + auth user id (e.g. a freshly registered company). */
export async function clientFor(slug: string, authUserId: string) {
  return client(slug, 'X', await tokenFor(authUserId));
}
export const superAdminToken = () => tokenFor(DEMO_SUPER_ADMIN.authUserId);

/** Looks up seeded ids (system mode – test setup only). */
export async function seeded() {
  return db.system(async (tx) => {
    const companies = await tx.company.findMany({ where: { slug: { in: DEMO_COMPANIES.map((c) => c.slug) } } });
    const bySlug = Object.fromEntries(companies.map((c) => [c.slug, c]));
    const users = await tx.user.findMany({ where: { companyId: { in: companies.map((c) => c.id) } } });
    const projects = await tx.project.findMany({ where: { companyId: { in: companies.map((c) => c.id) } } });
    return {
      sunrise: bySlug.sunrise!,
      greenfield: bySlug.greenfield!,
      users,
      projects,
      userByEmail: (email: string) => users.find((u) => u.email === email)!,
    };
  });
}
