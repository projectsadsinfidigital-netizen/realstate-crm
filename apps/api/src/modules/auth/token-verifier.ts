/**
 * Verifies Supabase Auth access tokens.
 *
 * - Projects using asymmetric JWT signing keys (default for new Supabase projects):
 *   verified against the project's JWKS endpoint (keys are cached by `jose`).
 * - Projects on the legacy shared secret (and the automated tests): HS256 with SUPABASE_JWT_SECRET.
 *
 * Signature, expiry, issuer and audience are always checked. Anonymous sessions are rejected.
 */
import { createRemoteJWKSet, decodeProtectedHeader, errors, jwtVerify, type JWTPayload } from 'jose';
import { env } from '../../config/env.js';
import { unauthorized } from '../../shared/errors.js';
import type { AuthClaims } from '../../shared/context.js';

const supabaseUrl = env.SUPABASE_URL?.replace(/\/+$/, '');
const issuer = supabaseUrl ? `${supabaseUrl}/auth/v1` : undefined;
const jwks = supabaseUrl ? createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`)) : null;
const hsSecret = env.SUPABASE_JWT_SECRET ? new TextEncoder().encode(env.SUPABASE_JWT_SECRET) : null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SupabaseClaims extends JWTPayload {
  email?: string;
  role?: string;
  session_id?: string;
  is_anonymous?: boolean;
}

export async function verifyAccessToken(token: string): Promise<AuthClaims> {
  let alg: string | undefined;
  try {
    alg = decodeProtectedHeader(token).alg;
  } catch {
    throw unauthorized('Malformed access token.');
  }

  const common = { audience: env.SUPABASE_JWT_AUDIENCE, ...(issuer ? { issuer } : {}) };
  let payload: SupabaseClaims;
  try {
    if (alg === 'HS256') {
      if (!hsSecret) throw unauthorized('HS256 tokens are not accepted by this server.');
      ({ payload } = await jwtVerify<SupabaseClaims>(token, hsSecret, { ...common, algorithms: ['HS256'] }));
    } else {
      if (!jwks) throw unauthorized('Asymmetric tokens are not configured on this server.');
      ({ payload } = await jwtVerify<SupabaseClaims>(token, jwks, { ...common, algorithms: ['ES256', 'RS256'] }));
    }
  } catch (err) {
    if (err instanceof errors.JWTExpired) throw unauthorized('Session expired. Please sign in again.');
    if (err instanceof errors.JOSEError) throw unauthorized('Invalid access token.');
    throw err;
  }

  if (!payload.sub || !UUID.test(payload.sub)) throw unauthorized('Invalid access token subject.');
  if (payload.role !== 'authenticated' || payload.is_anonymous) throw unauthorized('A signed-in account is required.');

  return {
    authUserId: payload.sub.toLowerCase(),
    email: payload.email ?? null,
    sessionId: payload.session_id ?? null,
  };
}
