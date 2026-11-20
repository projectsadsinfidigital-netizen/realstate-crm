/**
 * Platform-wide settings (trial days, grace days, GST, invoice seller details).
 * Stored in `platform_settings` (one row per key); missing keys fall back to DEFAULTS.
 * Cached briefly because the auth middleware reads them on every request.
 */
import { platformSettingsSchema, type PlatformSettings } from '@rems/shared-types';
import type { Prisma } from '../generated/prisma/client.js';
import { db, type Tx } from './db.js';

/** Starting values agreed for the platform (Super Admin can change them). */
export const DEFAULT_SETTINGS: PlatformSettings = {
  trialDays: 14,
  graceDays: 7,
  gstEnabled: true,
  gstRatePercent: '18',
  gstInclusive: false,
  sellerName: '',
  sellerGstin: '',
  sellerAddress: '',
  supportEmail: '',
  supportPhone: '',
  supportWhatsapp: '',
};

const TTL_MS = 30_000;
let cache: { value: PlatformSettings; at: number } | null = null;

export async function readSettings(tx: Tx): Promise<PlatformSettings> {
  const rows = await tx.platformSetting.findMany();
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) merged[r.key] = r.value;
  const parsed = platformSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function getSettings(): Promise<PlatformSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const value = await db.system(readSettings);
  cache = { value, at: Date.now() };
  return value;
}

export async function saveSettings(tx: Tx, values: PlatformSettings, userId: string | null) {
  for (const [key, value] of Object.entries(values)) {
    await tx.platformSetting.upsert({
      where: { key },
      create: { key, value: value as Prisma.InputJsonValue, updatedById: userId },
      update: { value: value as Prisma.InputJsonValue, updatedById: userId },
    });
  }
  cache = null;
}

export function invalidateSettingsCache() {
  cache = null;
}
