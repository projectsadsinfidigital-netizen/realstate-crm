import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { humanize, PROJECT_STATUSES, projectSchema } from '@estatepro/shared';
import { api } from '@/api';
import { useAction } from '@/hooks/useApi';
import type { Project } from '@/mock/types';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';

type FormIn = z.input<typeof projectSchema>;

export function ProjectFormModal({ open, onClose, project, onSaved }: { open: boolean; onClose: () => void; project?: Project; onSaved?: (p: Project) => void }) {
  const { run, busy, fieldErrors } = useAction();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormIn, unknown, z.output<typeof projectSchema>>({ resolver: zodResolver(projectSchema) });
  useEffect(() => {
    if (open)
      reset({
        name: project?.name ?? '',
        location: project?.location ?? '',
        description: project?.description ?? '',
        totalLandArea: project ? String(project.totalLandAreaSqFt) : '',
        status: project?.status ?? 'PLANNING',
      });
  }, [open, project, reset]);
  const err = (k: string) => (errors as Record<string, { message?: string }>)[k]?.message ?? fieldErrors[k];
  const submit = handleSubmit(async (v) => {
    const p = await run(() => (project ? api.projects.updateProject(project.id, v) : api.projects.createProject(v)), project ? 'Project updated' : 'Project created');
    onSaved?.(p);
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={project ? 'Edit project' : 'Add new project'}
      description="Plots can be added from the project page after saving."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            {project ? 'Save changes' : 'Create project'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <TextField label="Project name" required className="sm:col-span-2" error={err('name')} {...register('name')} />
        <TextField label="Location" required className="sm:col-span-2" placeholder="Area, City" error={err('location')} {...register('location')} />
        <TextField label="Total land area" required suffix="sq ft" inputMode="decimal" error={err('totalLandArea')} {...register('totalLandArea')} />
        <SelectField label="Project status" options={PROJECT_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} {...register('status')} />
        <TextAreaField label="Description" className="sm:col-span-2" placeholder="Approvals, amenities, connectivity…" {...register('description')} />
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
