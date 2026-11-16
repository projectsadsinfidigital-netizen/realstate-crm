import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Pencil, Plus } from 'lucide-react';
import { z } from 'zod';
import {
  COMMISSION_BASES,
  COMMISSION_BASIS_LABELS,
  UPLINE_MODES,
  commissionRuleSchema,
  promotionRuleSchema,
  type CommissionConfigDto,
  type CommissionLevelDto,
  type CommissionSettings,
  type PromotionRuleDto,
} from '@rems/shared-types';
import { ErrorState, LoadingSkeleton, PageHeader } from '@rems/ui/components/common';
import { FieldsDialog } from '@rems/ui/components/common/FieldsDialog';
import { Button } from '@rems/ui/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Table, Td, Th } from '@rems/ui/components/ui/primitives';
import { FormField, Select } from '@rems/ui/components/ui/form';
import { useAuth } from '@rems/ui/auth/AuthProvider';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { formatINR } from '@rems/utils/format';
import { formatDate } from '@rems/ui/lib/utils';
import { api } from '@rems/ui/services/api';

const today = () => new Date().toISOString().slice(0, 10);
const orNull = (v: string | undefined) => (v === undefined || v.trim() === '' ? null : v.trim());
const intOrNull = (v: string | undefined) => (v === undefined || v.trim() === '' ? null : Number(v));
const renameSchema = z.object({ name: z.string().trim().min(1).max(40) });

export function CommissionConfigPage() {
  const { can, me } = useAuth();
  const editable = can('commissions:configure') && me?.subscription?.access !== 'READ_ONLY';
  const [ruleFor, setRuleFor] = useState<CommissionLevelDto | null>(null);
  const [renaming, setRenaming] = useState<CommissionLevelDto | null>(null);
  const [promoFor, setPromoFor] = useState<CommissionLevelDto | null>(null);
  const q = useQuery({ queryKey: ['commission-config'], queryFn: () => api.get<CommissionConfigDto>('/commissions/config') });
  const promoRules = useQuery({ queryKey: ['promotion-rules'], queryFn: () => api.get<{ data: PromotionRuleDto[] }>('/promotions/rules') });

  const addRule = useCrudMutation((body: unknown) => api.post('/commissions/rules', body), {
    success: 'Rule saved. It applies to payments from its effective date; past commission is unchanged.',
    invalidate: [['commission-config']],
    onSuccess: () => setRuleFor(null),
  });
  const rename = useCrudMutation((v: { id: string; name: string }) => api.patch(`/commissions/levels/${v.id}`, { name: v.name }), {
    success: 'Level renamed.',
    invalidate: [['commission-config']],
    onSuccess: () => setRenaming(null),
  });
  const savePromo = useCrudMutation((body: unknown) => api.post('/promotions/rules', body), {
    success: 'Promotion criteria saved.',
    invalidate: [['promotion-rules']],
    onSuccess: () => setPromoFor(null),
  });

  if (q.isLoading) return <LoadingSkeleton rows={8} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const cfg = q.data!;
  const promoOf = (levelId: string) => promoRules.data?.data.find((r) => r.targetLevel.id === levelId);

  return (
    <>
      <PageHeader title="Commission setup" description="Levels, rates (versioned by effective date), upline rules and promotion criteria. A level without a rate earns no commission." />
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Levels & current rates</CardTitle>
            <CardDescription>Rates are a percentage of the basis. Changing a rate creates a new version from its effective date.</CardDescription>
          </CardHeader>
          <Table>
            <thead>
              <tr>
                <Th>Level</Th>
                <Th className="text-right">Direct</Th>
                <Th className="text-right">Upline</Th>
                <Th>Basis</Th>
                <Th className="text-right">Cap / booking</Th>
                <Th>Since</Th>
                <Th className="text-right">Brokers</Th>
                {editable && <Th />}
              </tr>
            </thead>
            <tbody>
              {cfg.levels.map((l) => (
                <tr key={l.id}>
                  <Td>
                    <span className="font-semibold">{l.code}</span>
                    {l.name !== l.code && <span className="ml-2 text-muted-foreground">{l.name}</span>}
                  </Td>
                  <Td className="text-right">{l.currentRule?.directRate ? `${Number(l.currentRule.directRate)}%` : <Badge tone="amber">Not set</Badge>}</Td>
                  <Td className="text-right">{l.currentRule?.uplineRate ? `${Number(l.currentRule.uplineRate)}%` : '—'}</Td>
                  <Td className="text-sm">{l.currentRule ? COMMISSION_BASIS_LABELS[l.currentRule.basis] : '—'}</Td>
                  <Td className="text-right">{l.currentRule?.capAmount ? formatINR(l.currentRule.capAmount, { decimals: false }) : '—'}</Td>
                  <Td>{l.currentRule ? formatDate(l.currentRule.effectiveFrom) : '—'}</Td>
                  <Td className="text-right">{l.brokerCount}</Td>
                  {editable && (
                    <Td className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setRenaming(l)} aria-label={`Rename ${l.code}`}>
                          <Pencil />
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setRuleFor(l)}>
                          <Plus /> New rate
                        </Button>
                      </div>
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>

        <SettingsCard settings={cfg.settings} editable={editable} />

        <Card>
          <CardHeader>
            <CardTitle>Promotion criteria</CardTitle>
            <CardDescription>
              When a broker meets every criterion set for the next level, a recommendation is created for approval (or applied automatically if you turn approval off). Levels without
              criteria are never evaluated.
            </CardDescription>
          </CardHeader>
          <Table>
            <thead>
              <tr>
                <Th>Promote to</Th>
                <Th className="text-right">Personal booking value</Th>
                <Th className="text-right">Personal collected</Th>
                <Th className="text-right">Team bookings</Th>
                <Th className="text-right">Team collected</Th>
                <Th className="text-right">Active team</Th>
                <Th>Approval</Th>
                {editable && <Th />}
              </tr>
            </thead>
            <tbody>
              {cfg.levels
                .filter((l) => l.rank > 1)
                .map((l) => {
                  const r = promoOf(l.id);
                  const m = (v: string | null | undefined) => (v ? formatINR(v, { decimals: false }) : '—');
                  return (
                    <tr key={l.id}>
                      <Td className="font-semibold">
                        {l.code} {r && !r.isActive && <Badge>Off</Badge>}
                      </Td>
                      <Td className="text-right">{m(r?.minPersonalBookingValue)}</Td>
                      <Td className="text-right">{m(r?.minPersonalCollected)}</Td>
                      <Td className="text-right">{r?.minTeamBookings ?? '—'}</Td>
                      <Td className="text-right">{m(r?.minTeamCollected)}</Td>
                      <Td className="text-right">{r?.minActiveTeamMembers ?? '—'}</Td>
                      <Td>{r ? (r.requiresApproval ? 'Admin approves' : 'Automatic') : <Badge tone="amber">Not set</Badge>}</Td>
                      {editable && (
                        <Td className="text-right">
                          <Button size="sm" variant="outline" onClick={() => setPromoFor(l)}>
                            {r ? 'Edit' : 'Set criteria'}
                          </Button>
                        </Td>
                      )}
                    </tr>
                  );
                })}
            </tbody>
          </Table>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Rate history</CardTitle>
          </CardHeader>
          <Table>
            <thead>
              <tr>
                <Th>Level</Th>
                <Th className="text-right">Direct</Th>
                <Th className="text-right">Upline</Th>
                <Th>Basis</Th>
                <Th>From</Th>
                <Th>To</Th>
              </tr>
            </thead>
            <tbody>
              {cfg.rules.map((r) => (
                <tr key={r.id}>
                  <Td className="font-medium">{r.levelCode}</Td>
                  <Td className="text-right">{r.directRate ? `${Number(r.directRate)}%` : '—'}</Td>
                  <Td className="text-right">{r.uplineRate ? `${Number(r.uplineRate)}%` : '—'}</Td>
                  <Td className="text-sm">{r.basis.replace(/_/g, ' ').toLowerCase()}</Td>
                  <Td>{formatDate(r.effectiveFrom)}</Td>
                  <Td>{r.effectiveTo ? formatDate(r.effectiveTo) : <Badge tone="green">Current</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>

      {ruleFor && (
        <FieldsDialog
          open
          onClose={() => setRuleFor(null)}
          title={`New rate for ${ruleFor.code}`}
          description="Leave a rate empty for 'no commission'. The current version ends the day this one starts."
          fields={[
            { name: 'directRate', label: 'Direct rate (% of basis)', type: 'money', placeholder: 'e.g. 2' },
            { name: 'uplineRate', label: 'Upline rate (% earned by uplines of this level)', type: 'money', hint: 'Used only when upline commission is enabled below.' },
            { name: 'basis', label: 'Basis', type: 'select', options: COMMISSION_BASES.map((b) => ({ value: b, label: COMMISSION_BASIS_LABELS[b] })) },
            { name: 'capAmount', label: 'Cap per booking (₹, optional)', type: 'money' },
            { name: 'effectiveFrom', label: 'Effective from', type: 'date', required: true },
          ]}
          initial={{
            directRate: ruleFor.currentRule?.directRate ? String(Number(ruleFor.currentRule.directRate)) : '',
            uplineRate: ruleFor.currentRule?.uplineRate ? String(Number(ruleFor.currentRule.uplineRate)) : '',
            basis: ruleFor.currentRule?.basis ?? 'COLLECTED_AMOUNT',
            capAmount: ruleFor.currentRule?.capAmount ?? '',
            effectiveFrom: today(),
          }}
          schema={commissionRuleSchema}
          toInput={(v) => ({ levelId: ruleFor.id, directRate: orNull(v.directRate), uplineRate: orNull(v.uplineRate), basis: v.basis, capAmount: orNull(v.capAmount), effectiveFrom: v.effectiveFrom })}
          pending={addRule.isPending}
          onSubmit={(v) => addRule.mutate(v)}
        />
      )}
      {renaming && (
        <FieldsDialog
          open
          onClose={() => setRenaming(null)}
          title={`Rename ${renaming.code}`}
          fields={[{ name: 'name', label: 'Display name', required: true, placeholder: 'e.g. Senior Broker' }]}
          initial={{ name: renaming.name }}
          schema={renameSchema}
          pending={rename.isPending}
          onSubmit={(v) => rename.mutate({ id: renaming.id, name: v.name })}
        />
      )}
      {promoFor && (
        <FieldsDialog
          open
          onClose={() => setPromoFor(null)}
          title={`Promotion to ${promoFor.code}`}
          description="Leave a criterion empty to ignore it. Team figures include the whole downline. Collections count only confirmed bookings."
          fields={[
            { name: 'minPersonalBookingValue', label: 'Min personal booking value (₹)', type: 'money' },
            { name: 'minPersonalCollected', label: 'Min personal collected (₹)', type: 'money' },
            { name: 'minTeamBookings', label: 'Min team bookings', type: 'number' },
            { name: 'minTeamCollected', label: 'Min team collected (₹)', type: 'money' },
            { name: 'minActiveTeamMembers', label: 'Min active team members', type: 'number' },
            { name: 'requiresApproval', label: 'Admin must approve each promotion', type: 'checkbox' },
            { name: 'isActive', label: 'Criteria active', type: 'checkbox' },
          ]}
          initial={(() => {
            const r = promoOf(promoFor.id);
            return {
              minPersonalBookingValue: r?.minPersonalBookingValue ?? '',
              minPersonalCollected: r?.minPersonalCollected ?? '',
              minTeamBookings: r?.minTeamBookings?.toString() ?? '',
              minTeamCollected: r?.minTeamCollected ?? '',
              minActiveTeamMembers: r?.minActiveTeamMembers?.toString() ?? '',
              requiresApproval: String(r?.requiresApproval ?? true),
              isActive: String(r?.isActive ?? true),
            };
          })()}
          schema={promotionRuleSchema}
          toInput={(v) => ({
            targetLevelId: promoFor.id,
            minPersonalBookingValue: orNull(v.minPersonalBookingValue),
            minPersonalCollected: orNull(v.minPersonalCollected),
            minTeamBookings: intOrNull(v.minTeamBookings),
            minTeamCollected: orNull(v.minTeamCollected),
            minActiveTeamMembers: intOrNull(v.minActiveTeamMembers),
            requiresApproval: v.requiresApproval === 'true',
            isActive: v.isActive === 'true',
          })}
          pending={savePromo.isPending}
          onSubmit={(v) => savePromo.mutate(v)}
        />
      )}
    </>
  );
}

function SettingsCard({ settings, editable }: { settings: CommissionSettings; editable: boolean }) {
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [settings]);
  const save = useCrudMutation((body: CommissionSettings) => api.put('/commissions/settings', body), { success: 'Settings saved.', invalidate: [['commission-config']] });
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const toggle = (k: keyof CommissionSettings, label: string, hint: string) => (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 size-4" disabled={!editable} checked={Boolean(s[k])} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rules</CardTitle>
        <CardDescription>Apply to commission generated from now on.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-2">
        <div className="space-y-4">
          {toggle('approvalRequired', 'Commission needs approval', 'New entries stay pending until an admin approves them.')}
          {toggle('requireConfirmedBooking', 'Only on confirmed bookings', 'No commission while a booking is still pending.')}
          {toggle('requireKycVerified', 'Only when customer KYC is verified', '')}
          {toggle('requireActiveBroker', 'Only for active brokers', 'Inactive brokers earn nothing new.')}
        </div>
        <div className="space-y-4">
          {toggle('uplineEnabled', 'Upline commission', 'Uplines earn their level’s upline rate on their team’s sales.')}
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Upline generations">
              <Input type="number" min={0} max={10} disabled={!editable || !s.uplineEnabled} value={s.uplineDepth} onChange={(e) => setS({ ...s, uplineDepth: Number(e.target.value) })} />
            </FormField>
            <FormField label="Mode">
              <Select disabled={!editable || !s.uplineEnabled} value={s.uplineMode} onChange={(e) => setS({ ...s, uplineMode: e.target.value as CommissionSettings['uplineMode'] })}>
                {UPLINE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m === 'STACKED' ? 'Stacked (on top)' : 'Split (from seller)'}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
          <p className="text-xs text-muted-foreground">Stacked: uplines earn in addition to the seller. Split: upline amounts are deducted from the seller’s commission.</p>
          {editable && (
            <Button disabled={!dirty || save.isPending} onClick={() => save.mutate(s)}>
              {save.isPending && <Loader2 className="animate-spin" />} Save rules
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
