// Reports from ledger aggregation (SPEC.md §13; T11)
import { describe, it, expect, beforeEach } from 'vitest';
import ExcelJS from 'exceljs';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi, piBody, rvBody, cnBody, dnBody, jvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { seedSampleVouchers } from '../seed/sampleVouchers.js';
import { Account } from '../src/models/index.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
const tokens = {};
beforeEach(async () => {
  seed = await seedBase();
  for (const who of ['admin', 'accountant', 'clerk', 'viewer']) {
    tokens[who] = (await login(app, `${who}@demo.test`)).token;
  }
});
const api = (who = 'accountant', code = 'DXB') => as(app, tokens[who], seed.branches[code]._id);
const R = '/api/v1/reports';
const alNoor = () => String(seed.parties['Al Noor Trading']._id);

async function post(body, who = 'accountant', code = 'DXB') {
  const res = await api(who, code).post('/api/v1/vouchers').send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

/** "1,234.50" style is never used in the API: amounts are plain decimal strings. Signed cents from a balance + side. */
const signed = (amount, side) => {
  const cents = Math.round(Number(amount) * 100);
  return side === 'Cr' ? -cents : cents;
};
const cents = (s) => Math.round(Number(s) * 100);

const binary = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('T11: party statement', () => {
  beforeEach(async () => {
    // 3 vouchers before `from`, 4 inside the range.
    await post(simpleSi(seed, { partyId: alNoor(), date: '2026-02-01' })); // 50.00
    await post(siWorkedExample(seed, { date: '2026-02-05' })); // 1,566.83
    await post(rvBody(seed, { date: '2026-02-10', amount: '600.00' }));
    await post(siWorkedExample(seed, { date: '2026-03-02' })); // 1,566.83
    await post(rvBody(seed, { date: '2026-03-05', amount: '1000.00' }));
    await post(cnBody(seed, { date: '2026-03-10' })); // 104.99
    await post(simpleSi(seed, { partyId: alNoor(), date: '2026-03-20' })); // 50.00
    // Outside the range on the other side, and another party: must not show.
    await post(simpleSi(seed, { partyId: alNoor(), date: '2026-04-02' }));
    await post(simpleSi(seed, { date: '2026-03-15' }));
  });

  it('opening + Σ(dr − cr) = closing, with running balances', async () => {
    const res = await api().get(`${R}/statement?partyId=${alNoor()}&from=2026-03-01&to=2026-03-31`);
    expect(res.status).toBe(200);
    const s = res.body;
    expect(s.subject).toMatchObject({ type: 'party', name: 'Al Noor Trading' });
    expect(s.opening).toBe('1016.83'); // 50 + 1566.83 − 600
    expect(s.openingSide).toBe('Dr');
    expect(s.total).toBe(4);
    expect(s.rows.map((r) => r.voucherType)).toEqual(['SI', 'RV', 'CN', 'SI']);
    expect(s.totals).toEqual({ debit: '1616.83', credit: '1104.99' });
    expect(s.closing).toBe('1528.67'); // 1016.83 + 1616.83 − 1104.99
    expect(s.closingSide).toBe('Dr');

    let bal = signed(s.opening, s.openingSide);
    for (const r of s.rows) {
      bal += cents(r.debit) - cents(r.credit);
      expect(signed(r.balance, r.balanceSide)).toBe(bal);
    }
    expect(bal).toBe(signed(s.closing, s.closingSide));
  });

  it('page 2 continues the running balance from page 1; totals cover the whole range', async () => {
    const q = `${R}/statement?partyId=${alNoor()}&from=2026-03-01&to=2026-03-31&limit=2`;
    const p1 = (await api().get(`${q}&page=1`)).body;
    const p2 = (await api().get(`${q}&page=2`)).body;
    expect(p1.rows).toHaveLength(2);
    expect(p2.rows).toHaveLength(2);
    const last1 = p1.rows[1];
    const first2 = p2.rows[0];
    expect(signed(first2.balance, first2.balanceSide)).toBe(
      signed(last1.balance, last1.balanceSide) + cents(first2.debit) - cents(first2.credit),
    );
    expect(p2.closing).toBe(p1.closing);
    expect(p2.totals).toEqual(p1.totals);
  });

  it('an account statement works the same way, and needs exactly one of accountId / partyId', async () => {
    const bank = String(seed.accounts.BANK._id);
    const res = await api().get(`${R}/statement?accountId=${bank}&from=2026-03-01&to=2026-03-31`);
    expect(res.status).toBe(200);
    expect(res.body.subject).toMatchObject({ type: 'account', code: '1010' });
    expect(res.body.opening).toBe('600.00');
    expect(res.body.closing).toBe('1600.00');

    expect((await api().get(`${R}/statement?from=2026-03-01`)).status).toBe(400);
    expect((await api().get(`${R}/statement?accountId=${bank}&partyId=${alNoor()}`)).status).toBe(400);
    expect((await api().get(`${R}/statement?accountId=${bank}&from=2026-04-01&to=2026-03-01`)).status).toBe(
      400,
    );
  });

  it('a cancelled voucher nets to zero', async () => {
    const before = (await api().get(`${R}/statement?partyId=${alNoor()}&from=2026-03-01&to=2026-12-31`)).body;
    const si = await post(siWorkedExample(seed, { date: '2026-03-25' }));
    await api().post(`/api/v1/vouchers/${si.id}/cancel`).send({ reason: 'Entered twice' });
    const after = (await api().get(`${R}/statement?partyId=${alNoor()}&from=2026-03-01&to=2026-12-31`)).body;
    expect(after.closing).toBe(before.closing);
    expect(after.total).toBe(before.total + 2); // the original row and its reversal are both shown
  });
});

describe('trial balance', () => {
  it('balances on the sample data, sorted by code, nets each account', async () => {
    await seedSampleVouchers(seed);
    const res = await api().get(`${R}/trial-balance?asOf=2026-12-31`);
    expect(res.status).toBe(200);
    const tb = res.body;
    expect(tb.balanced).toBe(true);
    expect(tb.totals.debit).toBe(tb.totals.credit);
    const codes = tb.rows.map((r) => r.account.code);
    expect(codes).toEqual([...codes].sort());
    for (const r of tb.rows) expect(r.debit === '0.00' || r.credit === '0.00').toBe(true);
    const capital = tb.rows.find((r) => r.account.code === '3000');
    expect(capital.credit).toBe('100000.00');
  });

  it('asOf cuts off later vouchers; another branch never shows', async () => {
    await post(jvBody(seed)); // 2026-01-01
    await post(siWorkedExample(seed)); // 2026-03-15
    await post(siWorkedExample(seed), 'admin', 'AUH');
    const jan = (await api().get(`${R}/trial-balance?asOf=2026-01-31`)).body;
    expect(jan.totals.debit).toBe('100000.00');
    const all = (await api().get(`${R}/trial-balance?asOf=2026-12-31`)).body;
    expect(all.totals.debit).toBe('101566.83');
    expect(all.rows.find((r) => r.account.code === '1100').debit).toBe('1566.83'); // AUH's invoice is not here
  });
});

describe('day book', () => {
  it('ledger rows grouped by voucher, in date order, debits = credits', async () => {
    await post(siWorkedExample(seed));
    await post(rvBody(seed));
    await post(jvBody(seed));
    const res = await api().get(`${R}/day-book?from=2026-01-01&to=2026-12-31`);
    expect(res.status).toBe(200);
    expect(res.body.vouchers.map((v) => v.voucherNo)).toEqual([
      'DXB-JV-2026-00001',
      'DXB-SI-2026-00001',
      'DXB-RV-2026-00001',
    ]);
    expect(res.body.vouchers[1].rows.map((r) => r.account.code)).toEqual(['1100', '4000', '2100']);
    expect(res.body.vouchers[1].rows[0].party.name).toBe('Al Noor Trading');
    expect(res.body.totals).toEqual({ debit: '102566.83', credit: '102566.83' });
    expect(res.body.total).toBe(3);
  });
});

describe('profit & loss and balance sheet', () => {
  beforeEach(async () => {
    const rent = await Account.findOne({ companyId: seed.company._id, code: '5200' }).lean();
    await post(jvBody(seed)); // capital 100,000
    await post(siWorkedExample(seed)); // net 1,492.22, VAT 74.61
    await post(cnBody(seed)); // net 99.99, VAT 5.00
    await post(piBody(seed)); // net 5,000.00, VAT 250.00
    await post(dnBody(seed)); // net 200.00, VAT 10.00
    await post(rvBody(seed, { amount: '990.00', discountAllowed: '10.00' }));
    await post({
      type: 'JV',
      date: '2026-04-30',
      narration: 'April rent',
      journalLines: [
        { accountId: String(rent._id), debit: '4500.00' },
        { accountId: String(seed.accounts.BANK._id), credit: '4500.00' },
      ],
      post: true,
    });
  });

  it('P&L sections and net profit match the hand calculation', async () => {
    const res = await api().get(`${R}/profit-loss?from=2026-01-01&to=2026-12-31`);
    expect(res.status).toBe(200);
    const pl = res.body;
    expect(pl.sales).toEqual({ sales: '1492.22', salesReturns: '99.99', netSales: '1392.23' });
    expect(pl.purchases).toEqual({
      purchases: '5000.00',
      purchaseReturns: '200.00',
      netPurchases: '4800.00',
    });
    expect(pl.grossProfit).toBe('-3407.77');
    expect(pl.otherExpenses.total).toBe('4510.00');
    expect(pl.otherExpenses.accounts.map((a) => [a.code, a.amount])).toEqual([
      ['5100', '10.00'],
      ['5200', '4500.00'],
    ]);
    expect(pl.otherIncome.total).toBe('0.00');
    expect(pl.netProfit).toBe('-7917.77');
  });

  it('the balance sheet balances with the current-year profit under equity', async () => {
    const res = await api().get(`${R}/balance-sheet?asOf=2026-12-31`);
    expect(res.status).toBe(200);
    const bs = res.body;
    expect(bs.balanced).toBe(true);
    expect(bs.difference).toBe('0.00');
    expect(bs.equity.currentYearProfit).toBe('-7917.77');
    expect(bs.assets.total).toBe(bs.totalLiabilitiesAndEquity);
    // Bank 100,000 + 990 − 4,500; Customers 1,566.83 − 104.99 − 1,000; VAT Input 250 − 10
    expect(bs.assets.accounts.map((a) => [a.code, a.amount])).toEqual([
      ['1010', '96490.00'],
      ['1100', '461.84'],
      ['1200', '240.00'],
    ]);
    expect(bs.assets.total).toBe('97191.84');
  });

  it('a P&L for a period before any income is all zeros', async () => {
    const pl = (await api().get(`${R}/profit-loss?from=2026-01-01&to=2026-01-31`)).body;
    expect(pl.netProfit).toBe('0.00');
    expect(pl.sales.netSales).toBe('0.00');
  });
});

describe('permissions and the all-branches view', () => {
  beforeEach(async () => {
    await post(siWorkedExample(seed));
    await post(simpleSi(seed), 'admin', 'AUH');
  });

  it('report.view: viewer yes, clerk no; accountant only a viewer in AUH can still read AUH reports', async () => {
    expect((await api('viewer').get(`${R}/trial-balance`)).status).toBe(200);
    expect((await api('clerk').get(`${R}/trial-balance`)).status).toBe(403);
    expect((await api('accountant', 'AUH').get(`${R}/trial-balance`)).status).toBe(200);
  });

  it('allBranches needs report.allBranches; admin gets a per-branch breakdown and a combined total', async () => {
    const denied = await api('accountant').get(`${R}/trial-balance?allBranches=true`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.message).toBe('Missing permission report.allBranches');

    const res = await api('admin').get(`${R}/trial-balance?asOf=2026-12-31&allBranches=true`);
    expect(res.status).toBe(200);
    expect(res.body.allBranches).toBe(true);
    expect(res.body.totals.debit).toBe('1616.83');
    const by = Object.fromEntries(res.body.byBranch.map((b) => [b.branch.code, b]));
    expect(by.DXB.totals.debit).toBe('1566.83');
    expect(by.AUH.totals.debit).toBe('50.00');
    expect(by.SHJ.totals.debit).toBe('0.00');
    expect(res.body.byBranch.every((b) => b.balanced)).toBe(true);

    const pl = (await api('admin').get(`${R}/profit-loss?from=2026-01-01&to=2026-12-31&allBranches=true`))
      .body;
    expect(pl.netProfit).toBe('1542.22');
    expect(pl.byBranch.find((b) => b.branch.code === 'AUH').netProfit).toBe('50.00');

    const st = (await api('admin').get(`${R}/statement?partyId=${alNoor()}&allBranches=true`)).body;
    expect(st.byBranch.find((b) => b.branch.code === 'DXB').closing).toBe('1566.83');
  });
});

describe('export', () => {
  beforeEach(async () => {
    await post(siWorkedExample(seed, { narration: '=HYPERLINK("http://x")' }));
    await post(rvBody(seed));
  });

  it('CSV: attachment, header row, same totals as JSON, formulas neutralised', async () => {
    const res = await api().get(
      `${R}/statement?partyId=${alNoor()}&from=2026-01-01&to=2026-12-31&format=csv`,
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="statement-.*\.csv"/);
    const text = res.text.replace(/^\uFEFF/, '');
    const lines = text.trim().split(/\r?\n/);
    expect(lines[0]).toBe('Date,Voucher,Type,Narration,Debit,Credit,Balance,Dr/Cr');
    expect(text).toContain('Closing');
    expect(text).toContain('566.83');
    expect(text).not.toMatch(/,=HYPERLINK/);
    expect(text).toContain("'=HYPERLINK");
  });

  it('XLSX: a real workbook with numeric amounts', async () => {
    const res = await api().get(`${R}/trial-balance?asOf=2026-12-31&format=xlsx`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(/filename="trial-balance-.*\.xlsx"/);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.worksheets[0];
    const values = [];
    ws.eachRow((row) => values.push(row.values.slice(1)));
    const customers = values.find((v) => v[0] === '1100');
    expect(customers[2]).toBe(566.83);
    const total = values.find((v) => v[1] === 'Total');
    expect(total[2]).toBe(total[3]);
  });

  it('every report exports', async () => {
    for (const path of ['day-book?from=2026-01-01&to=2026-12-31', 'profit-loss', 'balance-sheet']) {
      const res = await api().get(`${R}/${path}${path.includes('?') ? '&' : '?'}format=csv`);
      expect(res.status, path).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/attachment/);
    }
  });
});
