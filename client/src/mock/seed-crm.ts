/**
 * CRM + subscription demo data. Like the main seed, it replays activity through the real
 * services. Follow-ups and site visits are placed relative to the moment the data is seeded,
 * so "today", "overdue" and "upcoming" lists always look alive in a demo.
 */
import { GST_PCT, planPrice, type LeadSource, type LostReason, type TaskType, type VisitInterest } from '@estatepro/shared';
import { applyPct, toPctUnits } from '@/lib/money';
import { mutate, nextCode, read, uid, withClock } from './db';
import { runAs } from './session';
import { createBooking, decideBooking } from './services/bookings';
import { convertLead, createLead, logCustomerActivity, logLeadActivity, markLeadLost } from './services/leads';
import { createReferral, decideReferrals, payReferrals } from './services/referrals';
import { completeTask, createTask } from './services/tasks';
import { recordVisitOutcome, scheduleVisit } from './services/visits';

interface SeedCtx {
  adminId: string;
  brokerIds: Record<string, string>;
  brokerUserIds: Record<string, string>;
  projectIds: string[];
  customerIds: string[];
  rand: () => number;
  today: Date;
}

const H = 3_600_000;
const D = 24 * H;

type Target = 'NEW' | 'CONTACTED' | 'SITE_VISIT' | 'NEGOTIATION' | 'WON' | 'LOST';

const LEADS: { name: string; source: LeadSource; target: Target; broker: string; byBroker?: boolean; daysAgo: number; budget: [number, number]; project: number; temp: 'HOT' | 'WARM' | 'COLD'; req: string; lost?: LostReason }[] = [
  { name: 'Aditya Joshi', source: 'FACEBOOK_ADS', target: 'NEW', broker: 'amit', daysAgo: 0.2, budget: [25, 35], project: 0, temp: 'WARM', req: '1200–1500 sq ft east-facing plot for a bungalow.' },
  { name: 'Ritu Agarwal', source: 'WEBSITE', target: 'NEW', broker: '', daysAgo: 0.5, budget: [18, 25], project: 1, temp: 'WARM', req: 'Enquired via website form – wants price list and loan options.' },
  { name: 'Sameer Khan', source: 'GOOGLE_ADS', target: 'NEW', broker: 'rohan', daysAgo: 1.2, budget: [40, 60], project: 2, temp: 'HOT', req: 'IT professional, Hinjewadi. Ready to book within a month.' },
  { name: 'Varsha Ingle', source: 'PROPERTY_PORTAL', target: 'NEW', broker: '', daysAgo: 1.6, budget: [15, 20], project: 1, temp: 'COLD', req: 'Investment plot, flexible on location.' },
  { name: 'Hemant Barapatre', source: 'HOARDING', target: 'NEW', broker: 'kiran', daysAgo: 2.1, budget: [20, 30], project: 0, temp: 'WARM', req: 'Saw hoarding on Wardha Road.' },
  { name: 'Pooja Mishra', source: 'WALK_IN', target: 'NEW', broker: 'amit', byBroker: true, daysAgo: 0.1, budget: [28, 32], project: 0, temp: 'HOT', req: 'Walked into the site office with family. Wants corner plot.' },
  { name: 'Girish Kothari', source: 'NEWSPAPER', target: 'NEW', broker: 'anjali', daysAgo: 3, budget: [30, 45], project: 3, temp: 'WARM', req: 'Lokmat ad response. Retired, wants hill-view plot.' },

  { name: 'Manisha Dhurve', source: 'FACEBOOK_ADS', target: 'CONTACTED', broker: 'amit', daysAgo: 4, budget: [22, 28], project: 0, temp: 'WARM', req: 'Needs 1000–1200 sq ft. Husband to join for decision.' },
  { name: 'Kunal Shah', source: 'GOOGLE_ADS', target: 'CONTACTED', broker: 'rohan', daysAgo: 6, budget: [45, 55], project: 2, temp: 'HOT', req: 'Wants river-facing plot in Riverside Meadows.' },
  { name: 'Archana Pande', source: 'WEBSITE', target: 'CONTACTED', broker: 'sneha', daysAgo: 7, budget: [18, 22], project: 1, temp: 'WARM', req: 'First-time buyer, needs home-loan tie-up details.' },
  { name: 'Tushar Lanjewar', source: 'BROKER', target: 'CONTACTED', broker: 'neha', byBroker: true, daysAgo: 9, budget: [25, 30], project: 0, temp: 'COLD', req: 'Comparing with another layout on Wardha Road.' },
  { name: 'Shilpa Raut', source: 'PROPERTY_PORTAL', target: 'CONTACTED', broker: 'vikram', daysAgo: 5, budget: [35, 40], project: 3, temp: 'WARM', req: '99acres enquiry, wants plot near Gangapur Road.' },
  { name: 'Nitin Chaudhari', source: 'WALK_IN', target: 'CONTACTED', broker: 'amit', byBroker: true, daysAgo: 11, budget: [30, 38], project: 0, temp: 'WARM', req: 'Wants two adjacent plots for joint family.' },
  { name: 'Faisal Ansari', source: 'FACEBOOK_ADS', target: 'CONTACTED', broker: 'kiran', daysAgo: 8, budget: [16, 20], project: 1, temp: 'COLD', req: 'Budget constrained, asked for EMI options.' },
  { name: 'Jyoti Kamble', source: 'HOARDING', target: 'CONTACTED', broker: 'sneha', daysAgo: 12, budget: [20, 26], project: 1, temp: 'WARM', req: 'Works at Hingna MIDC – wants plot close to work.' },

  { name: 'Prateek Saxena', source: 'GOOGLE_ADS', target: 'SITE_VISIT', broker: 'amit', daysAgo: 10, budget: [28, 36], project: 0, temp: 'HOT', req: 'Site visit with parents planned.' },
  { name: 'Smita Wagh', source: 'WEBSITE', target: 'SITE_VISIT', broker: 'neha', daysAgo: 14, budget: [24, 30], project: 0, temp: 'WARM', req: 'Wants to see clubhouse progress.' },
  { name: 'Rajat Bhatia', source: 'PROPERTY_PORTAL', target: 'SITE_VISIT', broker: 'rohan', daysAgo: 13, budget: [50, 65], project: 2, temp: 'HOT', req: 'NRI buyer – visit by brother on his behalf.' },
  { name: 'Leena Fernandes', source: 'FACEBOOK_ADS', target: 'SITE_VISIT', broker: 'vikram', daysAgo: 16, budget: [32, 40], project: 3, temp: 'WARM', req: 'Weekend visit, needs pickup from Nashik Road station.' },
  { name: 'Ajay Thakre', source: 'WALK_IN', target: 'SITE_VISIT', broker: 'kiran', daysAgo: 15, budget: [20, 25], project: 1, temp: 'WARM', req: 'Visited office, site visit due.' },
  { name: 'Bhavna Patel', source: 'BROKER', target: 'SITE_VISIT', broker: 'amit', byBroker: true, daysAgo: 18, budget: [26, 30], project: 0, temp: 'WARM', req: 'Liked plot B-4 on the layout.' },
  { name: 'Devendra Gawande', source: 'NEWSPAPER', target: 'SITE_VISIT', broker: 'anjali', daysAgo: 20, budget: [30, 42], project: 3, temp: 'COLD', req: 'Wants to compare two layouts.' },

  { name: 'Ankita Deshmukh', source: 'GOOGLE_ADS', target: 'NEGOTIATION', broker: 'amit', daysAgo: 22, budget: [30, 34], project: 0, temp: 'HOT', req: 'Negotiating ₹50/sq ft discount on corner plot.' },
  { name: 'Mohit Jain', source: 'WEBSITE', target: 'NEGOTIATION', broker: 'rohan', daysAgo: 25, budget: [48, 55], project: 2, temp: 'HOT', req: 'Wants payment plan over 6 months.' },
  { name: 'Swati Gokhale', source: 'PROPERTY_PORTAL', target: 'NEGOTIATION', broker: 'neha', daysAgo: 27, budget: [26, 30], project: 0, temp: 'WARM', req: 'Awaiting bank loan sanction.' },
  { name: 'Arjun Rathod', source: 'WALK_IN', target: 'NEGOTIATION', broker: 'vikram', daysAgo: 24, budget: [36, 40], project: 3, temp: 'HOT', req: 'Ready to book if registry by March.' },
  { name: 'Payal Somkuwar', source: 'FACEBOOK_ADS', target: 'NEGOTIATION', broker: 'sneha', daysAgo: 30, budget: [18, 22], project: 1, temp: 'WARM', req: 'Wants stamp duty included in price.' },

  { name: 'Rohit Nimje', source: 'GOOGLE_ADS', target: 'WON', broker: 'amit', daysAgo: 40, budget: [27, 32], project: 0, temp: 'HOT', req: 'Converted after second visit.' },
  { name: 'Sonali Bhoyar', source: 'WEBSITE', target: 'WON', broker: 'kiran', daysAgo: 45, budget: [19, 23], project: 1, temp: 'HOT', req: 'Booked through home-loan tie-up.' },
  { name: 'Vishal Kadam', source: 'WALK_IN', target: 'WON', broker: 'vikram', daysAgo: 38, budget: [34, 38], project: 3, temp: 'HOT', req: 'Booked hill-view plot.' },

  { name: 'Prakash Bisen', source: 'FACEBOOK_ADS', target: 'LOST', broker: 'rohan', daysAgo: 35, budget: [15, 18], project: 1, temp: 'COLD', req: 'Budget below lowest plot price.', lost: 'BUDGET' },
  { name: 'Sunil Meshram', source: 'PROPERTY_PORTAL', target: 'LOST', broker: 'neha', daysAgo: 42, budget: [25, 30], project: 0, temp: 'COLD', req: 'Bought in a competitor layout.', lost: 'BOUGHT_ELSEWHERE' },
  { name: 'Deepali Tembhurne', source: 'GOOGLE_ADS', target: 'LOST', broker: 'amit', daysAgo: 33, budget: [20, 26], project: 0, temp: 'COLD', req: 'Stopped responding after first call.', lost: 'NOT_RESPONDING' },
  { name: 'Rakesh Waghmare', source: 'NEWSPAPER', target: 'LOST', broker: 'anjali', daysAgo: 50, budget: [30, 35], project: 3, temp: 'COLD', req: 'Wanted location closer to city.', lost: 'LOCATION' },
  { name: 'Komal Dongre', source: 'HOARDING', target: 'LOST', broker: 'kiran', daysAgo: 28, budget: [18, 22], project: 1, temp: 'COLD', req: 'Loan application rejected.', lost: 'LOAN_REJECTED' },
];

const REFERRALS: { referrer: number | { name: string; mobile: string }; lead: string; project: number; target: 'PENDING' | 'VISIT' | 'CONVERTED' | 'APPROVED' | 'PAID'; daysAgo: number }[] = [
  { referrer: 0, lead: 'Siddharth Rao', project: 0, target: 'PAID', daysAgo: 60 },
  { referrer: 1, lead: 'Madhavi Kulkarni', project: 0, target: 'APPROVED', daysAgo: 48 },
  { referrer: { name: 'CA Ashok Bhave', mobile: '9822345610' }, lead: 'Yash Malviya', project: 2, target: 'CONVERTED', daysAgo: 36 },
  { referrer: 2, lead: 'Ishita Menon', project: 2, target: 'VISIT', daysAgo: 9 },
  { referrer: 0, lead: 'Karan Gupta', project: 0, target: 'PENDING', daysAgo: 2 },
  { referrer: { name: 'Ramesh Jaiswal', mobile: '9765432108' }, lead: 'Neha Tiwari', project: 1, target: 'PENDING', daysAgo: 4 },
];

const CALL_NOTES = [
  'Shared price list and layout PDF on WhatsApp.',
  'Explained payment plan and registry timeline.',
  'Customer asked for home-loan partner details.',
  'Discussed corner-plot premium; will confirm after family discussion.',
  'Interested – wants to visit this weekend.',
];

export function seedCrm(s: SeedCtx) {
  const { rand } = s;
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  const base = new Date(Math.max(Date.now(), s.today.getTime()));
  const ago = (days: number) => new Date(base.getTime() - days * D);
  const asUser = <T,>(userId: string, at: Date, fn: () => T) => withClock(at, () => runAs(userId, fn));
  const asAdmin = <T,>(at: Date, fn: () => T) => asUser(s.adminId, at, fn);
  const userOf = (key: string) => (key ? s.brokerUserIds[key]! : s.adminId);

  // Unique mobiles that do not collide with existing customers / brokers.
  const used = new Set([...read().customers.map((c) => c.mobile), ...read().brokers.map((b) => b.mobile)]);
  const mobile = () => {
    for (;;) {
      const m = `${pick(['98', '97', '96', '95', '91', '88', '81', '70'])}${String(Math.floor(rand() * 1e8)).padStart(8, '0')}`;
      if (!used.has(m)) return used.add(m), m;
    }
  };
  const email = (name: string) => `${name.toLowerCase().replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.')}@gmail.com`;
  // Follow-up times: "today" items land a few hours from now (or early morning when it is late).
  const todayAt = (hours: number) => new Date(base.getTime() + hours * H);

  // ------------------------------------------------------------ leads through their lifecycle
  LEADS.forEach((l, i) => {
    const created = ago(l.daysAgo);
    const creator = l.byBroker ? userOf(l.broker) : s.adminId;
    const owner = userOf(l.broker);
    const lead = asUser(creator, created, () =>
      createLead({
        fullName: l.name,
        mobile: mobile(),
        email: i % 3 === 0 ? email(l.name) : '',
        source: l.source,
        temperature: l.temp,
        budgetMin: String(l.budget[0] * 100000),
        budgetMax: String(l.budget[1] * 100000),
        interestedProjectId: s.projectIds[l.project],
        preferredLocation: ['Wardha Road', 'Hingna', 'Hinjewadi', 'Gangapur Road', 'Beed Bypass'][l.project],
        requirement: l.req,
        assignedBrokerId: l.broker && !l.byBroker ? s.brokerIds[l.broker] : '',
      }),
    );
    const step = (days: number) => new Date(Math.min(created.getTime() + days * D, base.getTime() - 0.05 * D));

    if (l.target !== 'NEW') asUser(owner, step(0.3), () => logLeadActivity(lead.id, { type: 'CALL', summary: pick(CALL_NOTES) }));
    else if (i % 2 === 0) asAdmin(created, () => createTask({ title: `First call – ${l.name}`, type: 'CALL', priority: l.temp === 'HOT' ? 'HIGH' : 'MEDIUM', dueAt: todayAt(1 + (i % 4)), leadId: lead.id }));

    if (l.target === 'CONTACTED') {
      if (i % 3 === 0) asUser(owner, step(1), () => logLeadActivity(lead.id, { type: 'WHATSAPP', summary: 'Sent brochure and site location pin.' }));
      // Mix of overdue / today / upcoming follow-ups.
      const due = i % 3 === 0 ? new Date(base.getTime() - (1 + (i % 2)) * D) : i % 3 === 1 ? todayAt(2 + (i % 3)) : new Date(base.getTime() + (1 + (i % 4)) * D);
      asUser(owner, step(1.2), () => createTask({ title: `Follow up with ${l.name.split(' ')[0]} on site visit`, type: pick<TaskType>(['CALL', 'WHATSAPP', 'CALL']), priority: l.temp === 'HOT' ? 'HIGH' : 'MEDIUM', dueAt: due, leadId: lead.id }));
    }

    if (l.target === 'SITE_VISIT') {
      // Half have a visit coming up, half visited and are thinking it over.
      const upcoming = i % 2 === 0;
      const when = upcoming ? new Date(base.getTime() + (i % 3) * D + (3 + (i % 4)) * H) : step(3);
      const visit = asUser(owner, step(1), () =>
        scheduleVisit({ leadId: lead.id, projectId: s.projectIds[l.project], scheduledAt: when, pickupRequired: i % 4 === 2, pickupAddress: i % 4 === 2 ? 'Nashik Road railway station' : '', notes: 'Show phase-1 plots and clubhouse.' }),
      );
      if (!upcoming) {
        asUser(owner, new Date(when.getTime() + 2 * H), () => recordVisitOutcome(visit.id, { status: 'COMPLETED', interest: pick<VisitInterest>(['INTERESTED', 'THINKING']), feedback: 'Liked the layout, discussing with family.', plotsShown: 'A-3, A-4, B-2' }));
        asUser(owner, new Date(when.getTime() + 3 * H), () => createTask({ title: `Post-visit call – ${l.name}`, type: 'CALL', priority: 'HIGH', dueAt: i % 3 === 0 ? todayAt(3) : new Date(base.getTime() - 0.6 * D), leadId: lead.id }));
      }
    }

    if (l.target === 'NEGOTIATION' || l.target === 'WON') {
      const when = step(4);
      const visit = asUser(owner, step(1.5), () => scheduleVisit({ leadId: lead.id, projectId: s.projectIds[l.project], scheduledAt: when, pickupRequired: false, pickupAddress: '', notes: '' }));
      asUser(owner, new Date(when.getTime() + 2 * H), () => recordVisitOutcome(visit.id, { status: 'COMPLETED', interest: 'VERY_INTERESTED', feedback: 'Shortlisted a plot, asked for final price.', plotsShown: 'B-1, B-4, C-2' }));
      asUser(owner, step(5), () => logLeadActivity(lead.id, { type: 'MEETING', summary: 'Price negotiation at site office. Offered festive discount subject to approval.' }));
      if (l.target === 'NEGOTIATION') {
        const t = asUser(owner, step(5.2), () => createTask({ title: `Share revised quote with ${l.name.split(' ')[0]}`, type: 'DOCUMENTS', priority: 'HIGH', dueAt: i % 2 ? todayAt(4) : new Date(base.getTime() + 2 * D), leadId: lead.id }));
        if (i % 5 === 0) asUser(owner, step(6), () => completeTask(t.id, { outcome: 'Quote shared over email.' }));
      }
    }

    if (l.target === 'WON') asUser(owner, step(8), () => convertLead(lead.id, { createPortalLogin: false }));

    if (l.target === 'LOST') {
      if (i % 2 === 0) asUser(owner, step(1), () => logLeadActivity(lead.id, { type: 'CALL', summary: 'Called twice – no answer.' }));
      asUser(owner, step(6), () => markLeadLost(lead.id, { reason: l.lost!, remarks: l.req }));
    }
  });

  // ------------------------------------------------------------ referrals
  const referralIds: Record<string, string> = {};
  for (const r of REFERRALS) {
    const created = ago(r.daysAgo);
    const fromCustomer = typeof r.referrer === 'number';
    const res = asAdmin(created, () =>
      createReferral({
        referrerType: fromCustomer ? 'CUSTOMER' : 'EXTERNAL',
        referrerCustomerId: fromCustomer ? s.customerIds[r.referrer as number] : '',
        referrerName: fromCustomer ? '' : (r.referrer as { name: string }).name,
        referrerMobile: fromCustomer ? '' : (r.referrer as { mobile: string }).mobile,
        leadName: r.lead,
        leadMobile: mobile(),
        leadEmail: email(r.lead),
        interestedProjectId: s.projectIds[r.project],
        notes: fromCustomer ? 'Referred by an existing plot owner.' : 'Channel partner referral.',
      }),
    );
    referralIds[r.lead] = res.referral.id;
    const leadId = res.lead.id;
    const owner = res.lead.assignedBrokerId ? s.brokerUserIds[Object.keys(s.brokerIds).find((k) => s.brokerIds[k] === res.lead.assignedBrokerId)!] ?? s.adminId : s.adminId;
    const at = (days: number) => new Date(created.getTime() + days * D);
    if (r.target === 'PENDING') {
      asUser(owner, at(0.2), () => createTask({ title: `Call referral – ${r.lead}`, type: 'CALL', priority: 'HIGH', dueAt: todayAt(2), leadId }));
      continue;
    }
    asUser(owner, at(0.5), () => logLeadActivity(leadId, { type: 'CALL', summary: 'Introduced by referrer, keen to see the project.' }));
    const visitAt = r.target === 'VISIT' ? new Date(base.getTime() + 1 * D + 4 * H) : at(3);
    const visit = asUser(owner, at(1), () => scheduleVisit({ leadId, projectId: s.projectIds[r.project], scheduledAt: visitAt, pickupRequired: false, pickupAddress: '', notes: 'Referral – give priority.' }));
    if (r.target === 'VISIT') continue;
    asUser(owner, new Date(visitAt.getTime() + 2 * H), () => recordVisitOutcome(visit.id, { status: 'COMPLETED', interest: 'VERY_INTERESTED', feedback: 'Ready to book.', plotsShown: 'C-1, C-3' }));
    const conv = asUser(owner, at(6), () => convertLead(leadId, { createPortalLogin: false }));
    // Book a free plot and approve it – this is what converts the referral and earns the reward.
    const plot = read().plots.find((p) => p.projectId === s.projectIds[r.project] && p.status === 'AVAILABLE')!;
    const booking = asAdmin(at(7), () =>
      createBooking({ customerId: conv.customer.id, plotId: plot.id, brokerId: conv.customer.assignedBrokerId ?? s.brokerIds.rohan, bookingAmount: String(Math.round(plot.totalPricePaise / 100 / 10 / 10000) * 10000), bookingDate: at(7), remarks: 'Referral booking' }),
    );
    asAdmin(at(9), () => decideBooking(booking.id, { decision: 'APPROVED', remarks: 'Documents verified' }));
    if (r.target === 'APPROVED' || r.target === 'PAID') asAdmin(at(14), () => decideReferrals({ ids: [res.referral.id], decision: 'APPROVED', remarks: 'Booking amount received' }));
    if (r.target === 'PAID') asAdmin(at(20), () => payReferrals({ ids: [res.referral.id], payoutReference: `NEFT-REF-${String(Math.floor(rand() * 1e6)).padStart(6, '0')}` }));
  }

  // ------------------------------------------------------------ customer follow-ups & notes
  const d0 = read();
  const withOutstanding = d0.customers.filter((c) => d0.bookings.some((b) => b.customerId === c.id && b.status === 'APPROVED')).slice(0, 6);
  withOutstanding.forEach((c, i) => {
    asAdmin(ago(6 - i), () => logCustomerActivity(c.id, { type: 'CALL', summary: 'Reminded about next installment; customer confirmed transfer this week.' }));
    asAdmin(ago(5 - i * 0.5), () =>
      createTask({ title: `Installment reminder – ${c.fullName}`, type: 'PAYMENT_REMINDER', priority: i < 2 ? 'HIGH' : 'MEDIUM', dueAt: i === 0 ? new Date(base.getTime() - 1 * D) : i < 3 ? todayAt(2 + i) : new Date(base.getTime() + i * D), customerId: c.id }),
    );
  });

  // ------------------------------------------------------------ subscription history (Commercial, monthly since Nov 2025)
  mutate((d) => {
    const start = new Date('2025-11-01T00:00:00+05:30');
    let periodStart = start;
    for (;;) {
      const periodEnd = new Date(periodStart);
      periodEnd.setMonth(periodEnd.getMonth() + 1);
      const amount = planPrice('COMMERCIAL', 'MONTHLY');
      const gst = applyPct(amount, toPctUnits(String(GST_PCT)));
      d.invoices.unshift({
        id: uid(),
        number: nextCode(d, 'INV', 5),
        plan: 'COMMERCIAL',
        cycle: 'MONTHLY',
        description: periodStart.getTime() === start.getTime() ? 'Commercial plan · monthly (first month)' : 'Commercial plan · monthly renewal',
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        amountPaise: amount,
        gstPaise: gst,
        totalPaise: amount + gst,
        issuedAt: periodStart.toISOString(),
        status: 'PAID',
        paidAt: periodStart.toISOString(),
        paymentReference: `pay_${Math.floor(rand() * 1e12).toString(36).toUpperCase()}`,
      });
      if (periodEnd.getTime() > base.getTime()) {
        d.subscription = { plan: 'COMMERCIAL', cycle: 'MONTHLY', status: 'ACTIVE', startedAt: start.toISOString(), currentPeriodStart: periodStart.toISOString(), currentPeriodEnd: periodEnd.toISOString(), cancelAtPeriodEnd: false };
        break;
      }
      periodStart = periodEnd;
    }
  });
}
