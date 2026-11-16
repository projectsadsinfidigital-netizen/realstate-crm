import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { PROJECT_STATUSES, PROJECT_TYPES, humanize, projectSchema, type ProjectDto } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Input } from '@rems/ui/components/ui/primitives';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { useCrudMutation } from '@rems/ui/hooks/useCrudMutation';
import { api } from '@rems/ui/services/api';

type In = z.input<typeof projectSchema>;
type Out = z.output<typeof projectSchema>;

export function ProjectFormDialog({
  open,
  onClose,
  project,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  project?: ProjectDto;
  onSaved?: (p: ProjectDto) => void;
}) {
  const form = useForm<In, unknown, Out>({
    resolver: zodResolver(projectSchema),
    values: project
      ? {
          projectName: project.projectName,
          projectCode: project.projectCode,
          developerName: project.developerName ?? '',
          projectType: project.projectType,
          location: project.location ?? '',
          address: project.address ?? '',
          city: project.city ?? '',
          state: project.state ?? '',
          pincode: project.pincode ?? '',
          description: project.description ?? '',
          startDate: project.startDate ?? '',
          completionDate: project.completionDate ?? '',
          status: project.status,
        }
      : { projectName: '', projectCode: '', projectType: 'PLOTTED_DEVELOPMENT', status: 'PLANNING' },
  });
  const m = useCrudMutation(
    (v: Out) => (project ? api.patch<ProjectDto>(`/projects/${project.id}`, v) : api.post<ProjectDto>('/projects', v)),
    {
      success: project ? 'Project updated.' : 'Project created.',
      invalidate: [['projects'], ['project'], ['dashboard']],
      onSuccess: (p) => {
        onSaved?.(p);
        onClose();
        if (!project) form.reset();
      },
    },
  );
  const e = form.formState.errors;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={project ? 'Edit project' : 'New project'}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit((v) => m.mutate(v))} disabled={m.isPending}>
            {m.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        </>
      }
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(ev) => ev.preventDefault()}>
        <FormField label="Project name" required error={e.projectName?.message}>
          <Input {...form.register('projectName')} />
        </FormField>
        <FormField label="Project code" required error={e.projectCode?.message} hint="e.g. SM-01">
          <Input {...form.register('projectCode')} />
        </FormField>
        <FormField label="Type" required>
          <Select {...form.register('projectType')}>
            {PROJECT_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Status">
          <Select {...form.register('status')}>
            {PROJECT_STATUSES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Developer name" error={e.developerName?.message}>
          <Input {...form.register('developerName')} />
        </FormField>
        <FormField label="Location / landmark" error={e.location?.message}>
          <Input {...form.register('location')} />
        </FormField>
        <FormField label="Address" className="sm:col-span-2" error={e.address?.message}>
          <Input {...form.register('address')} />
        </FormField>
        <FormField label="City" error={e.city?.message}>
          <Input {...form.register('city')} />
        </FormField>
        <FormField label="State" error={e.state?.message}>
          <Input {...form.register('state')} />
        </FormField>
        <FormField label="PIN code" error={e.pincode?.message}>
          <Input {...form.register('pincode')} inputMode="numeric" />
        </FormField>
        <div />
        <FormField label="Start date" error={e.startDate?.message}>
          <Input type="date" {...form.register('startDate')} />
        </FormField>
        <FormField label="Completion date" error={e.completionDate?.message}>
          <Input type="date" {...form.register('completionDate')} />
        </FormField>
        <FormField label="Description" className="sm:col-span-2" error={e.description?.message}>
          <Textarea {...form.register('description')} />
        </FormField>
      </form>
    </Dialog>
  );
}
