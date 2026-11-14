import { useRef, useState } from 'react';
import { Download, FileText, Trash2, Upload } from 'lucide-react';
import { ALLOWED_UPLOAD_MIME, type DocumentEntityType } from '@estatepro/shared';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { useAction } from '@/hooks/useApi';
import { formatDate, formatFileSize } from '@/lib/format';
import type { DocumentFile } from '@/mock/types';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button, IconButton } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';

export function DocumentsCard({
  entityType,
  entityId,
  documents,
  canUpload,
  categories,
  title = 'Documents',
}: {
  entityType: DocumentEntityType;
  entityId: string;
  documents: DocumentFile[];
  canUpload: boolean;
  categories: string[];
  title?: string;
}) {
  const { session } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState(categories[0]!);
  const [del, setDel] = useState<DocumentFile | null>(null);
  const { run, busy } = useAction();
  const toast = useToast();
  const isAdmin = session?.user.role === 'SUPER_ADMIN';

  return (
    <Card>
      <CardHeader
        title={title}
        subtitle="PDF, JPG, PNG or WEBP · max 10 MB"
        actions={
          canUpload && (
            <>
              <select aria-label="Document category" className="input h-8 w-auto py-0 text-xs" value={category} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <Button size="sm" variant="secondary" loading={busy} icon={<Upload className="size-3.5" />} onClick={() => input.current?.click()}>
                Upload
              </Button>
              <input
                ref={input}
                type="file"
                hidden
                accept={ALLOWED_UPLOAD_MIME.join(',')}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) await run(() => api.system.uploadDocument(entityType, entityId, f, category), 'Document uploaded', f.name).catch(() => {});
                }}
              />
            </>
          )
        }
      />
      {documents.length === 0 ? (
        <EmptyState title="No documents" description={canUpload ? 'Upload KYC, agreements or approvals.' : undefined} />
      ) : (
        <ul className="divide-y divide-line">
          {documents.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-5 py-3">
              <FileText className="size-5 shrink-0 text-navy-600" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.fileName}</p>
                <p className="text-xs text-ink-3">
                  {d.category} · {formatFileSize(d.sizeBytes)} · {formatDate(d.uploadedAt)}
                </p>
              </div>
              <IconButton
                label={`Download ${d.fileName}`}
                onClick={() => {
                  if (!d.dataUrl) return toast.info('Stored on the server', 'In this prototype only files under 400 KB are kept in the browser.');
                  const a = document.createElement('a');
                  a.href = d.dataUrl;
                  a.download = d.fileName;
                  a.click();
                }}
              >
                <Download className="size-4" />
              </IconButton>
              {isAdmin && (
                <IconButton label={`Delete ${d.fileName}`} onClick={() => setDel(d)}>
                  <Trash2 className="size-4" />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        title="Delete document?"
        tone="danger"
        confirmLabel="Delete"
        message={`${del?.fileName} will be removed. This action is recorded in the audit log.`}
        onConfirm={() => run(() => api.system.deleteDocument(del!.id), 'Document deleted')}
      />
    </Card>
  );
}
