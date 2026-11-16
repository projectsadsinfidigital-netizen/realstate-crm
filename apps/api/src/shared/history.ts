import type { HistoryEntryDto } from '@rems/shared-types';
import type { Tx } from './db.js';

/** Change history of one record, read from the append-only audit log. */
export async function entityHistory(tx: Tx, companyId: string, entityType: string, entityId: string): Promise<HistoryEntryDto[]> {
  const rows = await tx.auditLog.findMany({
    where: { companyId, entityType, entityId },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    actorEmail: r.actorEmail,
    metadata: r.metadata,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Only the fields that actually change, for audit metadata. */
export function diff(before: Record<string, unknown>, patch: Record<string, unknown>) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, to] of Object.entries(patch)) {
    if (to === undefined) continue;
    const from = before[k];
    const norm = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v?.toString?.() ?? v);
    if (norm(from) !== norm(to)) out[k] = { from: norm(from) ?? null, to: norm(to) ?? null };
  }
  return out;
}
