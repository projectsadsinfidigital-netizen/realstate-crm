/** Public business details for the website (Contact, Terms, Privacy) – set by the Super Admin. */
import { afterAll, describe, expect, it } from 'vitest';
import { invalidateSettingsCache } from '../../shared/platform-settings.js';
import { api, client, ROOT } from '../../test/helpers.js';

const info = () => api().get('/api/v1/site/info').set('Host', ROOT);
let original: Record<string, unknown> | null = null;

afterAll(async () => {
  if (!original) return;
  const sa = await client(null, 'SUPER_ADMIN');
  await sa.put('/platform/settings').send(original);
  invalidateSettingsCache();
});

describe('Public site info', () => {
  it('needs no login and returns the live trial and grace days', async () => {
    const r = await info();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ trialDays: expect.any(Number), graceDays: expect.any(Number) });
    expect(Object.keys(r.body).sort()).toEqual(['address', 'businessName', 'email', 'graceDays', 'gstin', 'phone', 'trialDays', 'whatsapp']);
  });

  it('shows the contact details the Super Admin saves', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    original = (await sa.get('/platform/settings')).body;
    const saved = await sa.put('/platform/settings').send({ ...original, sellerName: 'Platform Pvt Ltd', supportEmail: 'Hello@Example.com', supportPhone: '+91 98765 43210', supportWhatsapp: '919876543210' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    invalidateSettingsCache();
    expect((await info()).body).toMatchObject({ businessName: 'Platform Pvt Ltd', email: 'hello@example.com', phone: '+91 98765 43210', whatsapp: '919876543210' });
  });

  it('rejects an invalid support email; older settings without the new fields still save', async () => {
    const sa = await client(null, 'SUPER_ADMIN');
    const current = (await sa.get('/platform/settings')).body;
    expect((await sa.put('/platform/settings').send({ ...current, supportEmail: 'not-an-email' })).status).toBe(400);
    const { supportEmail: _e, supportPhone: _p, supportWhatsapp: _w, ...old } = current;
    expect((await sa.put('/platform/settings').send(old)).status).toBe(200);
    invalidateSettingsCache();
  });
});