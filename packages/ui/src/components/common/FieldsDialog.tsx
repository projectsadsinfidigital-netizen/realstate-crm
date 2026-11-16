import { useEffect, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type { z } from 'zod';
import { Button } from '@rems/ui/components/ui/button';
import { Dialog, FormField, Select, Textarea } from '@rems/ui/components/ui/form';
import { Input } from '@rems/ui/components/ui/primitives';

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'money' | 'date' | 'number' | 'textarea' | 'select' | 'checkbox';
  options?: { value: string; label: string }[];
  required?: boolean;
  hint?: string;
  placeholder?: string;
  /** Hide the field depending on the other values (e.g. reference for cash). */
  hidden?: (values: Record<string, string>) => boolean;
}

/**
 * Small form dialog driven by a field list and validated with the shared Zod schema,
 * so the browser shows the same messages the API would return.
 */
export function FieldsDialog<S extends z.ZodType>({
  open,
  onClose,
  title,
  description,
  fields,
  initial,
  schema,
  toInput = (v) => v,
  submitLabel = 'Save',
  pending,
  onSubmit,
  children,
  destructive,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  fields: FieldDef[];
  initial?: Record<string, string>;
  schema: S;
  /** Converts the raw string values to the schema input (numbers, booleans, nulls…). */
  toInput?: (values: Record<string, string>) => unknown;
  submitLabel?: string;
  pending?: boolean;
  onSubmit: (value: z.output<S>) => void;
  children?: ReactNode;
  destructive?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>(initial ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (open) {
      setValues(initial ?? {});
      setErrors({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = () => {
    const parsed = schema.safeParse(toInput(values));
    if (!parsed.success) {
      const e: Record<string, string> = {};
      for (const issue of parsed.error.issues) e[String(issue.path[0] ?? '_')] ??= issue.message;
      setErrors(e);
      return;
    }
    setErrors({});
    onSubmit(parsed.data);
  };
  const set = (name: string, v: string) => setValues((s) => ({ ...s, [name]: v }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={destructive ? 'destructive' : 'default'} onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" />} {submitLabel}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {children}
        {fields
          .filter((f) => !f.hidden?.(values))
          .map((f) => (
            <FormField key={f.name} label={f.label} required={f.required} hint={f.hint} error={errors[f.name]}>
              {f.type === 'textarea' ? (
                <Textarea value={values[f.name] ?? ''} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} />
              ) : f.type === 'select' ? (
                <Select value={values[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)}>
                  {f.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              ) : f.type === 'checkbox' ? (
                <input type="checkbox" className="size-4" checked={values[f.name] === 'true'} onChange={(e) => set(f.name, String(e.target.checked))} />
              ) : (
                <Input
                  type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'}
                  inputMode={f.type === 'money' ? 'decimal' : undefined}
                  value={values[f.name] ?? ''}
                  placeholder={f.placeholder}
                  onChange={(e) => set(f.name, e.target.value)}
                />
              )}
            </FormField>
          ))}
        {errors._ && <p className="text-xs text-destructive">{errors._}</p>}
      </div>
    </Dialog>
  );
}
