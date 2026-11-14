/**
 * Demo data. Instead of inserting finished rows, the seed replays ~12 months of
 * business activity through the real service functions, so every commission,
 * plot status and promotion is produced by the same rules the app uses.
 */
import { multiplyArea } from '@/lib/money';
import { mutate, now, read, registerSeed, uid, withClock } from './db';
import { runAs } from './session';
import { createBooking, decideBooking, cancelBooking } from './services/bookings';
import { createBroker } from './services/brokers';
import { decideCommissions, payCommissions, publishCommissionConfig } from './services/commissions';
import { createCustomer, updateKyc } from './services/customers';
import { createProject } from './services/projects';
import { savePromotionRule } from './services/promotions';
import { recordTransaction, verifyTransaction } from './services/transactions';
import type { Plot } from './types';
import { seedCrm } from './seed-crm';

const TODAY = new Date('2026-11-13T10:30:00+05:30');

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261113);
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const at = (iso: string) => new Date(`${iso}T11:00:00+05:30`);
const rupees = (paise: number, roundTo = 1000) => String(Math.round(paise / 100 / roundTo) * roundTo);

interface Ev {
  at: Date;
  seq: number;
  run: () => void;
}
let seq = 0;
const events: Ev[] = [];
const schedule = (when: Date, run: () => void) => {
  if (when.getTime() <= TODAY.getTime()) events.push({ at: when, seq: seq++, run });
};

const PROJECTS = [
  { name: 'Green Valley Enclave', location: 'Wardha Road, Nagpur', area: '385000', rate: 2400, plots: 48, cols: 8, desc: 'NMRDA-sanctioned gated layout with 30 ft internal roads, clubhouse and landscaped garden, 6 km from Samruddhi Mahamarg.' },
  { name: 'Sai Shraddha Nagar', location: 'Hingna MIDC Road, Nagpur', area: '262000', rate: 1850, plots: 40, cols: 8, desc: 'Affordable residential plots near Hingna MIDC with underground drainage, street lighting and 24Ã—7 water supply.' },
  { name: 'Riverside Meadows', location: 'Hinjewadi Phase 3, Pune', area: '214000', rate: 4200, plots: 32, cols: 8, desc: 'Premium NA plots along the Mula river belt, minutes from the Rajiv Gandhi Infotech Park.' },
  { name: 'Shivneri Heights', location: 'Gangapur Road, Nashik', area: '168000', rate: 2950, plots: 24, cols: 6, desc: 'Hill-view bungalow plots with compound wall, CCTV-secured entry and childrenâ€™s play area.' },
  { name: 'Orchid County', location: 'Beed Bypass, Chhatrapati Sambhajinagar', area: '150000', rate: 1650, plots: 16, cols: 8, desc: 'Upcoming township â€“ layout approval in progress. Pre-launch inventory only.' },
];

const BROKERS: { key: string; name: string; mobile: string; level: 'P1' | 'P2' | 'P3'; sponsor?: string; role?: 'ASSISTANT'; joined: string; email?: string }[] = [
  { key: 'rajesh', name: 'Rajesh Deshmukh', mobile: '9822014567', level: 'P3', joined: '2025-11-03' },
  { key: 'sunita', name: 'Sunita Patil', mobile: '9850123498', level: 'P3', joined: '2025-11-03' },
  { key: 'amit', name: 'Amit Kulkarni', mobile: '9890456712', level: 'P2', sponsor: 'rajesh', joined: '2025-11-10', email: 'amit.kulkarni@estatepro.in' },
  { key: 'neha', name: 'Neha Joshi', mobile: '9765012345', level: 'P2', sponsor: 'rajesh', joined: '2025-11-12' },
  { key: 'vikram', name: 'Vikram Chavan', mobile: '9923456781', level: 'P2', sponsor: 'sunita', joined: '2025-11-15' },
  { key: 'rohan', name: 'Rohan Pawar', mobile: '9579012346', level: 'P1', sponsor: 'amit', joined: '2025-12-01' },
  { key: 'sneha', name: 'Sneha Gaikwad', mobile: '9604123457', level: 'P1', sponsor: 'amit', joined: '2025-12-05' },
  { key: 'pooja', name: 'Pooja Shinde', mobile: '9881234560', level: 'P1', sponsor: 'amit', joined: '2026-01-08' },
  { key: 'kiran', name: 'Kiran Jadhav', mobile: '9767234561', level: 'P1', sponsor: 'neha', joined: '2025-12-10' },
  { key: 'swapnil', name: 'Swapnil More', mobile: '8975123462', level: 'P1', sponsor: 'neha', joined: '2026-02-02' },
  { key: 'anjali', name: 'Anjali Bhosale', mobile: '9112345673', level: 'P1', sponsor: 'vikram', joined: '2025-12-15' },
  { key: 'manoj', name: 'Manoj Thakur', mobile: '9325123464', level: 'P1', sponsor: 'vikram', joined: '2026-01-20' },
  { key: 'prakash', name: 'Prakash Wagh', mobile: '7798123465', level: 'P1', sponsor: 'vikram', joined: '2026-03-01' },
  { key: 'akash', name: 'Akash Naik', mobile: '8806123466', level: 'P1', sponsor: 'rohan', joined: '2026-04-11' },
  { key: 'tejas', name: 'Tejas Kale', mobile: '9284123467', level: 'P1', sponsor: 'rohan', joined: '2026-05-06' },
  { key: 'komal', name: 'Komal Raut', mobile: '9405123468', level: 'P1', sponsor: 'amit', role: 'ASSISTANT', joined: '2026-02-15' },
  { key: 'sagar', name: 'Sagar Mane', mobile: '9011123469', level: 'P1', sponsor: 'sunita', role: 'ASSISTANT', joined: '2026-03-10' },
];

const CUSTOMERS: [string, string, string][] = [
  ['Priya Sharma', '9823011122', 'Flat 302, Laxmi Residency, Dharampeth, Nagpur 440010'],
  ['Arvind Mehta', '9822033344', '14 Shankar Nagar, Nagpur 440010'],
  ['Kavita Nair', '9860055566', 'B-9 Sector 21, Kharghar, Navi Mumbai 410210'],
  ['Sandeep Agrawal', '9881077788', '52 Gandhibagh, Nagpur 440002'],
  ['Meera Iyer', '9765099900', 'A-704 Kumar Pebble Park, Hadapsar, Pune 411028'],
  ['Rahul Verma', '9970112233', '23 Ganga Nagar, Wardha 442001'],
  ['Deepa Kulkarni', '9921334455', 'Plot 8, Trimurti Nagar, Nagpur 440022'],
  ['Mohammed Shaikh', '9890556677', 'Mominpura, Nagpur 440018'],
  ['Anita Deshpande', '9850778899', '11 Prabhat Road, Erandwane, Pune 411004'],
  ['Suresh Yadav', '9011990011', 'Kamptee Road, Nagpur 440026'],
  ['Lata Wankhede', '8888112233', 'Ward No. 4, Hingna, Nagpur 441110'],
  ['Nikhil Bansal', '9373334455', 'C-12 Civil Lines, Nagpur 440001'],
  ['Shreya Kapoor', '9619556677', '402 Sea Breeze, Bandra West, Mumbai 400050'],
  ['Ganesh Bhagat', '9422778899', 'Panchavati, Nashik 422003'],
  ['Farhan Qureshi', '9545990011', 'Wanowrie, Pune 411040'],
  ['Pallavi Rane', '9763112244', 'College Road, Nashik 422005'],
  ['Harish Chandak', '9326334466', 'Ramdaspeth, Nagpur 440010'],
  ['Asha Meshram', '7709556688', 'Indora Square, Nagpur 440014'],
  ['Vivek Malhotra', '9158778800', 'Baner, Pune 411045'],
  ['Rupali Sawant', '9284990022', 'Kothrud, Pune 411038'],
  ['Prashant Dhole', '9970223355', 'Manish Nagar, Nagpur 440015'],
  ['Neelam Gupta', '9823445577', 'Sadar, Nagpur 440001'],
  ['Omkar Patwardhan', '9881667799', 'Indira Nagar, Nashik 422009'],
  ['Sanjana Reddy', '9100889911', 'Wakad, Pune 411057'],
  ['Yogesh Bawane', '9763001133', 'Pratap Nagar, Nagpur 440022'],
  ['Kirti Lokhande', '9604223344', 'Gangapur Road, Nashik 422013'],
  ['Abhishek Tiwari', '9325445566', 'Besa, Nagpur 440037'],
  ['Madhuri Jog', '8806667788', 'Aundh, Pune 411007'],
  ['Rakesh Soni', '9545889900', 'Itwari, Nagpur 440002'],
  ['Snehal Ghodke', '9881001122', 'CIDCO, Chhatrapati Sambhajinagar 431003'],
];

const SELLERS = ['amit', 'rohan', 'sneha', 'pooja', 'neha', 'kiran', 'swapnil', 'vikram', 'anjali', 'manoj', 'prakash', 'rajesh', 'sunita', 'akash', 'tejas', 'amit', 'rohan', 'sneha', 'anjali', 'kiran'];
const METHODS = ['BANK_TRANSFER', 'UPI', 'CHEQUE', 'BANK_TRANSFER', 'DEMAND_DRAFT', 'BANK_TRANSFER'] as const;

function seed() {
  const adminId = uid();
  mutate((d) => {
    d.users.push({ id: adminId, email: 'admin@estatepro.in', name: 'System Administrator', role: 'SUPER_ADMIN', isActive: true });
    d.settings = {
      companyName: 'EstatePro Realty Pvt. Ltd.',
      companyAddress: '5th Floor, Shriram Tower, Kingsway, Sadar, Nagpur 440001',
      companyPhone: '0712-2551234',
      companyEmail: 'accounts@estatepro.in',
      gstin: '27AAHCE1234F1Z5',
      receiptPrefix: 'RCPT',
      bookingHoldDays: 15,
    };
  });

  const asAdmin = <T,>(fn: () => T) => runAs(adminId, fn);
  const projectIds: string[] = [];
  const brokerIds: Record<string, string> = {};
  const brokerUserIds: Record<string, string> = {};
  const customerIds: string[] = [];

  // --- Setup (Nov 2025)
  schedule(at('2025-11-01'), () =>
    asAdmin(() => {
      PROJECTS.forEach((p, i) => {
        const pr = createProject({ name: p.name, location: p.location, description: p.desc, totalLandArea: p.area, status: i === 4 ? 'PLANNING' : 'ACTIVE' });
        projectIds.push(pr.id);
        mutate((d) => {
          const proj = d.projects.find((x) => x.id === pr.id)!;
          proj.layoutCols = p.cols;
          const areas = [1000, 1200, 1250, 1500, 1500, 1800, 2000, 2400];
          for (let n = 0; n < p.plots; n++) {
            const area = areas[Math.floor(rand() * areas.length)]!;
            const corner = n % p.cols === 0 || n % p.cols === p.cols - 1;
            const rate = (p.rate + (corner ? 150 : 0)) * 100;
            const plot: Plot = {
              id: uid(),
              projectId: pr.id,
              plotNumber: `${String.fromCharCode(65 + Math.floor(n / p.cols))}-${(n % p.cols) + 1}`,
              areaSqFt: area,
              pricePerSqFtPaise: rate,
              totalPricePaise: multiplyArea(area, rate),
              status: i === 4 && n >= 12 ? 'BLOCKED' : 'AVAILABLE',
              facing: pick(['East', 'West', 'North', 'South', 'North-East']),
              notes: corner ? 'Corner plot â€“ premium of â‚¹150 / sq ft applied.' : undefined,
              layoutRow: Math.floor(n / p.cols),
              layoutCol: n % p.cols,
              createdAt: now(),
              updatedAt: now(),
            };
            d.plots.push(plot);
          }
          d.documents.push(
            { id: uid(), entityType: 'PROJECT', entityId: pr.id, fileName: `${p.name.replace(/\s+/g, '_')}_Layout_Plan.pdf`, mimeType: 'application/pdf', sizeBytes: 2_485_000, category: 'Layout plan', uploadedAt: now(), uploadedBy: 'System Administrator' },
            { id: uid(), entityType: 'PROJECT', entityId: pr.id, fileName: 'NA_Order_Collector.pdf', mimeType: 'application/pdf', sizeBytes: 912_000, category: 'Approval', uploadedAt: now(), uploadedBy: 'System Administrator' },
          );
        });
      });
      publishCommissionConfig({
        name: 'Launch policy FY 2025-26',
        base: 'VERIFIED_RECEIVED_AMOUNT',
        approvalRequired: true,
        uplineEnabled: true,
        uplineDepth: 2,
        requireApprovedBooking: true,
        requireKycVerified: true,
        requireActiveBroker: true,
        notes: 'Commission on each verified receipt. Upline override for P2/P3 up to two generations.',
        rates: [
          { level: 'P1', directPercent: '2', uplinePercent: '0' },
          { level: 'P2', directPercent: '2.5', uplinePercent: '0.5' },
          { level: 'P3', directPercent: '3', uplinePercent: '0.75' },
        ],
      });
      savePromotionRule({ targetLevel: 'P2', personalSalesTarget: '4000000', teamSalesTarget: '1500000', minTeamMembers: 2, minQualifyingTransactions: 5, requiresApproval: false, isActive: true });
      savePromotionRule({ targetLevel: 'P3', personalSalesTarget: '15000000', teamSalesTarget: '25000000', minTeamMembers: 3, minQualifyingTransactions: 14, requiresApproval: true, isActive: true });
    }),
  );

  // --- Brokers
  for (const b of BROKERS) {
    schedule(at(b.joined), () =>
      asAdmin(() => {
        const first = b.name.split(' ')[0]!.toLowerCase();
        const last = b.name.split(' ')[1]!.toLowerCase();
        const created = createBroker({
          fullName: b.name,
          mobile: b.mobile,
          email: b.email ?? `${first}.${last}@estatepro.in`,
          role: b.role ?? 'BROKER',
          level: b.level,
          sponsorId: b.sponsor ? brokerIds[b.sponsor] : undefined,
          joiningDate: at(b.joined),
          address: pick(['Dharampeth, Nagpur', 'Sitabuldi, Nagpur', 'Shivaji Nagar, Pune', 'College Road, Nashik', 'Manish Nagar, Nagpur']),
        });
        brokerIds[b.key] = created.id;
        brokerUserIds[b.key] = read().users.find((u) => u.brokerId === created.id)!.id;
      }),
    );
  }

  // --- Customers & bookings
  const start = at('2025-12-04');
  const regDateOf = (i: number) => addDays(start, Math.floor(i * 11.2));
  CUSTOMERS.forEach(([name, mobile, address], i) => {
    const regDate = regDateOf(i);
    const sellerKey = i === 0 ? 'amit' : SELLERS[i % SELLERS.length]!;
    schedule(regDate, () => {
      const email = `${name.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.')}@example.in`;
      const sellerJoined = BROKERS.find((b) => b.key === sellerKey)!.joined;
      const brokerKey = new Date(sellerJoined) <= regDate ? sellerKey : 'amit';
      const input = { fullName: name, mobile, email, address, panNumber: `${'ABCDE'.split('').map(() => String.fromCharCode(65 + Math.floor(rand() * 26))).join('')}${1000 + i}${String.fromCharCode(65 + (i % 26))}`, createPortalLogin: i < 6 };
      const cu = i % 3 === 1 ? runAs(brokerUserIds[brokerKey]!, () => createCustomer(input)) : asAdmin(() => createCustomer({ ...input, assignedBrokerId: brokerIds[brokerKey] }));
      customerIds[i] = cu.id;
    });
    const recent = regDate > addDays(TODAY, -6);
    schedule(addDays(regDate, 2), () =>
      asAdmin(() => {
        if (recent) return;
        updateKyc(customerIds[i]!, { kycStatus: i === 21 ? 'REJECTED' : 'VERIFIED', remarks: i === 21 ? 'PAN name mismatch â€“ resubmission requested' : 'Aadhaar & PAN verified' });
      }),
    );
  });

  // 38 bookings spread across the year
  const N = 38;
  for (let k = 0; k < N; k++) {
    const custIndex = k < CUSTOMERS.length ? k : (k * 7) % 12;
    // First booking a few days after registration; repeat buyers book again later in the year.
    // The last three are fresh bookings still awaiting admin approval.
    const bookingDate =
      k >= N - 3
        ? addDays(TODAY, -(N - k) - 0.2)
        : k < CUSTOMERS.length
          ? addDays(regDateOf(k), 3 + Math.floor(rand() * 5))
          : addDays(at('2026-03-02'), (k - CUSTOMERS.length) * 29);
    if (bookingDate > TODAY) continue;
    const state = { bookingId: '', price: 0 };
    const projectWeights = [0, 0, 0, 1, 1, 2, 2, 3, 0, 1];
    schedule(bookingDate, () => {
      const cid = customerIds[custIndex];
      if (!cid) return;
      const d = read();
      const cu = d.customers.find((c) => c.id === cid)!;
      const pidx = k === 0 ? 0 : projectWeights[Math.floor(rand() * projectWeights.length)]!;
      const free = d.plots.filter((p) => p.projectId === projectIds[pidx] && p.status === 'AVAILABLE');
      const plot = pick(free);
      const bookingAmount = rupees(plot.totalPricePaise * 0.1, 10000);
      const b = asAdmin(() =>
        createBooking({ customerId: cid, plotId: plot.id, brokerId: cu.assignedBrokerId, bookingAmount, bookingDate, remarks: k % 5 === 0 ? 'Customer requested registry by March.' : undefined }),
      );
      state.bookingId = b.id;
      state.price = plot.totalPricePaise;
      const t = asAdmin(() =>
        recordTransaction({ bookingId: b.id, type: 'BOOKING_PAYMENT', amount: bookingAmount, paymentMethod: pick([...METHODS]), paymentReference: `UTR${Math.floor(rand() * 1e10)}`, transactionDate: bookingDate, remarks: 'Booking token amount' }),
      );
      if (addDays(bookingDate, 1) <= addDays(TODAY, -2)) schedule(addDays(bookingDate, 1), () => asAdmin(() => verifyTransaction(t.id, { decision: 'VERIFIED' })));
    });

    const daysAgo = (TODAY.getTime() - bookingDate.getTime()) / 86_400_000;
    if (daysAgo < 5) continue; // remains PENDING for admin approval
    if (k === 9) {
      schedule(addDays(bookingDate, 2), () => asAdmin(() => decideBooking(state.bookingId, { decision: 'REJECTED', remarks: 'Customer documents incomplete; token to be refunded.' })));
      schedule(addDays(bookingDate, 4), () =>
        asAdmin(() => {
          const r = read().bookings.find((b) => b.id === state.bookingId)!;
          const t = recordTransaction({ bookingId: r.id, type: 'REFUND', amount: rupees(r.bookingAmountPaise, 1), paymentMethod: 'BANK_TRANSFER', paymentReference: `RFND${Math.floor(rand() * 1e8)}`, transactionDate: addDays(bookingDate, 4), remarks: 'Token refund after rejection' });
          verifyTransaction(t.id, { decision: 'VERIFIED' });
        }),
      );
      continue;
    }
    schedule(addDays(bookingDate, 2), () => asAdmin(() => decideBooking(state.bookingId, { decision: 'APPROVED', remarks: 'Documents verified' })));

    // Installments
    const installments = 1 + Math.floor(rand() * 3);
    const cancelAfter = k === 17 ? 2 : -1;
    for (let n = 1; n <= installments; n++) {
      const payDate = addDays(bookingDate, n * (25 + Math.floor(rand() * 20)));
      if (payDate > TODAY) break;
      schedule(payDate, () =>
        asAdmin(() => {
          const d = read();
          const bk = d.bookings.find((b) => b.id === state.bookingId);
          if (!bk || bk.status !== 'APPROVED') return;
          const paid = d.transactions.filter((t) => t.bookingId === bk.id && t.verificationStatus !== 'REJECTED' && t.type !== 'REFUND').reduce((s, t) => s + t.amountPaise, 0);
          const remaining = bk.plotPricePaise - paid;
          if (remaining <= 0) return;
          const last = n === installments && rand() < 0.75;
          const amountPaise = last ? remaining : Math.min(remaining, Math.round((remaining / (installments - n + 1.5)) / 100000) * 100000);
          if (amountPaise <= 0) return;
          const t = recordTransaction({
            bookingId: bk.id,
            type: last ? 'FULL_PAYMENT' : 'PARTIAL_PAYMENT',
            amount: (amountPaise / 100).toFixed(2),
            paymentMethod: pick([...METHODS]),
            paymentReference: `${pick(['UTR', 'CHQ', 'NEFT', 'IMPS'])}${Math.floor(rand() * 1e10)}`,
            transactionDate: payDate,
            remarks: last ? 'Final settlement before registry' : `Installment ${n}`,
          });
          const verifyOn = addDays(payDate, 2);
          if (verifyOn <= addDays(TODAY, -1) && !(k === 33 && n === installments)) schedule(verifyOn, () => asAdmin(() => verifyTransaction(t.id, { decision: k === 26 && n === 1 ? 'REJECTED' : 'VERIFIED', remarks: k === 26 && n === 1 ? 'Cheque bounced' : undefined })));
        }),
      );
      if (n === cancelAfter) {
        const cancelDate = addDays(payDate, 20);
        schedule(cancelDate, () =>
          asAdmin(() => {
            const r = cancelBooking(state.bookingId, { reason: 'Customer withdrew due to job relocation.' });
            if (r.refundableAmountPaise > 0) {
              const t = recordTransaction({ bookingId: state.bookingId, type: 'REFUND', amount: (r.refundableAmountPaise / 100).toFixed(2), paymentMethod: 'BANK_TRANSFER', paymentReference: `RFND${Math.floor(rand() * 1e8)}`, transactionDate: addDays(cancelDate, 3), remarks: 'Refund after cancellation (as per agreement)' });
              schedule(addDays(cancelDate, 5), () => asAdmin(() => verifyTransaction(t.id, { decision: 'VERIFIED' })));
            }
          }),
        );
        break;
      }
    }
  }

  // --- Commission policy revision (mid-year). Historical records keep v1.
  schedule(at('2026-07-01'), () =>
    asAdmin(() =>
      publishCommissionConfig({
        name: 'Revised policy FY 2026-27',
        base: 'VERIFIED_RECEIVED_AMOUNT',
        approvalRequired: true,
        uplineEnabled: true,
        uplineDepth: 2,
        requireApprovedBooking: true,
        requireKycVerified: true,
        requireActiveBroker: true,
        notes: 'Board resolution dated 24-Jun-2026: higher P2/P3 rates to reward team building.',
        rates: [
          { level: 'P1', directPercent: '2', uplinePercent: '0' },
          { level: 'P2', directPercent: '2.75', uplinePercent: '0.5' },
          { level: 'P3', directPercent: '3.25', uplinePercent: '1' },
        ],
      }),
    ),
  );

  // --- Monthly commission approval and payout run (5th & 10th of every month)
  for (let m = 0; m < 12; m++) {
    const approveDay = new Date(2025, 11 + m, 5, 12);
    const payDay = new Date(2025, 11 + m, 10, 12);
    schedule(approveDay, () =>
      asAdmin(() => {
        const cutoff = addDays(approveDay, -7).toISOString();
        const ids = read().commissions.filter((c) => c.approvalStatus === 'PENDING' && c.createdAt < cutoff).map((c) => c.id);
        if (ids.length) decideCommissions({ ids, decision: 'APPROVED', remarks: 'Monthly approval run' });
      }),
    );
    schedule(payDay, () =>
      asAdmin(() => {
        const cutoff = addDays(payDay, -20).toISOString();
        const ids = read().commissions.filter((c) => c.approvalStatus === 'APPROVED' && c.paymentStatus === 'UNPAID' && c.createdAt < cutoff).map((c) => c.id);
        if (ids.length) payCommissions({ ids, payoutReference: `NEFT-EP-${payDay.getFullYear()}${String(payDay.getMonth() + 1).padStart(2, '0')}`, paidDate: payDay });
      }),
    );
  }

  // --- Execute chronologically. Events may schedule follow-up events.
  while (events.length) {
    events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.seq - b.seq);
    const ev = events.shift()!;
    withClock(ev.at, ev.run);
  }

  // Housekeeping: older notifications read, deactivate one broker for demo.
  withClock(addDays(TODAY, -3), () =>
    mutate((d) => {
      const cutoff = addDays(TODAY, -10).toISOString();
      d.notifications.forEach((n) => (n.read = n.createdAt < cutoff));
      const manoj = d.brokers.find((b) => b.id === brokerIds.manoj);
      if (manoj) {
        manoj.isActive = false;
        const u = d.users.find((x) => x.brokerId === manoj.id);
        if (u) u.isActive = false;
      }
      d.auditLogs.unshift({ id: uid(), at: now(), actorId: adminId, actorName: 'System Administrator', action: 'BROKER_DEACTIVATED', entityType: 'Broker', entityId: brokerIds.manoj, summary: 'Manoj Thakur deactivated â€“ on extended leave.', financial: false });
    }),
  );

  // --- CRM pipeline, follow-ups, site visits, referrals and subscription history.
  seedCrm({ adminId, brokerIds, brokerUserIds, projectIds, customerIds, rand, today: TODAY });
}

registerSeed(seed);
export const SEED_TODAY = TODAY;
