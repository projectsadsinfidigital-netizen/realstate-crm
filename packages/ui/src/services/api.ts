import type { ApiErrorBody } from '@rems/shared-types';
import { supabase } from '@rems/ui/lib/supabase';
import { currentWorkspace } from '@rems/ui/lib/tenant';

const BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (headers.has('X-Multipart')) headers.delete('X-Multipart'); // browser sets the multipart boundary
  else if (init.body) headers.set('Content-Type', 'application/json');

  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : undefined;
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const ws = currentWorkspace();
  if (ws.kind === 'COMPANY' && ws.devHeader && ws.slug) headers.set('X-Tenant-Slug', ws.slug);

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Is the API running?');
  }

  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return body as T;
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, data: unknown) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(data) }),
  patch: <T>(path: string, data: unknown) => apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(data) }),
  put: <T>(path: string, data: unknown) => apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(data) }),
  delete: <T>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
  /** multipart upload (no JSON content-type). */
  upload: <T>(path: string, form: FormData) => apiFetch<T>(path, { method: 'POST', body: form, headers: { 'X-Multipart': '1' } }),
  /** Downloads a file from an authenticated endpoint (e.g. CSV export) and saves it. */
  async download(path: string, fileName: string) {
    const headers = new Headers();
    const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : undefined;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const ws = currentWorkspace();
    if (ws.kind === 'COMPANY' && ws.devHeader && ws.slug) headers.set('X-Tenant-Slug', ws.slug);
    const res = await fetch(`${BASE}${path}`, { headers });
    if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Download failed.');
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
    a.click();
    URL.revokeObjectURL(url);
  },
};

export function qs(params: Record<string, string | number | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
}
