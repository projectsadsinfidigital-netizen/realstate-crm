import { useState } from 'react';
import { Building2 } from 'lucide-react';
import { SLUG_PATTERN } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@rems/ui/components/ui/primitives';
import { FormField } from '@rems/ui/components/ui/form';
import { rootDomain, tenantUrl } from '@rems/ui/lib/tenant';

/** Each company signs in on its own address; this page just takes them there. */
export function SignInPage() {
  const [slug, setSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    const s = slug.trim().toLowerCase();
    if (!SLUG_PATTERN.test(s)) return setError('Enter your company address, e.g. "sunrise".');
    window.location.href = tenantUrl(s, '/login');
  };
  return (
    <div className="flex justify-center px-6 py-20">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Building2 />
          </div>
          <CardTitle className="text-xl">Sign in to your company</CardTitle>
          <CardDescription>Your team signs in on your company’s own address.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              go();
            }}
          >
            <FormField label="Company address" error={error ?? undefined} hint={`${slug.trim().toLowerCase() || 'yourcompany'}.${rootDomain}`}>
              <Input value={slug} autoFocus onChange={(e) => (setSlug(e.target.value), setError(null))} placeholder="yourcompany" />
            </FormField>
            <Button type="submit" className="w-full">
              Continue
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
