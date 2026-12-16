// L3 reports: party ageing and VAT (SPEC.md §13.7, §13.8). Built with /new-report (twice).
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi, piBody, pvBody, rvBody, cnBody, dnBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
const tokens = {};
beforeEach(async () => {
  seed = await seedBase();
  for (const who of ['admin', 'accountant', 'clerk'])
    tokens[who] = (await login(app, `${who}@demo.test`)).token;
});
const api = (who = 'accountant', code = 'DXB') => as(app, tokens[who], seed.branches[code]._id);
const R = '/api/v1/reports';
const gulf = () => String(seed.parties['Gulf Star LLC']._id);

async function post(body, who = 'accountant', code = 'DXB') {
  const res = await api(who, code).post('/api/v1/vouchers').send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}
const cancel = (id) =>
  api().post(`/api/v1/vouchers/${id}/cancel`).send({ reason: 'Entered twice' }).expect(200);

describe('party ageing', () => {
  beforeEach(async () => {
    await post(siWorkedExample(seed, { date: '2026-06-20' })); // 10 days at 30 June → 0–30
    await post(simpleSi(seed, { partyId: String(seed.parties['Al Noor Trading']._id), date: '2026-05-15' })); // 46 → 31–60
    const april = await post(siWorkedExample(seed, { date: '2026-04-10' })); // 81 → 61–90
    await post(
      rvBody(seed, { date: '2026-04-20', allocations: [{ invoiceId: april.id, amount: '1000.00' }] }),
    );
    const feb = await post(siWorkedExample(seed, { date: '2026-02-01' })); // 149 → 90+
    // Paid after the as-of date: still open on 30 June.
    await post(
      rvBody(seed, {
        date: '2026-07-02',
        amount: '1566.83',
        allocations: [{ invoiceId: feb.id, amount: '1566.83' }],
      }),
    );
    await post(rvBody(seed, { date: '2026-06-01', amount: '200.00' })); // not allocated
    await post(cnBody(seed, { date: '2026-06-25' })); // 104.99 credit
    const wrong = await post(siWorkedExample(seed, { date: '2026-06-10' }));
    await cancel(wrong.id); // cancelled: not counted
    await post(siWorkedExample(seed, { date: '2026-07-05' })); // after the as-of date
    await post(simpleSi(seed, { date: '2026-06-29' })); // Gulf Star, 50.00, 1 day
    await post(simpleSi(seed, { date: '2026-06-15' }), 'admin', 'AUH'); // another branch
  });

  it('buckets each open invoice by age as of a date and ties to the ledger balance', async () => {
    const res = await api().get(`${R}/ageing?type=customer&asOf=2026-06-30`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ type: 'customer', asOf: '2026-06-30', allBranches: false });
    expect(res.body.rows).toEqual([
      {
        party: { id: String(seed.parties['Al Noor Trading']._id), name: 'Al Noor Trading' },
        days0to30: '1566.83',
        days31to60: '50.00',
        days61to90: '566.83',
        over90: '1566.83',
        unallocated: '304.99',
        balance: '3445.50',
      },
      {
        party: { id: gulf(), name: 'Gulf Star LLC' },
        days0to30: '50.00',
        days31to60: '0.00',
        days61to90: '0.00',
        over90: '0.00',
        unallocated: '0.00',
        balance: '50.00',
      },
    ]);
    expect(res.body.totals).toEqual({
      days0to30: '1616.83',
      days31to60: '50.00',
      days61to90: '566.83',
      over90: '1566.83',
      unallocated: '304.99',
      balance: '3495.50',
    });

    // The balance agrees with the party statement on the same date.
    const st = await api().get(`${R}/statement?partyId=${seed.parties['Al Noor Trading']._id}&to=2026-06-30`);
    expect(st.body.closing).toBe('3445.50');
  });

  it('a later as-of date sees the later receipt', async () => {
    const res = await api().get(`${R}/ageing?type=customer&asOf=2026-07-10`);
    const alNoor = res.body.rows.find((r) => r.party.name === 'Al Noor Trading');
    // The February invoice was paid on 2 July; the April one (566.83 left) is now 91 days old.
    expect(alNoor.over90).toBe('566.83');
    expect(alNoor.days61to90).toBe('0.00');
    expect(alNoor.days0to30).toBe('3133.66'); // the 20 June and 5 July invoices
  });

  it('suppliers: an unallocated payment shows as a credit', async () => {
    await post(piBody(seed, { date: '2026-06-01' })); // 5,250.00
    await post(pvBody(seed, { date: '2026-06-10' })); // 2,500.00
    const res = await api().get(`${R}/ageing?type=supplier&asOf=2026-06-30`);
    expect(res.body.rows).toEqual([
      expect.objectContaining({
        party: expect.objectContaining({ name: 'Emirates Supplies' }),
        days0to30: '5250.00',
        unallocated: '2500.00',
        balance: '2750.00',
      }),
    ]);
  });

  it('all branches: per-branch totals plus the combined report; needs report.allBranches', async () => {
    expect((await api().get(`${R}/ageing?type=customer&allBranches=true`)).status).toBe(403);
    const res = await api('admin').get(`${R}/ageing?type=customer&asOf=2026-06-30&allBranches=true`);
    expect(res.body.totals.balance).toBe('3545.50');
    expect(res.body.byBranch.map((b) => [b.branch.code, b.totals.balance])).toEqual([
      ['AUH', '50.00'],
      ['DXB', '3495.50'],
      ['SHJ', '0.00'],
    ]);
  });

  it('exports CSV, and a Clerk cannot see it', async () => {
    const csv = await api().get(`${R}/ageing?type=customer&asOf=2026-06-30&format=csv`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('Party,0-30 days,31-60 days,61-90 days,90+ days,Unallocated credits,Balance');
    expect(lines[1]).toBe('Al Noor Trading,1566.83,50.00,566.83,1566.83,304.99,3445.50');
    expect(lines.at(-1)).toBe('Total,1616.83,50.00,566.83,1566.83,304.99,3495.50');
    expect((await api('clerk').get(`${R}/ageing?type=customer`)).status).toBe(403);
    expect((await api().get(`${R}/ageing?type=both`)).status).toBe(400);
  });
});

describe('VAT report', () => {
  beforeEach(async () => {
    await post(siWorkedExample(seed, { date: '2026-02-10' })); // before the range
    await post(siWorkedExample(seed, { date: '2026-03-15' })); // net 1,492.22, VAT 74.61
    await post(simpleSi(seed, { date: '2026-03-16' })); // zero rated: net 50.00, VAT 0
    await post(cnBody(seed, { date: '2026-03-25' })); // net 99.99, VAT 5.00
    await post(piBody(seed, { date: '2026-03-10' })); // net 5,000.00, VAT 250.00
    await post(siWorkedExample(seed, { date: '2026-04-05' }));
    await post(dnBody(seed, { date: '2026-04-06' })); // net 200.00, VAT 10.00
    const wrong = await post(siWorkedExample(seed, { date: '2026-04-07' }));
    await cancel(wrong.id);
    await post(siWorkedExample(seed, { date: '2026-04-08' }), 'admin', 'AUH');
  });

  it('gives output VAT, input VAT and net payable per month, returns netted off', async () => {
    const res = await api().get(`${R}/vat?from=2026-03-01&to=2026-04-30`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.months).toEqual([
      {
        month: '2026-03',
        taxableSales: '1442.23',
        outputVat: '69.61',
        taxablePurchases: '5000.00',
        inputVat: '250.00',
        netPayable: '-180.39',
      },
      {
        month: '2026-04',
        taxableSales: '1492.22',
        outputVat: '74.61',
        taxablePurchases: '-200.00',
        inputVat: '-10.00',
        netPayable: '84.61',
      },
    ]);
    expect(res.body.totals).toEqual({
      taxableSales: '2934.45',
      outputVat: '144.22',
      taxablePurchases: '4800.00',
      inputVat: '240.00',
      netPayable: '-95.78',
    });
  });

  it('agrees with the VAT account balances in the trial balance', async () => {
    const vat = (await api().get(`${R}/vat?from=2026-01-01&to=2026-12-31`)).body;
    const tb = (await api().get(`${R}/trial-balance?asOf=2026-12-31`)).body;
    const row = (code) => tb.rows.find((r) => r.account.code === code);
    expect(row('2100').credit).toBe(vat.totals.outputVat); // VAT Output
    expect(row('1200').debit).toBe(vat.totals.inputVat); // VAT Input
  });

  it('all branches, CSV export, and permissions', async () => {
    const all = await api('admin').get(`${R}/vat?from=2026-03-01&to=2026-04-30&allBranches=true`);
    expect(all.body.totals.outputVat).toBe('218.83'); // + 74.61 from AUH
    expect(all.body.byBranch.find((b) => b.branch.code === 'AUH').totals.outputVat).toBe('74.61');

    const csv = await api().get(`${R}/vat?from=2026-03-01&to=2026-04-30&format=csv`);
    const lines = csv.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('Month,Taxable sales,Output VAT,Taxable purchases,Input VAT,Net payable');
    expect(lines.at(-1)).toBe('Total,2934.45,144.22,4800.00,240.00,-95.78');

    expect((await api('clerk').get(`${R}/vat`)).status).toBe(403);
    expect((await api().get(`${R}/vat?from=2026-05-01&to=2026-04-01`)).status).toBe(400);
  });
});
