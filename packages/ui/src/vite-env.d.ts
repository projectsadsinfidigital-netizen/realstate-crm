/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_PLATFORM_ROOT_DOMAIN?: string;
  readonly VITE_API_BASE_URL?: string;
  /** Port of the tenant app in local development (default 5174). */
  readonly VITE_TENANT_PORT?: string;
  /** Super Admin panel URL, e.g. https://admin.yourdomain.com (dev default http://admin.localhost:5175). */
  readonly VITE_SUPER_ADMIN_URL?: string;
  /** Cloudflare Turnstile site key (public). When set, sign-in shows a CAPTCHA; enable CAPTCHA in Supabase Auth too. */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
