import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CustomerDto, Paginated } from '@rems/shared-types';
import { Input } from '@rems/ui/components/ui/primitives';
import { Select } from '@rems/ui/components/ui/form';
import { useDebounced } from '@rems/ui/hooks/useDebounced';
import { api, qs } from '@rems/ui/services/api';

/** Search-as-you-type customer selector. */
export function CustomerPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const term = useDebounced(search);
  const q = useQuery({
    queryKey: ['customers', 'picker', term],
    queryFn: () => api.get<Paginated<CustomerDto>>(`/customers${qs({ pageSize: 20, search: term })}`),
  });
  return (
    <div className="flex gap-2">
      <Input className="w-40" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select customer…</option>
        {q.data?.data.map((c) => (
          <option key={c.id} value={c.id}>
            {c.fullName} · {c.customerCode} · {c.mobile}
          </option>
        ))}
      </Select>
    </div>
  );
}
