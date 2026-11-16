import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Loader2, UserPlus } from 'lucide-react';
import {
  createBookingSchema,
  type BookingDto,
  type BrokerDto,
  type LayoutDto,
  type LayoutGridDto,
  type Paginated,
  type ProjectDto,
  type PropertyDto,
} from '@rems/shared-types';
import { PageHeader, StatusBadge } from '@rems/ui/components/common';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input } from '@rems/ui/components/ui/primitives';
import { FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { CustomerFormDialog } from '@/features/customers/CustomerForm';
import { CustomerPicker } from '@/features/customers/CustomerPicker';
import { PlotGrid } from '@/features/layouts/PlotGrid';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatINR } from '@rems/utils/format';
import { api, qs } from '@rems/ui/services/api';

const today = () => new Date().toISOString().slice(0, 10);

/** Booking wizard: choose the property (on the plot grid or from a list), the buyer, the broker and the price. */
export function NewBookingPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [projectId, setProjectId] = useState('');
  const [layoutId, setLayoutId] = useState('');
  const [propertyId, setPropertyId] = useState(params.get('propertyId') ?? '');
  const [customerId, setCustomerId] = useState('');
  const [newCustomer, setNewCustomer] = useState(false);
  const [brokerId, setBrokerId] = useState('');
  const [form, setForm] = useState({ bookingDate: today(), agreedPrice: '', bookingAmount: '', referenceNumber: '', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const property = useQuery({
    queryKey: ['property', propertyId],
    queryFn: () => api.get<PropertyDto>(`/properties/${propertyId}`),
    enabled: Boolean(propertyId),
  });
  // Pre-selected property → jump to its project and layout.
  useEffect(() => {
    const p = property.data;
    if (!p) return;
    setProjectId((cur) => cur || p.projectId);
    setLayoutId((cur) => cur || (p.layoutId ?? ''));
    setForm((f) => (f.agreedPrice ? f : { ...f, agreedPrice: p.totalPrice }));
  }, [property.data]);

  const projects = useQuery({ queryKey: ['projects', 'options'], queryFn: () => api.get<Paginated<ProjectDto>>('/projects?pageSize=100') });
  const layouts = useQuery({
    queryKey: ['layouts', projectId],
    queryFn: () => api.get<Paginated<LayoutDto>>(`/layouts?projectId=${projectId}&pageSize=100`),
    enabled: Boolean(projectId),
  });
  const grid = useQuery({
    queryKey: ['layout-grid', layoutId],
    queryFn: () => api.get<LayoutGridDto>(`/layouts/${layoutId}/grid`),
    enabled: Boolean(layoutId),
  });
  const available = useQuery({
    queryKey: ['properties', 'available', projectId],
    queryFn: () => api.get<Paginated<PropertyDto>>(`/properties${qs({ projectId, status: 'AVAILABLE', pageSize: 100 })}`),
    enabled: Boolean(projectId) && !layoutId,
  });
  const brokers = useQuery({
    queryKey: ['brokers', 'options'],
    queryFn: () => api.get<Paginated<BrokerDto>>('/brokers?pageSize=100&status=ACTIVE'),
    enabled: can('brokers:read'),
  });

  const create = useCrudMutation((body: unknown) => api.post<BookingDto>('/bookings', body), {
    success: 'Booking created. The property is now reserved.',
    invalidate: [['bookings'], ['dashboard'], ['layout-grid'], ['properties']],
    onSuccess: (b) => navigate(`/bookings/${b.id}`),
  });

  const pickProperty = (id: string, price: string) => {
    setPropertyId(id);
    setForm((f) => ({ ...f, agreedPrice: price }));
  };

  const submit = () => {
    const parsed = createBookingSchema.safeParse({
      propertyId,
      customerId,
      brokerId: brokerId || null,
      bookingDate: form.bookingDate,
      agreedPrice: form.agreedPrice,
      bookingAmount: form.bookingAmount || '0',
      referenceNumber: form.referenceNumber,
      notes: form.notes,
    });
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const issue of parsed.error.issues) e[String(issue.path[0])] ??= issue.message;
      if (!propertyId) e.propertyId = 'Choose a property.';
      if (!customerId) e.customerId = 'Choose the buyer.';
      setErrors(e);
      return;
    }
    if (Number(parsed.data.bookingAmount) > Number(parsed.data.agreedPrice)) {
      setErrors({ bookingAmount: 'Cannot exceed the agreed price.' });
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  };

  const p = property.data;
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <>
      <Link to="/bookings" className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Bookings
      </Link>
      <PageHeader title="New booking" description="The property is reserved as soon as the booking is saved. It is confirmed once the booking amount is received and verified." />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>1 · Property</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Project">
                <Select value={projectId} onChange={(e) => (setProjectId(e.target.value), setLayoutId(''), setPropertyId(''))}>
                  <option value="">Select project…</option>
                  {projects.data?.data.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.projectName}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Layout" hint="Choose a layout to pick the plot on the site plan.">
                <Select value={layoutId} onChange={(e) => setLayoutId(e.target.value)} disabled={!projectId}>
                  <option value="">No layout – pick from a list</option>
                  {layouts.data?.data.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.layoutName}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            {layoutId && grid.data ? (
              <PlotGrid grid={grid.data} selectedId={propertyId} selectable={(x) => x.status === 'AVAILABLE'} onSelect={(x) => pickProperty(x.id, x.totalPrice)} />
            ) : projectId && !layoutId ? (
              <FormField label="Available property" error={errors.propertyId}>
                <Select
                  value={propertyId}
                  onChange={(e) => {
                    const x = available.data?.data.find((a) => a.id === e.target.value);
                    if (x) pickProperty(x.id, x.totalPrice);
                    else setPropertyId('');
                  }}
                >
                  <option value="">Select…</option>
                  {available.data?.data.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.propertyCode} · {a.layoutName ?? 'no layout'} · {formatINR(a.totalPrice, { decimals: false })}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : !projectId ? (
              <p className="text-sm text-muted-foreground">Select a project to see its available properties.</p>
            ) : null}
            {errors.propertyId && layoutId && <p className="text-xs text-destructive">{errors.propertyId}</p>}
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Selected property</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              {p ? (
                <>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{p.propertyCode}</span>
                    <StatusBadge status={p.status} />
                  </div>
                  <p className="text-muted-foreground">
                    {p.projectName}
                    {p.layoutName ? ` · ${p.layoutName}` : ''}
                  </p>
                  <p>
                    {Number(p.area).toLocaleString('en-IN')} {p.areaUnit.toLowerCase()} · list price <b>{formatINR(p.totalPrice, { decimals: false })}</b>
                  </p>
                  {p.status !== 'AVAILABLE' && <p className="text-xs text-destructive">This property is not available for booking.</p>}
                </>
              ) : (
                <p className="text-muted-foreground">Nothing selected yet.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>2 · Buyer, broker & price</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4">
              <FormField label="Customer" required error={errors.customerId}>
                <CustomerPicker value={customerId} onChange={setCustomerId} />
              </FormField>
              {can('customers:create') && (
                <button type="button" className="-mt-2 flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => setNewCustomer(true)}>
                  <UserPlus className="size-3.5" /> Register a new customer
                </button>
              )}
              {can('brokers:read') && (
                <FormField label="Broker" hint="Leave empty for a direct sale (no commission).">
                  <Select value={brokerId} onChange={(e) => setBrokerId(e.target.value)}>
                    <option value="">Direct sale</option>
                    {brokers.data?.data.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.fullName} · {b.brokerCode} · {b.level.code}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
              <FormField label="Booking date" required error={errors.bookingDate}>
                <Input type="date" value={form.bookingDate} onChange={set('bookingDate')} />
              </FormField>
              <FormField label="Agreed price (₹)" required error={errors.agreedPrice} hint="Defaults to the list price; change it if a different price was agreed.">
                <Input inputMode="decimal" value={form.agreedPrice} onChange={set('agreedPrice')} />
              </FormField>
              <FormField label="Booking amount (₹)" error={errors.bookingAmount} hint="Amount that must be received before the booking can be confirmed.">
                <Input inputMode="decimal" value={form.bookingAmount} onChange={set('bookingAmount')} placeholder="0" />
              </FormField>
              <FormField label="Reference no." error={errors.referenceNumber}>
                <Input value={form.referenceNumber} onChange={set('referenceNumber')} />
              </FormField>
              <FormField label="Notes" error={errors.notes}>
                <Textarea value={form.notes} onChange={set('notes')} />
              </FormField>
              <Button onClick={submit} disabled={create.isPending || !propertyId || (p ? p.status !== 'AVAILABLE' : false)}>
                {create.isPending && <Loader2 className="animate-spin" />} Create booking
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
      <CustomerFormDialog open={newCustomer} onClose={() => setNewCustomer(false)} onSaved={(c) => (setCustomerId(c.id), setNewCustomer(false))} />
    </>
  );
}
