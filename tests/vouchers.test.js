// Voucher create rules, view, list, branch isolation (SPEC.md §8.5, §10.1, §10.8, §14)
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi, piBody, rvBody, jvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { FinancialYear } from '../src/models/index.js';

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
const api = (who, code = 'DXB') => as(app, tokens[who], seed.branches[code]._id);

describe('who may create and post', () => {
  it('a clerk can save a draft but not post', async () => {
    expect(
      (
        await api('clerk')
          .post('/api/v1/vouchers')
          .send(simpleSi(seed, { post: false }))
      ).status,
    ).toBe(201);
    const posted = await api('clerk').post('/api/v1/vouchers').send(simpleSi(seed));
    expect(posted.status).toBe(403);
    expect(posted.body.error.message).toBe('Missing permission voucher.post');
  });

  it('a viewer cannot create; can read', async () => {
    expect(
      (
        await api('viewer')
          .post('/api/v1/vouchers')
          .send(simpleSi(seed, { post: false }))
      ).status,
    ).toBe(403);
    expect((await api('viewer').get('/api/v1/vouchers')).status).toBe(200);
  });

  it('the accountant posts in DXB but is only a viewer in AUH', async () => {
    expect((await api('accountant', 'DXB').post('/api/v1/vouchers').send(simpleSi(seed))).status).toBe(201);
    expect((await api('accountant', 'AUH').post('/api/v1/vouchers').send(simpleSi(seed))).status).toBe(403);
  });
});

describe('branch isolation (T8, voucher part)', () => {
  it('a voucher from another branch is not found, and lists only show the current branch', async () => {
    const auh = await api('admin', 'AUH').post('/api/v1/vouchers').send(simpleSi(seed));
    expect(auh.status).toBe(201);
    await api('admin', 'DXB').post('/api/v1/vouchers').send(simpleSi(seed));

    // The accountant (Accountant in DXB) asks for the AUH voucher through the DXB header.
    const cross = await api('accountant', 'DXB').get(`/api/v1/vouchers/${auh.body.id}`);
    expect(cross.status).toBe(404);

    const dxbList = await api('admin', 'DXB').get('/api/v1/vouchers');
    expect(dxbList.body.data.map((v) => v.number)).toEqual(['DXB-SI-2026-00001']);
    const auhList = await api('admin', 'AUH').get('/api/v1/vouchers');
    expect(auhList.body.data.map((v) => v.number)).toEqual(['AUH-SI-2026-00001']);
  });

  it('the branch in the body is ignored', async () => {
    const res = await api('admin', 'DXB')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { branchId: String(seed.branches.SHJ._id) }));
    expect(res.status).toBe(201);
    expect(res.body.branch.code).toBe('DXB');
  });
});

describe('the server recomputes everything', () => {
  it('rejects client-sent totals and line amounts', async () => {
    const body = siWorkedExample(seed, { totals: { total: '1.00' } });
    body.lines[0].total = '1.00';
    const res = await api('admin').post('/api/v1/vouchers').send(body);
    expect(res.status).toBe(400); // unknown keys are rejected outright (strict schema)
  });

  it('takes the VAT rate from the item, not from the client', async () => {
    const body = siWorkedExample(seed);
    body.lines[0].vatPct = '0';
    const res = await api('admin').post('/api/v1/vouchers').send(body);
    expect(res.status).toBe(400);
  });
});

describe('validation', () => {
  it('rejects a party of the wrong type', async () => {
    const res = await api('admin')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { partyId: String(seed.parties['Desert Metals']._id) }));
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toHaveProperty('partyId');
  });

  it('needs at least one line, a party and valid quantities for a posted invoice', async () => {
    const noLines = await api('admin')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { lines: [] }));
    expect(noLines.status).toBe(400);
    expect(noLines.body.error.fields).toHaveProperty('lines');

    const noParty = await api('admin')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { partyId: undefined }));
    expect(noParty.status).toBe(400);
    expect(noParty.body.error.fields).toHaveProperty('partyId');

    const badQty = simpleSi(seed);
    badQty.lines[0].qty = '0';
    const zero = await api('admin').post('/api/v1/vouchers').send(badQty);
    expect(zero.status).toBe(400);
    expect(zero.body.error.fields).toHaveProperty('lines.0.qty');
  });

  it('only Cash or Bank can be the cash account of a receipt', async () => {
    const res = await api('admin')
      .post('/api/v1/vouchers')
      .send(rvBody(seed, { cashBankAccountId: String(seed.accounts.SALES._id) }));
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toHaveProperty('cashBankAccountId');
  });

  it('settlement discount is for receipts only', async () => {
    const res = await api('admin')
      .post('/api/v1/vouchers')
      .send({
        ...rvBody(seed),
        type: 'PV',
        partyId: String(seed.parties['Desert Metals']._id),
        discountAllowed: '1.00',
      });
    expect(res.status).toBe(400);
  });

  it('refuses a date outside the financial year', async () => {
    const res = await api('admin')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { date: '2025-12-31' }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DATE_OUTSIDE_FY');
  });

  it('refuses posting on or before the lock date', async () => {
    await FinancialYear.updateOne({}, { $set: { lockDate: new Date('2026-03-31T00:00:00Z') } });
    const locked = await api('admin')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { date: '2026-03-31' }));
    expect(locked.status).toBe(422);
    expect(locked.body.error.code).toBe('PERIOD_LOCKED');
    expect(locked.body.error.fields).toHaveProperty('date');
    const open = await api('admin')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { date: '2026-04-01' }));
    expect(open.status).toBe(201);
  });
});

describe('GET /vouchers/:id', () => {
  it('returns the voucher with its ledger rows, people and dates', async () => {
    const created = await api('accountant').post('/api/v1/vouchers').send(siWorkedExample(seed));
    const res = await api('viewer').get(`/api/v1/vouchers/${created.body.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      type: 'SI',
      number: 'DXB-SI-2026-00001',
      status: 'posted',
      version: 1,
      date: '2026-03-15',
      branch: { code: 'DXB' },
      party: { name: 'Al Noor Trading' },
      totals: { total: '1566.83' },
      createdBy: { name: 'Accountant' },
      postedBy: { name: 'Accountant' },
    });
    expect(res.body.lines[0]).toMatchObject({
      description: 'Item A',
      qty: '10',
      rate: '125.50',
      discountPct: '5',
      vatPct: '5',
    });
    expect(res.body.ledger).toHaveLength(3);
  });

  it('404 for an unknown id, 400 for a malformed one', async () => {
    expect((await api('admin').get('/api/v1/vouchers/64b000000000000000000000')).status).toBe(404);
    expect((await api('admin').get('/api/v1/vouchers/nope')).status).toBe(400);
  });
});

describe('GET /vouchers (console list)', () => {
  beforeEach(async () => {
    await api('admin').post('/api/v1/vouchers').send(jvBody(seed)); // 2026-01-01, 100,000.00
    await api('admin').post('/api/v1/vouchers').send(piBody(seed)); // 2026-03-10, 5,250.00
    await api('admin').post('/api/v1/vouchers').send(siWorkedExample(seed)); // 2026-03-15, 1,566.83
    await api('admin').post('/api/v1/vouchers').send(rvBody(seed)); // 2026-03-20, 1,000.00
    await api('clerk')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { post: false, date: '2026-04-02' }));
  });

  it('lists newest first with number, date, type, party, amount, status and user', async () => {
    const res = await api('viewer').get('/api/v1/vouchers');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(5);
    expect(res.body.data.map((v) => v.date)).toEqual([
      '2026-04-02',
      '2026-03-20',
      '2026-03-15',
      '2026-03-10',
      '2026-01-01',
    ]);
    expect(res.body.data[0]).toEqual({
      id: expect.any(String),
      number: null,
      date: '2026-04-02',
      type: 'SI',
      party: { id: expect.any(String), name: 'Gulf Star LLC' },
      amount: '50.00',
      status: 'draft',
      paymentStatus: null, // SI / PI once posted: unpaid, partly_paid or paid (L3)
      createdBy: { id: expect.any(String), name: 'Clerk' },
    });
  });

  it('filters by type, status, party and dates, with totals from the server', async () => {
    const si = await api('viewer').get('/api/v1/vouchers?type=SI&status=posted');
    expect(si.body.data.map((v) => v.number)).toEqual(['DXB-SI-2026-00001']);

    const party = await api('viewer').get(`/api/v1/vouchers?partyId=${seed.parties['Al Noor Trading']._id}`);
    expect(party.body.data.map((v) => v.type).sort()).toEqual(['RV', 'SI']);

    const march = await api('viewer').get('/api/v1/vouchers?from=2026-03-01&to=2026-03-31&limit=1');
    expect(march.body.total).toBe(3);
    expect(march.body.data).toHaveLength(1);
    expect(march.body.summary).toEqual({ count: 3, total: '7816.83' }); // all 3, not just the page
  });

  it('sorts by date, number or amount in either direction; unknown sorts are rejected', async () => {
    const list = async (sort) => (await api('viewer').get(`/api/v1/vouchers?sort=${sort}`)).body.data;
    const amounts = (rows) => rows.map((v) => Math.round(Number(v.amount) * 100));
    const asc = (xs) => xs.every((x, i) => i === 0 || xs[i - 1] <= x);

    expect(asc(amounts(await list('amount')))).toBe(true);
    expect(asc(amounts(await list('-amount')).reverse())).toBe(true);
    expect((await list('date')).map((v) => v.date)).toEqual([
      '2026-01-01',
      '2026-03-10',
      '2026-03-15',
      '2026-03-20',
      '2026-04-02',
    ]);
    const numbered = (await list('number')).map((v) => v.number).filter(Boolean);
    expect(numbered).toEqual([...numbered].sort());
    expect((await api('viewer').get('/api/v1/vouchers?sort=party')).status).toBe(400);
  });

  it('the summary total leaves out cancelled vouchers; the count still includes them', async () => {
    const before = (await api('viewer').get('/api/v1/vouchers?type=SI')).body.summary;
    const si = (
      await api('accountant')
        .post('/api/v1/vouchers')
        .send(simpleSi(seed, { date: '2026-03-16' }))
    ).body;
    await api('accountant').post(`/api/v1/vouchers/${si.id}/cancel`).send({ reason: 'Entered twice' });
    const after = (await api('viewer').get('/api/v1/vouchers?type=SI')).body.summary;
    expect(after.count).toBe(before.count + 1);
    expect(after.total).toBe(before.total);
  });

  it('searches by number, party name and narration', async () => {
    const byNumber = await api('viewer').get('/api/v1/vouchers?q=PI-2026');
    expect(byNumber.body.data.map((v) => v.type)).toEqual(['PI']);
    const byParty = await api('viewer').get('/api/v1/vouchers?q=emirates');
    expect(byParty.body.data.map((v) => v.type)).toEqual(['PI']);
    const byNarration = await api('viewer').get('/api/v1/vouchers?q=opening');
    expect(byNarration.body.data.map((v) => v.type)).toEqual(['JV']);
  });

  it('rejects bad filters', async () => {
    expect((await api('viewer').get('/api/v1/vouchers?type=XX')).status).toBe(400);
    expect((await api('viewer').get('/api/v1/vouchers?from=2026-13-01')).status).toBe(400);
  });
});
