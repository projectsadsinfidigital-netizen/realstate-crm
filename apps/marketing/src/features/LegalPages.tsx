/**
 * Contact, Terms of Service and Privacy Policy.
 * Business name, address, GSTIN and contact details come from Super Admin → Settings (GET /site/info),
 * so they are never hard-coded and stay in step with invoices. Trial and grace days are the live settings.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, Mail, MapPin, MessageCircle, Phone, Send } from 'lucide-react';
import type { PublicSiteInfo } from '@rems/shared-types';
import { Button } from '@rems/ui/components/ui/button';
import { Card, CardContent, Input } from '@rems/ui/components/ui/primitives';
import { FormField, Textarea } from '@rems/ui/components/ui/form';
import { api } from '@rems/ui/services/api';

const LAST_UPDATED = '20 November 2026';

export const useSiteInfo = () => useQuery({ queryKey: ['site-info'], queryFn: () => api.get<PublicSiteInfo>('/site/info'), staleTime: 300_000 });

/** "Real Estate Management" until the Super Admin sets the business name. */
const who = (s?: PublicSiteInfo) => s?.businessName || 'Real Estate Management';
const waLink = (n: string) => `https://wa.me/${n.replace(/\D/g, '')}`;

function useTitle(title: string) {
  useEffect(() => {
    const prev = document.title;
    document.title = `${title} · Real Estate Management`;
    window.scrollTo({ top: 0 });
    return () => {
      document.title = prev;
    };
  }, [title]);
}

function Hero({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <section className="border-b border-border bg-muted/40">
      <div className="mx-auto max-w-6xl px-5 py-14 sm:py-16">
        <p className="text-sm font-semibold uppercase tracking-wider text-primary">{eyebrow}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">{title}</h1>
        {children && <div className="mt-3 max-w-2xl text-slate-600">{children}</div>}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ legal document layout

type Section = { id: string; title: string; body: ReactNode };

function LegalDocument({ eyebrow, title, intro, sections }: { eyebrow: string; title: string; intro: ReactNode; sections: Section[] }) {
  useTitle(title);
  return (
    <>
      <Hero eyebrow={eyebrow} title={title}>
        <p>Last updated: {LAST_UPDATED}</p>
      </Hero>
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 lg:grid-cols-[220px_1fr]">
        <nav aria-label="On this page" className="hidden lg:block">
          <div className="sticky top-24">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">On this page</p>
            <ol className="mt-3 space-y-1.5 text-sm">
              {sections.map((s, i) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="text-slate-600 hover:text-primary">
                    {i + 1}. {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        </nav>
        <article className="max-w-3xl text-[0.95rem] leading-relaxed text-slate-700">
          <div className="space-y-3">{intro}</div>
          {sections.map((s, i) => (
            <section key={s.id} id={s.id} className="scroll-mt-24 border-t border-border pt-8 mt-8 first-of-type:mt-10">
              <h2 className="text-lg font-semibold text-slate-900">
                {i + 1}. {s.title}
              </h2>
              <div className="mt-3 space-y-3 [&_li]:ml-5 [&_li]:list-disc [&_li]:pl-1 [&_ul]:space-y-1.5">{s.body}</div>
            </section>
          ))}
        </article>
      </div>
    </>
  );
}

/** Contact line used at the end of both legal documents. */
function ContactBlock({ s }: { s?: PublicSiteInfo }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4 text-sm">
      <p className="font-semibold text-slate-900">{who(s)}</p>
      {s?.address && <p className="mt-1 whitespace-pre-line">{s.address}</p>}
      {s?.gstin && <p className="mt-1">GSTIN: {s.gstin}</p>}
      {s?.email && (
        <p className="mt-1">
          Email:{' '}
          <a className="text-primary hover:underline" href={`mailto:${s.email}`}>
            {s.email}
          </a>
        </p>
      )}
      {s?.phone && <p className="mt-1">Phone: {s.phone}</p>}
      <p className="mt-2">
        Or use our{' '}
        <Link to="/contact" className="text-primary hover:underline">
          contact page
        </Link>
        .
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ terms

export function TermsPage() {
  const { data: s } = useSiteInfo();
  const name = who(s);
  const trial = s?.trialDays ?? 14;
  const grace = s?.graceDays ?? 7;
  const sections: Section[] = [
    {
      id: 'service',
      title: 'The service',
      body: (
        <p>
          {name} (“we”, “us”) provides online software for real estate developers and builders to manage projects, plots and units, bookings, customers,
          payments and instalments, brokers and commissions, expenses, documents and reports (the “Service”). Each company gets its own workspace on its own
          web address. The Service is for business use.
        </p>
      ),
    },
    {
      id: 'accounts',
      title: 'Accounts and users',
      body: (
        <ul>
          <li>The person who registers a company becomes its owner and confirms they are authorised to accept these terms for that company.</li>
          <li>The owner decides who else gets access (admins, staff, brokers, customers) and what each role may do, and is responsible for their use of the Service.</li>
          <li>Keep login details secret and tell us promptly if you suspect unauthorised access.</li>
          <li>Information you give us when registering must be accurate and kept up to date.</li>
        </ul>
      ),
    },
    {
      id: 'trial',
      title: 'Free trial',
      body:
        trial > 0 ? (
          <p>
            New companies get a free trial of {trial} days on the plan they choose. No payment is taken for the trial. When it ends, the workspace becomes
            read-only until a paid plan is started; your data is kept.
          </p>
        ) : (
          <p>The Service is available on paid plans; there is currently no free trial.</p>
        ),
    },
    {
      id: 'billing',
      title: 'Plans, prices and GST',
      body: (
        <ul>
          <li>Plans, their limits (for example projects, admins, brokers and customers) and prices are shown on our pricing page.</li>
          <li>Subscriptions are billed in advance, monthly or yearly. GST and other applicable taxes are added as shown at checkout, and a tax invoice is issued for every payment.</li>
          <li>We may change prices or plans for future periods; changes never affect a period you have already paid for, and we will tell you before they apply to you.</li>
          <li>Plan limits are enforced by the Service. If you reach a limit you can upgrade, and lowering a plan never deletes existing records – it only stops new ones above the new limit.</li>
        </ul>
      ),
    },
    {
      id: 'renewal',
      title: 'Renewal, late payment and suspension',
      body: (
        <ul>
          <li>If a renewal is not paid by the end of the paid period, you keep full access for a grace period of {grace} days.</li>
          <li>After the grace period the workspace becomes read-only: you can still sign in, view and export your data, but cannot add or change records until payment is made. Access is restored as soon as payment is confirmed.</li>
          <li>We may suspend access if these terms are seriously breached, if required by law, or to protect the Service or other customers. Where reasonable we will warn you first.</li>
        </ul>
      ),
    },
    {
      id: 'cancellation',
      title: 'Cancellation and refunds',
      body: (
        <>
          <p>
            You can cancel your subscription at any time from <strong>Plan &amp; billing</strong> in your workspace. Cancelling stops the next renewal; you keep
            access until the end of the period you have already paid for.
          </p>
          <p>
            Fees already paid are not refunded for the unused part of a period, except where required by law. If you were charged twice or charged in error,
            contact us and we will refund the extra amount to the original payment method once it is confirmed.
          </p>
        </>
      ),
    },
    {
      id: 'data',
      title: 'Your data',
      body: (
        <ul>
          <li>The data you and your users enter belongs to your company. We use it only to provide and support the Service, as described in our Privacy Policy.</li>
          <li>You are responsible for having the right to store the personal data of your customers, brokers and staff in the Service, and for its accuracy.</li>
          <li>We do not delete your data automatically when a trial ends or a subscription lapses. You can export reports and records at any time while you can sign in.</li>
          <li>If you close your account, we will delete or anonymise your company’s data after closure, except records we must keep by law (for example tax invoices).</li>
        </ul>
      ),
    },
    {
      id: 'use',
      title: 'Acceptable use',
      body: (
        <ul>
          <li>Do not use the Service for anything unlawful, fraudulent or misleading, or to store content you have no right to use.</li>
          <li>Do not try to access another company’s workspace or data, test or bypass security, or interfere with the Service.</li>
          <li>Do not resell or provide the Service to others unless you are an approved partner under a separate partner agreement.</li>
        </ul>
      ),
    },
    {
      id: 'partners',
      title: 'Companies provided by a partner',
      body: (
        <p>
          If your workspace was set up by one of our approved partners, the partner is responsible for your billing and first-line support under your agreement
          with them. These terms still apply to your use of the Service.
        </p>
      ),
    },
    {
      id: 'availability',
      title: 'Availability and support',
      body: (
        <p>
          We work to keep the Service available and secure, and to fix problems quickly, but we cannot promise it will be uninterrupted or error-free. Planned
          maintenance is done at quiet times where possible. Support is available through the contact details below.
        </p>
      ),
    },
    {
      id: 'liability',
      title: 'Liability',
      body: (
        <ul>
          <li>The Service is a tool; decisions made using it, and the accuracy of data entered, remain your responsibility.</li>
          <li>To the extent permitted by law, we are not liable for indirect or consequential loss, such as lost profits, revenue or business opportunity.</li>
          <li>To the extent permitted by law, our total liability for any claim is limited to the fees you paid us in the 12 months before the claim.</li>
        </ul>
      ),
    },
    {
      id: 'changes',
      title: 'Changes to these terms',
      body: <p>We may update these terms from time to time. We will post the new version here with a new date, and tell owners about important changes in advance.</p>,
    },
    {
      id: 'law',
      title: 'Governing law',
      body: <p>These terms are governed by the laws of India. Disputes are subject to the jurisdiction of the courts where our registered office is located.</p>,
    },
    { id: 'contact', title: 'Contact', body: <ContactBlock s={s} /> },
  ];
  return (
    <LegalDocument
      eyebrow="Legal"
      title="Terms of Service"
      intro={
        <p>
          These terms apply when you register a company on, or use, the {name} platform. By creating an account or using the Service you agree to them. Please
          also read our{' '}
          <Link to="/privacy" className="text-primary hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      }
      sections={sections}
    />
  );
}

// ------------------------------------------------------------------ privacy

export function PrivacyPage() {
  const { data: s } = useSiteInfo();
  const name = who(s);
  const sections: Section[] = [
    {
      id: 'roles',
      title: 'Who is responsible for what',
      body: (
        <>
          <p>
            <strong>Your account details</strong> (owners, admins, partners and other users who sign in): we decide how this information is used, as described
            here.
          </p>
          <p>
            <strong>Data your company enters</strong> (for example its customers, buyers, brokers and their payments): your company decides why this is collected
            and is responsible for it under the Digital Personal Data Protection Act, 2023. We process it only on your company’s behalf and instructions, to
            provide the Service.
          </p>
        </>
      ),
    },
    {
      id: 'collect',
      title: 'Information we collect',
      body: (
        <ul>
          <li>Account details: name, email address, phone number and login information.</li>
          <li>Company details: company name, address, GSTIN, chosen web address, plan and billing history.</li>
          <li>Records you add: projects, properties, bookings, customers, brokers, payments, documents and expenses. For customers we store only the last 4 digits of an Aadhaar number, never the full number.</li>
          <li>Payment information: amounts, dates, methods and references. Card and bank details are handled by the payment provider, not stored by us.</li>
          <li>Technical information: sign-in times, IP address and an activity (audit) log of important changes, used for security.</li>
        </ul>
      ),
    },
    {
      id: 'use',
      title: 'How we use it',
      body: (
        <ul>
          <li>To provide the Service: sign-in, your workspace, receipts, statements, reminders and reports.</li>
          <li>To bill for subscriptions and issue tax invoices.</li>
          <li>To keep the Service secure, prevent misuse and investigate problems.</li>
          <li>To send service messages, such as payment reminders and important account notices.</li>
          <li>To meet legal obligations, such as tax and accounting rules.</li>
        </ul>
      ),
    },
    {
      id: 'no-sale',
      title: 'What we never do',
      body: (
        <ul>
          <li>We do not sell personal data.</li>
          <li>We do not use your company’s data to market to your customers or brokers.</li>
          <li>We do not show your data to other companies on the platform – every company’s data is kept separate, and this is enforced in the database.</li>
        </ul>
      ),
    },
    {
      id: 'sharing',
      title: 'Service providers',
      body: (
        <p>
          We use carefully chosen providers to run the Service: cloud hosting and database (our database is hosted in India), a payment provider for
          subscription payments, and an email provider for service messages. They may process data only to provide their service to us and must keep it
          secure. We may also disclose information where the law requires it.
        </p>
      ),
    },
    {
      id: 'security',
      title: 'Security',
      body: (
        <ul>
          <li>All traffic is encrypted (HTTPS).</li>
          <li>Access is role-based: each user sees only what their role allows, brokers only their assigned projects, and customers only their own records.</li>
          <li>Important actions are recorded in an audit log, and documents are shared through short-lived signed links.</li>
        </ul>
      ),
    },
    {
      id: 'retention',
      title: 'How long we keep data',
      body: (
        <p>
          We keep data while the company’s account is open. Data is not deleted automatically when a subscription lapses, so that it can be restored on renewal.
          After an account is closed we delete or anonymise it, except records we must keep by law (for example tax invoices), which are kept for the period
          the law requires.
        </p>
      ),
    },
    {
      id: 'rights',
      title: 'Your rights',
      body: (
        <>
          <p>
            You can ask to access, correct or erase your personal data, or raise a grievance, by contacting us. If your data was entered by a company that uses
            the Service (for example you are a buyer of one of its projects), please contact that company first – we will help it respond.
          </p>
          <p>We respond to requests within the time limits set by law.</p>
        </>
      ),
    },
    {
      id: 'cookies',
      title: 'Cookies and browser storage',
      body: (
        <p>
          We use only what is needed to run the Service: keeping you signed in and remembering preferences such as light or dark mode. We do not use advertising
          or tracking cookies.
        </p>
      ),
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      body: <p>We will post any changes here with a new date, and tell owners about important changes in advance.</p>,
    },
    {
      id: 'contact',
      title: 'Contact and grievances',
      body: (
        <>
          <p>For privacy questions, requests or grievances, contact:</p>
          <ContactBlock s={s} />
        </>
      ),
    },
  ];
  return (
    <LegalDocument
      eyebrow="Legal"
      title="Privacy Policy"
      intro={
        <p>
          This policy explains how {name} collects, uses and protects personal data when you visit our website or use the platform. It is written to follow the
          Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000.
        </p>
      }
      sections={sections}
    />
  );
}

// ------------------------------------------------------------------ contact

function ContactCard({ icon: Icon, label, children }: { icon: typeof Mail; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-4 rounded-xl border border-border bg-surface p-5">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
        <div className="mt-1 break-words text-slate-900">{children}</div>
      </div>
    </div>
  );
}

export function ContactPage() {
  useTitle('Contact us');
  const { data: s, isLoading } = useSiteInfo();
  const [form, setForm] = useState({ name: '', company: '', phone: '', message: '' });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const hasAny = !!(s?.email || s?.phone || s?.whatsapp || s?.address);
  const body = `${form.message}\n\n— ${form.name}${form.company ? `, ${form.company}` : ''}${form.phone ? `\nPhone: ${form.phone}` : ''}`;
  const canSend = form.name.trim().length > 1 && form.message.trim().length > 4;

  return (
    <>
      <Hero eyebrow="Contact" title="Talk to us">
        <p>Questions about plans, a demo for your team, help with your account, or becoming a partner – we’re happy to help.</p>
      </Hero>
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-12 lg:grid-cols-[1fr_1.1fr]">
        <div className="space-y-4">
          {s?.email && (
            <ContactCard icon={Mail} label="Email">
              <a href={`mailto:${s.email}`} className="text-primary hover:underline">
                {s.email}
              </a>
            </ContactCard>
          )}
          {s?.phone && (
            <ContactCard icon={Phone} label="Phone">
              <a href={`tel:${s.phone.replace(/\s/g, '')}`} className="hover:text-primary">
                {s.phone}
              </a>
            </ContactCard>
          )}
          {s?.whatsapp && (
            <ContactCard icon={MessageCircle} label="WhatsApp">
              <a href={waLink(s.whatsapp)} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                Chat with us
              </a>
            </ContactCard>
          )}
          {(s?.address || s?.businessName) && (
            <ContactCard icon={s?.address ? MapPin : Building2} label="Office">
              {s?.businessName && <p className="font-medium">{s.businessName}</p>}
              {s?.address && <p className="whitespace-pre-line text-slate-700">{s.address}</p>}
              {s?.gstin && <p className="mt-1 text-sm text-slate-500">GSTIN {s.gstin}</p>}
            </ContactCard>
          )}
          {!isLoading && !hasAny && (
            <p className="rounded-xl border border-border bg-surface p-5 text-slate-600">
              Already a customer? <Link to="/login" className="text-primary hover:underline">Sign in</Link> to your company. Want to try it?{' '}
              <Link to="/pricing" className="text-primary hover:underline">Start a free trial</Link>.
            </p>
          )}
          <div className="rounded-xl border border-border bg-muted/40 p-5 text-sm text-slate-600">
            <p className="font-medium text-slate-900">Want to resell the platform?</p>
            <p className="mt-1">
              See the{' '}
              <Link to="/partners" className="text-primary hover:underline">
                partner programme
              </Link>{' '}
              and apply online.
            </p>
          </div>
        </div>

        {s?.email && (
          <Card>
            <CardContent className="py-6">
              <h2 className="text-lg font-semibold text-slate-900">Send us a message</h2>
              <p className="mt-1 text-sm text-slate-600">This opens your email app with your message ready to send.</p>
              <form
                className="mt-5 grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!canSend) return;
                  const subject = `Enquiry from ${form.name}${form.company ? ` (${form.company})` : ''}`;
                  window.location.href = `mailto:${s.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
                }}
              >
                <FormField label="Your name" required>
                  <Input value={form.name} onChange={set('name')} autoComplete="name" />
                </FormField>
                <FormField label="Company">
                  <Input value={form.company} onChange={set('company')} autoComplete="organization" />
                </FormField>
                <FormField label="Phone" className="sm:col-span-2">
                  <Input value={form.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" />
                </FormField>
                <FormField label="How can we help?" required className="sm:col-span-2">
                  <Textarea rows={5} value={form.message} onChange={set('message')} />
                </FormField>
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Button type="submit" disabled={!canSend}>
                    <Send /> Email us
                  </Button>
                  {s.whatsapp && (
                    <a href={`${waLink(s.whatsapp)}?text=${encodeURIComponent(body)}`} target="_blank" rel="noopener noreferrer" aria-disabled={!canSend} className={canSend ? '' : 'pointer-events-none opacity-50'}>
                      <Button type="button" variant="outline">
                        <MessageCircle /> Send on WhatsApp
                      </Button>
                    </a>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
