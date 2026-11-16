/**
 * Server-side management of Supabase Auth users (company registration, adding staff).
 * Uses the Supabase Auth admin REST API with the secret key – never exposed to browsers.
 * Tests replace the implementation with an in-memory fake via setAuthAdmin().
 */
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

export interface AuthAdmin {
  /** Creates an email/password user (email already confirmed). Returns the Supabase user id. */
  createUser(email: string, password: string): Promise<string>;
  findUserIdByEmail(email: string): Promise<string | null>;
  /** Compensation when a registration fails after the auth user was created. */
  deleteUser(id: string): Promise<void>;
}

class SupabaseAuthAdmin implements AuthAdmin {
  constructor(
    private readonly url: string,
    private readonly key: string,
  ) {}

  private headers() {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' };
  }

  async createUser(email: string, password: string) {
    const res = await fetch(`${this.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password, email_confirm: true }),
    });
    if (res.status === 422) {
      const body = (await res.json().catch(() => ({}))) as { msg?: string; message?: string };
      throw new AppError(422, 'AUTH_REJECTED', body.msg ?? body.message ?? 'The sign-in details were rejected.');
    }
    if (!res.ok) throw new AppError(502, 'AUTH_PROVIDER_ERROR', 'Could not create the login. Please try again.');
    return ((await res.json()) as { id: string }).id;
  }

  async findUserIdByEmail(email: string) {
    for (let page = 1; page <= 50; page++) {
      const res = await fetch(`${this.url}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: this.headers() });
      if (!res.ok) throw new AppError(502, 'AUTH_PROVIDER_ERROR', 'Could not look up the login.');
      const body = (await res.json()) as { users: { id: string; email?: string }[] };
      const hit = body.users.find((u) => u.email?.toLowerCase() === email);
      if (hit) return hit.id;
      if (body.users.length < 200) return null;
    }
    return null;
  }

  async deleteUser(id: string) {
    await fetch(`${this.url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: this.headers() });
  }
}

class UnconfiguredAuthAdmin implements AuthAdmin {
  private fail(): never {
    throw new AppError(503, 'AUTH_ADMIN_UNAVAILABLE', 'User creation is not configured (SUPABASE_SERVICE_ROLE_KEY missing).');
  }
  createUser(): Promise<string> {
    this.fail();
  }
  findUserIdByEmail(): Promise<string | null> {
    this.fail();
  }
  async deleteUser() {}
}

/** In-memory implementation for automated tests. */
export class FakeAuthAdmin implements AuthAdmin {
  readonly users = new Map<string, { id: string; password: string }>();
  async createUser(email: string, password: string) {
    if (this.users.has(email)) throw new AppError(422, 'AUTH_REJECTED', 'A user with this email address has already been registered');
    const id = randomUUID();
    this.users.set(email, { id, password });
    return id;
  }
  async findUserIdByEmail(email: string) {
    return this.users.get(email)?.id ?? null;
  }
  async deleteUser(id: string) {
    for (const [k, v] of this.users) if (v.id === id) this.users.delete(k);
  }
}

let instance: AuthAdmin =
  env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
    ? new SupabaseAuthAdmin(env.SUPABASE_URL.replace(/\/+$/, ''), env.SUPABASE_SERVICE_ROLE_KEY)
    : new UnconfiguredAuthAdmin();

export const authAdmin = (): AuthAdmin => instance;
export function setAuthAdmin(impl: AuthAdmin) {
  instance = impl;
}
