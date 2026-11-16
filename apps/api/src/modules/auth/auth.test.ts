import { describe, expect, it } from 'vitest';
import { api, demoUser, hostFor, ROOT, superAdminToken, tokenAs, tokenFor } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

const me = (host: string, token?: string) => {
  const r = api().get('/api/v1/auth/me').set('Host', host);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

describe('GET /auth/me – token verification', () => {
  const host = hostFor('sunrise');
  const admin = demoUser('sunrise', 'COMPANY_ADMIN');

  it('401 without a token', async () => {
    const res = await me(host);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('401 for a malformed token', async () => {
    expect((await me(host, 'not-a-jwt')).status).toBe(401);
  });

  it('401 for a token signed with the wrong secret', async () => {
    const token = await tokenFor(admin.authUserId, { secret: new TextEncoder().encode('x'.repeat(40)) });
    expect((await me(host, token)).status).toBe(401);
  });

  it('401 for an expired token', async () => {
    const token = await tokenFor(admin.authUserId, { expiresIn: Math.floor(Date.now() / 1000) - 60 });
    const res = await me(host, token);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/expired/i);
  });

  it('401 for a wrong issuer or audience', async () => {
    expect((await me(host, await tokenFor(admin.authUserId, { issuer: 'https://evil.example/auth/v1' }))).status).toBe(401);
    expect((await me(host, await tokenFor(admin.authUserId, { audience: 'anon' }))).status).toBe(401);
  });

  it('401 for anonymous or non-authenticated sessions', async () => {
    expect((await me(host, await tokenFor(admin.authUserId, { isAnonymous: true }))).status).toBe(401);
    expect((await me(host, await tokenFor(admin.authUserId, { role: 'anon' }))).status).toBe(401);
  });

  it('403 NOT_A_MEMBER for a valid user that is not in this company', async () => {
    const res = await me(host, await tokenFor('11111111-2222-4333-8444-555555555555'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_A_MEMBER');
  });
});

describe('GET /auth/me – membership & context', () => {
  it('returns the user, company, roles, permissions and subscription access', async () => {
    const res = await me(hostFor('sunrise'), await tokenAs('sunrise', 'COMPANY_ADMIN'));
    expect(res.status).toBe(200);
    expect(res.body.context).toBe('COMPANY');
    expect(res.body.company.slug).toBe('sunrise');
    expect(res.body.user.email).toBe(demoUser('sunrise', 'COMPANY_ADMIN').email);
    expect(res.body.roles.map((r: { key: string }) => r.key)).toEqual(['COMPANY_ADMIN']);
    expect(res.body).toMatchObject({ memberKind: 'ADMIN', isOwner: false });
    expect(res.body.permissions).toContain('users:manage');
    // Deciding what admins may do is the owner's job.
    expect(res.body.permissions).not.toContain('roles:manage');
    expect(res.body.permissions.some((p: string) => p.startsWith('platform:'))).toBe(false);
    expect(res.body.subscription).toMatchObject({ status: 'ACTIVE', planCode: 'COMMERCIAL', access: 'FULL' });
  });

  it("a Company A user's valid token is rejected on Company B's host", async () => {
    const res = await me(hostFor('greenfield'), await tokenAs('sunrise', 'COMPANY_ADMIN'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_A_MEMBER');
  });

  it('a company user is not a platform admin', async () => {
    const res = await me(ROOT, await tokenAs('sunrise', 'COMPANY_ADMIN'));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_A_MEMBER');
  });

  it('the Super Admin gets platform context with platform permissions only', async () => {
    const res = await me(ROOT, await superAdminToken());
    expect(res.status).toBe(200);
    expect(res.body.context).toBe('PLATFORM');
    expect(res.body.company).toBeNull();
    expect(res.body.permissions).toContain('platform:companies:read');
    expect(res.body.permissions.some((p: string) => !p.startsWith('platform:'))).toBe(false);
  });

  it('the Super Admin is not silently a member of tenant companies', async () => {
    const res = await me(hostFor('sunrise'), await superAdminToken());
    expect(res.status).toBe(403);
  });

  it('403 ACCOUNT_INACTIVE for a disabled user', async () => {
    const email = demoUser('sunrise', 'ASSISTANT').email;
    await db.system((tx) => tx.user.updateMany({ where: { email }, data: { status: 'DISABLED' } }));
    try {
      const res = await me(hostFor('sunrise'), await tokenAs('sunrise', 'ASSISTANT'));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ACCOUNT_INACTIVE');
    } finally {
      await db.system((tx) => tx.user.updateMany({ where: { email }, data: { status: 'ACTIVE' } }));
    }
  });
});
