import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { CustomerStatementDto } from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader } from '@rems/ui/components/common';
import { Card } from '@rems/ui/components/ui/primitives';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';
import { StatementDownloads, StatementView } from './StatementView';
import { useCanRemind } from '@/features/finance/Reminders';

/** Staff view of one customer's account statement. */
export function CustomerStatementPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['customer-statement', id], queryFn: () => api.get<CustomerStatementDto>(`/customers/${id}/statement`) });
  const s = q.data;
  const canRemind = useCanRemind();
  return (
    <>
      <Link to={`/customers/${id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {s?.customer.fullName ?? 'Customer'}
      </Link>
      <PageHeader
        title="Account statement"
        description={s ? `${s.customer.fullName} · ${s.customer.customerCode} · ${s.customer.mobile} · as of ${formatDate(s.generatedAt)}` : undefined}
        actions={<StatementDownloads statement={s} csvPath={`/customers/${id}/statement?format=csv`} />}
      />
      {q.isLoading ? (
        <Card>
          <LoadingSkeleton rows={6} />
        </Card>
      ) : q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : (
        <StatementView s={s!} linkBookings canRemind={canRemind} />
      )}
    </>
  );
}
