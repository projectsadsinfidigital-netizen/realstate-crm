/** Global search: permission-filtered, broker-scoped, tenant-isolated. */
import { beforeAll, describe, expect, it } from 'vitest';
import { client } from '../../test/helpers.js';
import { db } from '../../shared/db.js';

type C = Awaited<ReturnType<typeof client>>;
let owner: C;
let broker: C;
let assistant: C;
let other: C;

beforeAll(async () => {
  owner = await client('sunrise', 'OWNER');
  broker = await client('sunrise', 'BROKER');
  assistant = await client('sunrise', 'ASSISTANT');
  other = await client('greenfield', 'OWNER');
});

const types = (r: { body: { results: { type: string }[] } }) => [...new Set(r.body.results.map((x) => x.type))].sort();

describe('Global search', () => {
  it('finds customers by name and code, properties by code, with links', async () => {
    const byName = await owner.get('/search?q=Sunrise Customer');
    expect(byName.status).toBe(200);
    const hit = byName.body.results.find((r: { type: string }) => r.type === 'customer');
    expect(hit).toMatchObject({ title: 'Sunrise Customer' });
    expect(hit.href).toMatch(/^\/customers\/[0-9a-f-]{36}$/);

    const code = (await db.system((tx) => tx.property.findFirstOrThrow({ where: { company: { slug: 'sunrise' } }, select: { propertyCode: true } }))).propertyCode;
    const byCode = await owner.get(`/search?q=${encodeURIComponent(code)}`);
    expect(byCode.body.results.some((r: { type: string; title: string }) => r.type === 'property' && r.title === code)).toBe(true);
  });

  it('never returns another company’s records', async () => {
    const res = await other.get('/search?q=Sunrise');
    expect(res.status).toBe(200);
    expect(res.body.results.some((r: { title: string }) => r.title.includes('Sunrise'))).toBe(false);
  });

  it('respects permissions: brokers get no customers or brokers; assistants get no brokers', async () => {
    const b = await broker.get('/search?q=Sun');
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(types(b)).not.toContain('customer');
    expect(types(b)).not.toContain('broker');
    // Assistants have no brokers:read (their other permissions can be edited by the owner in other tests).
    const a = await assistant.get('/search?q=Sun');
    expect(a.status).toBe(200);
    expect(types(a)).not.toContain('broker');
  });

  it('brokers only find properties of projects assigned to them', async () => {
    const res = await broker.get('/search?q=SUN-');
    expect(res.status).toBe(200);
    const props = res.body.results.filter((r: { type: string }) => r.type === 'property').map((r: { id: string }) => r.id);
    expect(props.length).toBeGreaterThan(0);
    const projects = await db.system((tx) => tx.property.findMany({ where: { id: { in: props } }, select: { project: { select: { projectCode: true } } } }));
    expect(projects.every((p) => p.project.projectCode === 'SUN-P1')).toBe(true);
  });

  it('validates the term and treats % and _ literally', async () => {
    expect((await owner.get('/search?q=a')).status).toBe(400);
    const pct = await owner.get('/search?q=%25%25');
    expect(pct.status).toBe(200);
    expect(pct.body.results).toEqual([]);
  });
});
