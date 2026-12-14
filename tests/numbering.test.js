// T1, T2, T2b: voucher numbering (SPEC.md §9)
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { simpleSi, jvBody, rvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { Counter, LedgerEntry, Voucher } from '../src/models/index.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
let admin;
beforeEach(async () => {
  seed = await seedBase();
  const { token } = await login(app, 'admin@demo.test');
  admin = (code = 'DXB') => as(app, token, seed.branches[code]._id);
});

const counterSeq = async (type, code = 'DXB') =>
  (await Counter.findOne({ branchId: seed.branches[code]._id, type }).lean()).seq;

describe('T1: parallel saves', () => {
  it('20 saves at the same moment get 20 different numbers with no gaps', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => admin().post('/api/v1/vouchers').send(simpleSi(seed))),
    );

    expect(results.map((r) => r.status)).toEqual(Array(20).fill(201));
    const numbers = results.map((r) => r.body.number).sort();
    const expected = Array.from({ length: 20 }, (_, i) => `DXB-SI-2026-${String(i + 1).padStart(5, '0')}`);
    expect(numbers).toEqual(expected);

    expect(await counterSeq('SI')).toBe(20);
    // Every voucher has its 2 rows (Item C is zero-rated: Dr Customers, Cr Sales), none duplicated.
    expect(await LedgerEntry.countDocuments()).toBe(40);
  }, 60_000);
});

describe('T2: a failed save uses no number', () => {
  it('an unbalanced journal is refused and does not move any counter', async () => {
    const first = await admin().post('/api/v1/vouchers').send(simpleSi(seed));
    expect(first.body.number).toBe('DXB-SI-2026-00001');

    const bad = jvBody(seed);
    bad.journalLines[1].credit = '99999.99';
    const refused = await admin().post('/api/v1/vouchers').send(bad);
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('UNBALANCED');
    expect(await counterSeq('JV')).toBe(0);

    const second = await admin().post('/api/v1/vouchers').send(simpleSi(seed));
    expect(second.body.number).toBe('DXB-SI-2026-00002');
  });

  it('a failure after the number was taken rolls the counter back (same transaction)', async () => {
    const spy = vi
      .spyOn(LedgerEntry, 'insertMany')
      .mockRejectedValueOnce(new Error('simulated disk failure'));
    const failed = await admin().post('/api/v1/vouchers').send(simpleSi(seed));
    spy.mockRestore();

    expect(failed.status).toBe(500);
    expect(await counterSeq('SI')).toBe(0);
    expect(await Voucher.countDocuments()).toBe(0);

    const next = await admin().post('/api/v1/vouchers').send(simpleSi(seed));
    expect(next.body.number).toBe('DXB-SI-2026-00001');
  });
});

describe('T2b: drafts, preview and the next-number peek use no number', () => {
  it('a draft is saved with number null and leaves the counter alone', async () => {
    const res = await admin()
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { post: false }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'draft', number: null, ledger: [] });
    expect(await counterSeq('SI')).toBe(0);
    expect(await LedgerEntry.countDocuments()).toBe(0);
  });

  it('preview returns totals and ledger rows but takes no number and saves nothing', async () => {
    const res = await admin().post('/api/v1/vouchers/preview').send(simpleSi(seed));
    expect(res.status).toBe(200);
    expect(res.body.totals.total).toBe('50.00');
    expect(res.body.ledger).toHaveLength(2);
    expect(res.body.number).toBeUndefined();
    expect(await counterSeq('SI')).toBe(0);
    expect(await Voucher.countDocuments()).toBe(0);
  });

  it('next-number shows seq + 1 without incrementing', async () => {
    const a = await admin().get('/api/v1/vouchers/next-number?type=SI');
    const b = await admin().get('/api/v1/vouchers/next-number?type=SI');
    expect(a.body).toEqual({ next: 'DXB-SI-2026-00001', tentative: true });
    expect(b.body.next).toBe('DXB-SI-2026-00001');
    expect(await counterSeq('SI')).toBe(0);

    await admin().post('/api/v1/vouchers').send(simpleSi(seed));
    expect((await admin().get('/api/v1/vouchers/next-number?type=SI')).body.next).toBe('DXB-SI-2026-00002');
  });
});

describe('one counter per company + branch + type + financial year', () => {
  it('types and branches count separately', async () => {
    expect((await admin().post('/api/v1/vouchers').send(simpleSi(seed))).body.number).toBe(
      'DXB-SI-2026-00001',
    );
    expect((await admin().post('/api/v1/vouchers').send(rvBody(seed))).body.number).toBe('DXB-RV-2026-00001');
    expect((await admin('AUH').post('/api/v1/vouchers').send(simpleSi(seed))).body.number).toBe(
      'AUH-SI-2026-00001',
    );
    expect((await admin().post('/api/v1/vouchers').send(simpleSi(seed))).body.number).toBe(
      'DXB-SI-2026-00002',
    );
  });

  it('the client cannot choose the number', async () => {
    const res = await admin()
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { number: 'DXB-SI-2026-77777' }));
    expect(res.status).toBe(201);
    expect(res.body.number).toBe('DXB-SI-2026-00001');
  });
});
