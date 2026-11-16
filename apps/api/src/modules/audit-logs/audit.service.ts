import type { Request } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';
import { db, type Tx } from '../../shared/db.js';

export interface AuditEntry {
  companyId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  isCrossTenant?: boolean;
  metadata?: Prisma.InputJsonValue;
}

/** Writes an audit record inside the caller's transaction so it commits (or rolls back) with the change. */
export async function writeAudit(tx: Tx, req: Request, entry: AuditEntry) {
  await tx.auditLog.create({
    data: {
      companyId: entry.companyId,
      actorUserId: req.actor?.userId ?? null,
      actorEmail: req.actor?.email ?? req.auth?.email ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      isCrossTenant: entry.isCrossTenant ?? false,
      metadata: entry.metadata ?? {},
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
      requestId: req.requestId,
    },
  });
}

/**
 * Runs a Super Admin operation that reads or changes company data across tenants.
 * The access itself is always audited (in the same transaction).
 */
export function withPlatformAccess<T>(
  req: Request,
  entry: Omit<AuditEntry, 'isCrossTenant'>,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.platform(async (tx) => {
    const result = await fn(tx);
    await writeAudit(tx, req, { ...entry, isCrossTenant: true });
    return result;
  });
}
