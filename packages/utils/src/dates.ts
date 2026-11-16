export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });
}

/** Today as YYYY-MM-DD (local date as used in forms). */
export const todayIso = () => new Date().toISOString().slice(0, 10);
