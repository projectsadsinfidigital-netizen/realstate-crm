/**
 * Private file storage adapter.
 *
 *  local     – files under STORAGE_LOCAL_DIR (development, ₹0). Downloads use short-lived
 *              HMAC-signed links served by this API (GET /api/v1/files/:token).
 *  supabase  – private Supabase Storage bucket; downloads use Supabase signed URLs.
 *
 * Object keys always start with the company id. No file is ever publicly listed or permanent-linked.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

export interface StorageAdapter {
  readonly driver: 'local' | 'supabase';
  readonly bucket: string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Short-lived URL to download the object (absolute for supabase, API-relative for local). */
  signedUrl(key: string, fileName: string, expiresInSeconds: number): Promise<string>;
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const fileSecret = env.FILE_URL_SECRET ?? randomBytes(32).toString('hex');

function b64url(s: string | Buffer) {
  return Buffer.from(s).toString('base64url');
}

export function signFileToken(key: string, fileName: string, expiresAt: number) {
  const payload = b64url(JSON.stringify({ k: key, n: fileName, e: expiresAt }));
  const sig = createHmac('sha256', fileSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyFileToken(token: string): { key: string; fileName: string } {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) throw new AppError(404, 'NOT_FOUND', 'Link not found.');
  const expected = createHmac('sha256', fileSecret).update(payload).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new AppError(404, 'NOT_FOUND', 'Link not found.');
  }
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { k: string; n: string; e: number };
  if (Date.now() > data.e) throw new AppError(410, 'LINK_EXPIRED', 'This download link has expired.');
  return { key: data.k, fileName: data.n };
}

class LocalStorage implements StorageAdapter {
  readonly driver = 'local' as const;
  readonly bucket = 'local';
  private readonly root = path.resolve(repoRoot, env.STORAGE_LOCAL_DIR);

  private resolve(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error('Invalid storage key');
    return full;
  }
  async put(key: string, body: Buffer) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body, { flag: 'wx' });
  }
  async read(key: string) {
    return readFile(this.resolve(key));
  }
  async signedUrl(key: string, fileName: string, expiresInSeconds: number) {
    return `/api/v1/files/${signFileToken(key, fileName, Date.now() + expiresInSeconds * 1000)}`;
  }
}

class SupabaseStorage implements StorageAdapter {
  readonly driver = 'supabase' as const;
  readonly bucket = env.STORAGE_BUCKET;
  private readonly base = env.SUPABASE_URL!.replace(/\/+$/, '');
  private readonly key = env.SUPABASE_SERVICE_ROLE_KEY!;
  private bucketReady: Promise<void> | null = null;

  private headers(extra: Record<string, string> = {}) {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, ...extra };
  }

  /** Creates the private bucket on first use if it does not exist. */
  private ensureBucket() {
    this.bucketReady ??= (async () => {
      const res = await fetch(`${this.base}/storage/v1/bucket`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id: this.bucket, name: this.bucket, public: false }),
      });
      if (!res.ok && res.status !== 409 && res.status !== 400) {
        this.bucketReady = null;
        throw new AppError(502, 'STORAGE_ERROR', 'Could not prepare document storage.');
      }
    })();
    return this.bucketReady;
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.ensureBucket();
    const res = await fetch(`${this.base}/storage/v1/object/${this.bucket}/${key}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': contentType, 'x-upsert': 'false' }),
      body: new Uint8Array(body),
    });
    if (!res.ok) throw new AppError(502, 'STORAGE_ERROR', 'Could not store the file.');
  }

  async signedUrl(key: string, fileName: string, expiresInSeconds: number) {
    const res = await fetch(`${this.base}/storage/v1/object/sign/${this.bucket}/${key}`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });
    if (!res.ok) throw new AppError(502, 'STORAGE_ERROR', 'Could not create a download link.');
    const { signedURL } = (await res.json()) as { signedURL: string };
    return `${this.base}/storage/v1${signedURL}&download=${encodeURIComponent(fileName)}`;
  }
}

export const localStorageAdapter = new LocalStorage();
export const storage: StorageAdapter = env.STORAGE_DRIVER === 'supabase' ? new SupabaseStorage() : localStorageAdapter;
