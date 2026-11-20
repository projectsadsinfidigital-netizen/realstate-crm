/** PATCH /company and the Super Admin company edit: fields that are not sent keep their value. */
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../shared/db.js';
import { client, seeded } from '../../test/helpers.js';

type C = Awaited<ReturnType<typeof client>>;
let owner: C;
let admin: C;
let s: Awaited<ReturnType<typeof seeded>>;

const profile = () => db.system((tx) => tx.company.findUniqueOrThrow({ where: { id: s.sunrise.id } }));

beforeAll(async () => {
  owner = await client('sunrise', 'OWNER');
  admin = await client(null, 'SUPER_ADMIN');
  s = await seeded();
  const r = await owner.patch('/company').send({ legalName: 'Sunrise Developers Pvt Ltd', phone: '9800012345', address: '1 MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
});

describe('Company profile partial update', () => {
  it('changing one field keeps every other field', async () => {
    const r = await owner.patch('/company').send({ city: 'Mumbai' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await profile()).toMatchObject({ city: 'Mumbai', legalName: 'Sunrise Developers Pvt Ltd', phone: '9800012345', address: '1 MG Road', state: 'Maharashtra', pincode: '411001' });
  });

  it('an empty value still clears a field on purpose', async () => {
    expect((await owner.patch('/company').send({ address: '' })).status).toBe(200);
    expect(await profile()).toMatchObject({ address: null, phone: '9800012345' });
  });

  it('the Super Admin edit keeps unsent fields too', async () => {
    const r = await admin.patch(`/companies/${s.sunrise.id}`).send({ state: 'Karnataka' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await profile()).toMatchObject({ state: 'Karnataka', city: 'Mumbai', legalName: 'Sunrise Developers Pvt Ltd' });
  });
});