/**
 * Which workspace is this browser tab for?
 *
 * Each app declares what it is at startup (`configureApp`):
 *   - marketing / super-admin → always the PLATFORM workspace (yourdomain.com, admin.yourdomain.com)
 *   - tenant                  → a COMPANY workspace:
 *       <slug>.<root>          → that company (production and local: sunrise.localhost:5174)
 *       bare <root> (dev only) → a company chosen on the login screen, sent as X-Tenant-Slug
 *       any other host         → a company custom domain (resolved by the API)
 *
 * This is only a UI hint. The API resolves the company from the host itself and never
 * trusts a company id from the browser.
 */
import { initTheme } from './theme';

const root = (import.meta.env.VITE_PLATFORM_ROOT_DOMAIN || 'localhost').toLowerCase();
const DEV_KEY = 'rems.devTenantSlug';

export type AppKind = 'marketing' | 'super-admin' | 'tenant' | 'reseller';
let appKind: AppKind = 'tenant';

/** Called once in each app's main.tsx. */
export function configureApp(kind: AppKind) {
  appKind = kind;
  // Light / dark / system, remembered per browser (default light).
  initTheme();
}
export const rootDomain = root;
export const currentAppKind = () => appKind;

export type Workspace = { kind: 'PLATFORM' } | { kind: 'COMPANY'; slug: string | null; devHeader: boolean };

function readDevSlug(): string | null {
  if (!import.meta.env.DEV) return null;
  try {
    return localStorage.getItem(DEV_KEY);
  } catch {
    return null;
  }
}

export function isPlatformHost(host = window.location.hostname.toLowerCase()) {
  return host === root || host === `www.${root}` || (root === 'localhost' && host === '127.0.0.1');
}

export function currentWorkspace(): Workspace {
  if (appKind !== 'tenant') return { kind: 'PLATFORM' };
  const host = window.location.hostname.toLowerCase();
  if (isPlatformHost(host)) return { kind: 'COMPANY', slug: readDevSlug(), devHeader: true };
  if (host.endsWith(`.${root}`)) {
    const label = host.slice(0, -(root.length + 1));
    if (!label.includes('.')) return { kind: 'COMPANY', slug: label, devHeader: false };
  }
  return { kind: 'COMPANY', slug: null, devHeader: false };
}

/** Development helper: choose a company on the bare localhost host (no subdomain). */
export function setDevTenantSlug(slug: string | null) {
  try {
    if (slug) localStorage.setItem(DEV_KEY, slug.trim().toLowerCase());
    else localStorage.removeItem(DEV_KEY);
  } catch {
    /* storage unavailable */
  }
}

export const canPickDevTenant = () => import.meta.env.DEV && appKind === 'tenant' && isPlatformHost();

/** URL of the public website, e.g. https://yourdomain.com/pricing (dev: http://localhost:5173/pricing). */
export function marketingUrl(path = '/') {
  return root === 'localhost' ? `http://localhost:5173${path}` : `https://${root}${path}`;
}

/** URL of the partner portal, e.g. https://partners.yourdomain.com (dev: http://partners.localhost:5176). */
export function partnerPortalUrl(path = '/') {
  return root === 'localhost' ? `http://partners.localhost:5176${path}` : `https://partners.${root}${path}`;
}

/** URL of a company's workspace, e.g. https://abc.yourdomain.com (dev: http://abc.localhost:5174). */
export function tenantUrl(slug: string, path = '/') {
  const port = import.meta.env.VITE_TENANT_PORT ?? (root === 'localhost' ? '5174' : '');
  const proto = root === 'localhost' ? 'http' : 'https';
  return `${proto}://${slug}.${root}${port ? `:${port}` : ''}${path}`;
}
