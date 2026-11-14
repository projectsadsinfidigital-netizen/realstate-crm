import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES, settingsSchema, type DocumentEntityType } from '@estatepro/shared';
import { z } from 'zod';
import { ApiError, audit, mutate, now, read, resetDatabase, uid } from '../db';
import { canSeeCustomer, ctx, requirePerm } from '../session';
import { inRange, lookups, matches, paginate, validate } from './common';
import { canSeeLead } from './leads';

// ---------------------------------------------------------------- settings
export function getSettings() {
  ctx();
  return read().settings;
}

export function updateSettings(input: unknown) {
  const c = ctx();
  requirePerm(c, 'settings:write');
  const v = validate(settingsSchema, input);
  return mutate((d) => {
    d.settings = { ...d.settings, ...v };
    audit(d, c.actor, 'SETTINGS_UPDATED', 'Settings', undefined, 'Company settings updated.');
    return d.settings;
  });
}

export function listUsers() {
  const c = ctx();
  requirePerm(c, 'settings:write');
  return read().users.map(({ password: _pw, ...u }) => u);
}

export function setUserActive(id: string, isActive: boolean) {
  const c = ctx();
  requirePerm(c, 'settings:write');
  return mutate((d) => {
    const u = d.users.find((x) => x.id === id);
    if (!u) throw new ApiError(404, 'User not found.');
    if (u.id === c.user.id) throw new ApiError(422, 'You cannot deactivate your own account.');
    u.isActive = isActive;
    if (u.brokerId) {
      const b = d.brokers.find((x) => x.id === u.brokerId);
      if (b) b.isActive = isActive;
    }
    audit(d, c.actor, isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'User', u.id, `${u.name} ${isActive ? 'activated' : 'deactivated'}.`);
    return u;
  });
}

export function resetDemoData() {
  const c = ctx();
  requirePerm(c, 'settings:write');
  resetDatabase();
}

// ---------------------------------------------------------------- audit logs (admin only)
const auditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  search: z.string().optional(),
  financialOnly: z.boolean().optional(),
  action: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export function listAuditLogs(query: unknown = {}) {
  const c = ctx();
  requirePerm(c, 'audit:read');
  const q = validate(auditQuery, query);
  const rows = read().auditLogs.filter(
    (a) => (!q.financialOnly || a.financial) && (!q.action || a.action === q.action) && inRange(a.at, q.from, q.to) && matches(q.search, a.summary, a.actorName, a.action),
  );
  return { ...paginate(rows, q.page, q.pageSize), actions: [...new Set(read().auditLogs.map((a) => a.action))].sort() };
}

// ---------------------------------------------------------------- notifications
export function listNotifications() {
  const c = ctx();
  return read()
    .notifications.filter((n) => n.audience === c.user.id || (c.isAdmin && n.audience === 'ADMINS'))
    .slice(0, 50);
}

export function markNotificationsRead(ids?: string[]) {
  const c = ctx();
  return mutate((d) => {
    for (const n of d.notifications)
      if ((n.audience === c.user.id || (c.isAdmin && n.audience === 'ADMINS')) && (!ids || ids.includes(n.id))) n.read = true;
  });
}

// ---------------------------------------------------------------- documents
const MAX_INLINE = 400 * 1024; // prototype: keep small files downloadable from browser storage

export async function uploadDocument(entityType: DocumentEntityType, entityId: string, file: File, category: string) {
  const c = ctx();
  requirePerm(c, 'documents:upload');
  if (!ALLOWED_UPLOAD_MIME.includes(file.type as (typeof ALLOWED_UPLOAD_MIME)[number]))
    throw new ApiError(415, 'Only PDF, JPG, PNG or WEBP files are allowed.');
  if (file.size > MAX_UPLOAD_BYTES) throw new ApiError(413, 'File is larger than 10 MB.');
  if (entityType === 'CUSTOMER') {
    const cu = read().customers.find((x) => x.id === entityId);
    if (!cu || !canSeeCustomer(c, cu)) throw new ApiError(403, 'You cannot upload documents for this customer.');
  } else if (!c.isAdmin) throw new ApiError(403, 'Only administrators can upload these documents.');
  const dataUrl = file.size <= MAX_INLINE ? await readAsDataUrl(file) : undefined;
  const safeName = file.name.replace(/[^\w.\- ]+/g, '_').slice(0, 120);
  return mutate((d) => {
    const doc = { id: uid(), entityType, entityId, fileName: safeName, mimeType: file.type, sizeBytes: file.size, category, uploadedAt: now(), uploadedBy: c.actor.name, dataUrl };
    d.documents.push(doc);
    audit(d, c.actor, 'DOCUMENT_UPLOADED', entityType, entityId, `Uploaded ${category}: ${safeName}.`);
    return doc;
  });
}

export function deleteDocument(id: string) {
  const c = ctx();
  if (!c.isAdmin) throw new ApiError(403, 'Only administrators can delete documents.');
  return mutate((d) => {
    const doc = d.documents.find((x) => x.id === id);
    if (!doc) throw new ApiError(404, 'Document not found.');
    d.documents = d.documents.filter((x) => x.id !== id);
    audit(d, c.actor, 'DOCUMENT_DELETED', doc.entityType, doc.entityId, `Deleted ${doc.fileName}.`);
  });
}

function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new ApiError(400, 'Could not read the file.'));
    r.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------- global search
export function globalSearch(term: string) {
  const c = ctx();
  const q = term.trim();
  if (q.length < 2) return [];
  const d = read();
  const L = lookups(d);
  const out: { type: string; label: string; sub: string; to: string }[] = [];
  if (c.isAdmin || c.broker) {
    d.projects.filter((p) => matches(q, p.name, p.code, p.location)).forEach((p) => out.push({ type: 'Project', label: p.name, sub: p.location, to: `/projects/${p.id}` }));
    d.plots
      .filter((p) => matches(q, p.plotNumber))
      .slice(0, 6)
      .forEach((p) => out.push({ type: 'Plot', label: `Plot ${p.plotNumber}`, sub: `${L.project.get(p.projectId)?.name} · ${p.status.toLowerCase()}`, to: `/plots/${p.id}` }));
  }
  if (c.isAdmin || c.broker)
    d.leads
      .filter((l) => canSeeLead(c, l) && matches(q, l.fullName, l.code, l.mobile))
      .slice(0, 6)
      .forEach((l) => out.push({ type: 'Lead', label: l.fullName, sub: `${l.code} · ${l.stage.toLowerCase().replace('_', ' ')}`, to: `/leads/${l.id}` }));
  d.customers
    .filter((cu) => canSeeCustomer(c, cu) && matches(q, cu.fullName, cu.code, cu.mobile))
    .slice(0, 6)
    .forEach((cu) => out.push({ type: 'Customer', label: cu.fullName, sub: cu.code, to: `/customers/${cu.id}` }));
  if (c.isAdmin) {
    d.brokers.filter((b) => matches(q, b.fullName, b.code, b.referralCode)).slice(0, 6).forEach((b) => out.push({ type: 'Broker', label: b.fullName, sub: `${b.code} · ${b.level}`, to: `/brokers/${b.id}` }));
    d.bookings.filter((b) => matches(q, b.code)).slice(0, 4).forEach((b) => out.push({ type: 'Booking', label: b.code, sub: L.customer.get(b.customerId)?.fullName ?? '', to: `/bookings/${b.id}` }));
    d.transactions.filter((t) => matches(q, t.code, t.paymentReference, t.receiptNo)).slice(0, 4).forEach((t) => out.push({ type: 'Transaction', label: t.code, sub: t.paymentReference, to: `/transactions/${t.id}` }));
  }
  return out.slice(0, 20);
}
