// L3: copy a voucher as a new draft, and bulk post drafts (SPEC.md §10.7).
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi, rvBody, jvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { AuditLog, LedgerEntry, Voucher } from '../src/models/index.js';
import { toDateString } from '../src/utils/dates.js';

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
const V = '/api/v1/vouchers';

async function create(body, who = 'accountant') {
  const res = await api(who).post(V).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

describe('copy as a new draft', () => {
  it('copies header and lines into a draft with no number, dated today, and audits it', async () => {
    const si = await create(siWorkedExample(seed, { narration: 'March order', reference: 'PO-77' }));
    const res = await api().post(`${V}/${si.id}/copy`);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const copy = res.body;
    expect(copy.id).not.toBe(si.id);
    expect(copy).toMatchObject({
      type: 'SI',
      status: 'draft',
      number: null,
      version: 1,
      date: toDateString(new Date()),
      party: si.party,
      narration: 'March order',
      reference: 'PO-77',
      copiedFrom: { id: si.id, number: si.number },
      ledger: [],
    });
    expect(copy.totals).toEqual(si.totals);
    expect(copy.lines.map((l) => [l.itemId, l.qty, l.rate, l.discountPct])).toEqual(
      si.lines.map((l) => [l.itemId, l.qty, l.rate, l.discountPct]),
    );
    expect(await LedgerEntry.countDocuments({ voucherId: copy.id })).toBe(0);

    const audit = await AuditLog.findOne({ entityId: copy.id, action: 'voucher.copy' }).lean();
    expect(audit).toBeTruthy();
    expect(audit.after.copiedFrom.number).toBe(si.number);
  });

  it('does not copy receipt allocations, and copies a journal or a cancelled voucher', async () => {
    const si = await create(siWorkedExample(seed));
    const rv = await create(rvBody(seed, { allocations: [{ invoiceId: si.id, amount: '100.00' }] }));
    const rvCopy = (await api().post(`${V}/${rv.id}/copy`)).body;
    expect(rvCopy.allocations).toEqual([]);
    expect(rvCopy.amount).toBe('1000.00');

    const jv = await create(jvBody(seed));
    const jvCopy = (await api().post(`${V}/${jv.id}/copy`)).body;
    expect(jvCopy.journalLines.map((l) => [l.debit, l.credit])).toEqual([
      ['100000.00', '0.00'],
      ['0.00', '100000.00'],
    ]);

    await api().post(`${V}/${si.id}/cancel`).send({ reason: 'Wrong customer' }).expect(409); // linked
    const cancelledSi = await create(simpleSi(seed));
    await api().post(`${V}/${cancelledSi.id}/cancel`).send({ reason: 'Wrong customer' }).expect(200);
    expect((await api().post(`${V}/${cancelledSi.id}/copy`)).status).toBe(201);
  });

  it('needs voucher.create, and a voucher of another branch is not found', async () => {
    const si = await create(simpleSi(seed));
    expect((await api('viewer').post(`${V}/${si.id}/copy`)).status).toBe(403);
    expect((await api('clerk').post(`${V}/${si.id}/copy`)).status).toBe(201);
    expect((await api('admin', 'AUH').post(`${V}/${si.id}/copy`)).status).toBe(404);
  });
});

describe('bulk post', () => {
  const draft = (extra = {}) => create({ ...simpleSi(seed), post: false, ...extra }, 'clerk');

  it('posts each draft in its own transaction; one failure does not stop the others', async () => {
    const a = await draft();
    const b = await draft({ lines: [] }); // incomplete: cannot be posted
    const c = await draft();
    const posted = await create(simpleSi(seed)); // already posted

    const res = await api()
      .post(`${V}/bulk-post`)
      .send({ ids: [a.id, b.id, c.id, posted.id] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const byId = Object.fromEntries(res.body.results.map((r) => [r.id, r]));
    expect(byId[a.id]).toMatchObject({ ok: true, number: 'DXB-SI-2026-00002' });
    expect(byId[b.id]).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(byId[c.id]).toMatchObject({ ok: true, number: 'DXB-SI-2026-00003' });
    expect(byId[posted.id]).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    expect(res.body.summary).toEqual({ posted: 2, failed: 2 });

    // No gap: the failed draft took no number.
    const numbers = (
      await Voucher.find({ number: { $ne: null } })
        .select('number')
        .lean()
    ).map((v) => v.number);
    expect(numbers.sort()).toEqual(['DXB-SI-2026-00001', 'DXB-SI-2026-00002', 'DXB-SI-2026-00003']);
    expect((await Voucher.findById(b.id).lean()).status).toBe('draft');
  });

  it('an id from another branch or an unknown id fails as not found', async () => {
    const auh = await api('admin', 'AUH')
      .post(V)
      .send({ ...simpleSi(seed), post: false });
    const res = await api()
      .post(`${V}/bulk-post`)
      .send({ ids: [auh.body.id, '0123456789abcdef01234567'] });
    expect(res.body.results.map((r) => r.error.code)).toEqual(['NOT_FOUND', 'NOT_FOUND']);
  });

  it('needs voucher.post, at least one id, at most 100, and no duplicates', async () => {
    const a = await draft();
    expect(
      (
        await api('clerk')
          .post(`${V}/bulk-post`)
          .send({ ids: [a.id] })
      ).status,
    ).toBe(403);
    expect((await api().post(`${V}/bulk-post`).send({ ids: [] })).status).toBe(400);
    expect(
      (
        await api()
          .post(`${V}/bulk-post`)
          .send({ ids: [a.id, a.id] })
      ).status,
    ).toBe(400);
    const many = Array.from({ length: 101 }, () => a.id);
    expect((await api().post(`${V}/bulk-post`).send({ ids: many })).status).toBe(400);
  });

  it('with maker–checker on, the maker’s own drafts fail with SELF_APPROVAL', async () => {
    await api('admin').patch('/api/v1/settings').send({ makerChecker: true }).expect(200);
    const own = await create({ ...simpleSi(seed), post: false });
    const clerks = await draft();
    const res = await api()
      .post(`${V}/bulk-post`)
      .send({ ids: [own.id, clerks.id] });
    expect(res.body.results.map((r) => r.ok)).toEqual([false, true]);
    expect(res.body.results[0].error.code).toBe('SELF_APPROVAL');
  });
});
