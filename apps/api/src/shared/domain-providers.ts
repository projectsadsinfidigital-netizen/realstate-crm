/**
 * External services used by reseller custom domains, behind small interfaces so tests can
 * swap in fakes (like auth-admin.ts):
 *   - DNS TXT lookup (verification)
 *   - Vercel project domains (optional SSL attachment; needs VERCEL_TOKEN + VERCEL_PROJECT_ID)
 */
import { resolveTxt } from 'node:dns/promises';
import { env } from '../config/env.js';

export interface TxtResolver {
  /** TXT strings at `name` ([] when the record does not exist). */
  resolve(name: string): Promise<string[]>;
}

class NodeTxtResolver implements TxtResolver {
  async resolve(name: string) {
    try {
      const records = await resolveTxt(name);
      return records.map((chunks) => chunks.join(''));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENODATA' || code === 'ENOTFOUND' || code === 'ESERVFAIL' || code === 'ENOTIMP' || code === 'EREFUSED') return [];
      throw err;
    }
  }
}

export class FakeTxtResolver implements TxtResolver {
  readonly records = new Map<string, string[]>();
  async resolve(name: string) {
    return this.records.get(name) ?? [];
  }
}

let txt: TxtResolver = new NodeTxtResolver();
export const txtResolver = () => txt;
export function setTxtResolver(r: TxtResolver) {
  txt = r;
}

// ------------------------------------------------------------------ Vercel
export interface DomainAttachResult {
  attached: boolean;
  status: string;
}

export interface HostingDomains {
  readonly enabled: boolean;
  attach(hostname: string): Promise<DomainAttachResult>;
  detach(hostname: string): Promise<void>;
}

class VercelDomains implements HostingDomains {
  readonly enabled = true;
  constructor(
    private readonly token: string,
    private readonly projectId: string,
    private readonly teamId: string | undefined,
  ) {}

  private url(path: string) {
    const q = this.teamId ? `?teamId=${encodeURIComponent(this.teamId)}` : '';
    return `https://api.vercel.com${path}${q}`;
  }

  async attach(hostname: string): Promise<DomainAttachResult> {
    const res = await fetch(this.url(`/v10/projects/${encodeURIComponent(this.projectId)}/domains`), {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: hostname }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { verified?: boolean };
      return { attached: true, status: body.verified === false ? 'PENDING_SSL' : 'ATTACHED' };
    }
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
    // Already on this project: fine.
    if (res.status === 409 && body.error?.code === 'domain_already_in_use') return { attached: false, status: 'IN_USE_ELSEWHERE' };
    if (res.status === 409) return { attached: true, status: 'ATTACHED' };
    return { attached: false, status: `ERROR_${res.status}` };
  }

  async detach(hostname: string) {
    await fetch(this.url(`/v9/projects/${encodeURIComponent(this.projectId)}/domains/${encodeURIComponent(hostname)}`), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
}

class NoHosting implements HostingDomains {
  readonly enabled = false;
  async attach(): Promise<DomainAttachResult> {
    return { attached: false, status: 'NOT_CONFIGURED' };
  }
  async detach() {}
}

export class FakeHostingDomains implements HostingDomains {
  readonly enabled = true;
  readonly attached = new Set<string>();
  async attach(hostname: string): Promise<DomainAttachResult> {
    this.attached.add(hostname);
    return { attached: true, status: 'ATTACHED' };
  }
  async detach(hostname: string) {
    this.attached.delete(hostname);
  }
}

let hosting: HostingDomains =
  env.VERCEL_TOKEN && env.VERCEL_PROJECT_ID ? new VercelDomains(env.VERCEL_TOKEN, env.VERCEL_PROJECT_ID, env.VERCEL_TEAM_ID) : new NoHosting();
export const hostingDomains = () => hosting;
export function setHostingDomains(h: HostingDomains) {
  hosting = h;
}
