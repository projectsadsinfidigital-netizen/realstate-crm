import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, FileText, Loader2, Upload } from 'lucide-react';
import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES, humanize, type DocumentCategory, type DocumentDto, type DocumentEntityType } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select } from '@rems/ui/components/ui/form';
import { EmptyState, ErrorState, LoadingSkeleton } from '@rems/ui/components/common';
import { ConfirmDialog, useToast } from '@rems/ui/components/common/feedback';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { formatBytes } from '@rems/utils/format';
import { formatDateTime } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

const CATEGORIES: Record<DocumentEntityType, DocumentCategory[]> = {
  project: ['PROJECT', 'AGREEMENT', 'OTHER'],
  layout: ['LAYOUT_PLAN', 'OTHER'],
  property: ['PROPERTY', 'AGREEMENT', 'OWNERSHIP', 'OTHER'],
  customer: ['CUSTOMER_KYC', 'CUSTOMER_OTHER', 'AGREEMENT', 'OWNERSHIP', 'OTHER'],
};

/** Private documents of one record. Downloads use 60-second signed links. */
export function DocumentsPanel({ entityType, entityId }: { entityType: DocumentEntityType; entityId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['documents', entityType, entityId];
  const [uploading, setUploading] = useState(false);
  const [archive, setArchive] = useState<DocumentDto | null>(null);
  const docs = useQuery({
    queryKey: key,
    queryFn: () => api.get<{ data: DocumentDto[] }>(`/documents?entityType=${entityType}&entityId=${entityId}`),
    enabled: can('documents:read'),
  });

  const download = useMutation({
    mutationFn: (id: string) => api.get<{ url: string }>(`/documents/${id}`),
    onSuccess: ({ url }) => window.open(url, '_blank', 'noopener'),
    onError: toast.error,
  });
  const archiveM = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: () => {
      toast.success('Document archived.');
      setArchive(null);
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: toast.error,
  });

  if (!can('documents:read')) return null;
  const categories = CATEGORIES[entityType].filter((c) => c !== 'CUSTOMER_KYC' || can('kyc:read'));

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Documents</CardTitle>
        {can('documents:manage') && (
          <Button size="sm" variant="outline" onClick={() => setUploading(true)}>
            <Upload /> Upload
          </Button>
        )}
      </CardHeader>
      {docs.isLoading ? (
        <LoadingSkeleton rows={2} />
      ) : docs.isError ? (
        <ErrorState error={docs.error} onRetry={() => docs.refetch()} />
      ) : docs.data!.data.length === 0 ? (
        <EmptyState title="No documents" description="PDF, JPEG, PNG or WEBP, up to 10 MB. Files are private." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Title</Th>
              <Th>Category</Th>
              <Th>Size</Th>
              <Th>Uploaded</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </thead>
          <tbody>
            {docs.data!.data.map((d) => (
              <tr key={d.id}>
                <Td>
                  <div className="flex items-center gap-2">
                    <FileText className="size-4 text-muted-foreground" />
                    <div>
                      <p className="font-medium">{d.title}</p>
                      <p className="text-xs text-muted-foreground">{d.originalName}</p>
                    </div>
                  </div>
                </Td>
                <Td>{humanize(d.category)}</Td>
                <Td>{formatBytes(d.sizeBytes)}</Td>
                <Td className="text-xs">
                  {formatDateTime(d.createdAt)}
                  {d.uploadedByName && <div className="text-muted-foreground">{d.uploadedByName}</div>}
                </Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => download.mutate(d.id)} aria-label="Download">
                    <Download />
                  </Button>
                  {can('documents:manage') && (
                    <Button size="sm" variant="ghost" onClick={() => setArchive(d)} aria-label="Archive">
                      <Archive />
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <UploadDialog
        open={uploading}
        onClose={() => setUploading(false)}
        entityType={entityType}
        entityId={entityId}
        categories={categories}
        onDone={() => void qc.invalidateQueries({ queryKey: key })}
      />
      <ConfirmDialog
        open={!!archive}
        title="Archive document?"
        message={`"${archive?.title}" will be hidden from this list. The file is kept for the record.`}
        confirmLabel="Archive"
        destructive
        pending={archiveM.isPending}
        onConfirm={() => archive && archiveM.mutate(archive.id)}
        onClose={() => setArchive(null)}
      />
    </Card>
  );
}

function UploadDialog(props: {
  open: boolean;
  onClose: () => void;
  entityType: DocumentEntityType;
  entityId: string;
  categories: DocumentCategory[];
  onDone: () => void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>(props.categories[0]!);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const m = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.set('entityType', props.entityType);
      form.set('entityId', props.entityId);
      form.set('category', category);
      form.set('title', title.trim());
      form.set('file', file!);
      return api.upload('/documents', form);
    },
    onSuccess: () => {
      toast.success('Document uploaded.');
      setTitle('');
      setFile(null);
      props.onDone();
      props.onClose();
    },
    onError: toast.error,
  });

  const pick = (f: File | undefined) => {
    setError(null);
    if (!f) return setFile(null);
    if (!(ALLOWED_UPLOAD_MIME as readonly string[]).includes(f.type)) return setError('Only PDF, JPEG, PNG or WEBP files.');
    if (f.size > MAX_UPLOAD_BYTES) return setError('Files can be at most 10 MB.');
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="Upload document"
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button disabled={!file || !title.trim() || m.isPending} onClick={() => m.mutate()}>
            {m.isPending && <Loader2 className="animate-spin" />} Upload
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormField label="File" required error={error ?? undefined} hint="PDF, JPEG, PNG or WEBP · max 10 MB">
          <Input ref={fileRef} type="file" accept={ALLOWED_UPLOAD_MIME.join(',')} onChange={(e) => pick(e.target.files?.[0])} />
        </FormField>
        <FormField label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} />
        </FormField>
        <FormField label="Category" required>
          <Select value={category} onChange={(e) => setCategory(e.target.value as DocumentCategory)}>
            {props.categories.map((c) => (
              <option key={c} value={c}>
                {humanize(c)}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
    </Dialog>
  );
}
