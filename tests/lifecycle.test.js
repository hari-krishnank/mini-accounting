// Voucher lifecycle: edit draft, post draft, edit posted, cancel, delete (SPEC.md §10; T5, T6, T7, T12)
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { sums } from './helpers/ledger.js';
import { siWorkedExample, simpleSi, rvBody, jvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { FinancialYear, LedgerEntry, Counter, Voucher } from '../src/models/index.js';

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
const url = (id, suffix = '') => `/api/v1/vouchers/${id}${suffix}`;

/** The worked-example body with Item A's quantity changed (10 → 12). */
const editedBody = (extra = {}) => {
  const body = siWorkedExample(seed, extra);
  body.lines[0].qty = '12';
  delete body.post;
  return body;
};

async function postSi(who = 'accountant', body = siWorkedExample(seed)) {
  const res = await api(who).post('/api/v1/vouchers').send(body);
  expect(res.status).toBe(201);
  return res.body;
}

async function tbBalanced() {
  const { dr, cr } = await sums();
  return dr === cr;
}

describe('edit a draft (PUT when draft)', () => {
  it('replaces fields, recomputes totals, bumps the version, writes no ledger rows', async () => {
    const draft = await postSi('clerk', siWorkedExample(seed, { post: false }));
    const res = await api('clerk').put(url(draft.id)).send(editedBody());
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('draft');
    expect(res.body.number).toBeNull();
    expect(res.body.version).toBe(2);
    expect(res.body.lines[0].qty).toBe('12');
    expect(res.body.totals.total).not.toBe('1566.83');
    expect(await LedgerEntry.countDocuments()).toBe(0);
  });

  it("a clerk cannot edit someone else's draft; an accountant (voucher.edit) can", async () => {
    const draft = await postSi('admin', siWorkedExample(seed, { post: false }));
    expect((await api('clerk').put(url(draft.id)).send(editedBody())).status).toBe(403);
    expect((await api('accountant').put(url(draft.id)).send(editedBody())).status).toBe(200);
  });

  it('the type cannot change', async () => {
    const draft = await postSi('clerk', siWorkedExample(seed, { post: false }));
    const body = { ...editedBody(), type: 'PI', partyId: String(seed.parties['Emirates Supplies']._id) };
    const res = await api('clerk').put(url(draft.id)).send(body);
    expect(res.status).toBe(422);
    expect(res.body.error.fields.type).toBeTruthy();
  });
});

describe('post a draft (POST /:id/post)', () => {
  it('takes the next number, writes the ledger, records who posted', async () => {
    const draft = await postSi('clerk', siWorkedExample(seed, { post: false }));
    expect((await api('clerk').post(url(draft.id, '/post'))).status).toBe(403); // needs voucher.post

    const res = await api('accountant').post(url(draft.id, '/post'));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('posted');
    expect(res.body.number).toBe('DXB-SI-2026-00001');
    expect(res.body.postedBy.name).toBeTruthy();
    expect(res.body.createdBy.id).not.toBe(res.body.postedBy.id);
    expect(res.body.ledger).toHaveLength(3);
    expect(await tbBalanced()).toBe(true);

    const again = await api('accountant').post(url(draft.id, '/post'));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
  });

  it('an incomplete draft cannot be posted, and the counter is not touched', async () => {
    const draft = await postSi('clerk', {
      type: 'SI',
      date: '2026-03-15',
      lines: [],
      post: false,
    });
    const res = await api('accountant').post(url(draft.id, '/post'));
    expect(res.status).toBe(422);
    expect(res.body.error.fields.partyId).toBeTruthy();
    const counter = await Counter.findOne({ branchId: seed.branches.DXB._id, type: 'SI' }).lean();
    expect(counter.seq).toBe(0);
  });
});

describe('T5: edit a posted voucher', () => {
  it('keeps the number, bumps the version, replaces (not doubles) the ledger rows', async () => {
    const si = await postSi();
    const res = await api('accountant').put(url(si.id)).set('If-Match', '1').send(editedBody());
    expect(res.status).toBe(200);
    expect(res.body.number).toBe(si.number);
    expect(res.body.version).toBe(2);
    expect(res.body.status).toBe('posted');
    expect(res.body.totals.total).not.toBe(si.totals.total);
    expect(res.body.ledger).toHaveLength(3);
    expect(await LedgerEntry.countDocuments({ voucherId: si.id })).toBe(3);
    expect(await tbBalanced()).toBe(true);

    // The same stale version again is a conflict.
    const stale = await api('accountant').put(url(si.id)).set('If-Match', '1').send(editedBody());
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('requires If-Match', async () => {
    const si = await postSi();
    const res = await api('accountant').put(url(si.id)).send(editedBody());
    expect(res.status).toBe(428);
    expect(res.body.error.code).toBe('VERSION_REQUIRED');
  });

  it('needs voucher.edit', async () => {
    const si = await postSi();
    expect((await api('clerk').put(url(si.id)).set('If-Match', '1').send(editedBody())).status).toBe(403);
  });

  it('the date cannot move into another financial year', async () => {
    const si = await postSi();
    const res = await api('accountant')
      .put(url(si.id))
      .set('If-Match', '1')
      .send(editedBody({ date: '2027-01-05' }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('FY_CHANGE_NOT_ALLOWED');
  });

  it('an unbalanced edit of a journal is rejected and nothing changes', async () => {
    const jv = (await api('accountant').post('/api/v1/vouchers').send(jvBody(seed))).body;
    const body = jvBody(seed);
    delete body.post;
    body.journalLines[1].credit = '99999.99';
    const res = await api('accountant').put(url(jv.id)).set('If-Match', '1').send(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UNBALANCED');
    const after = await api('accountant').get(url(jv.id));
    expect(after.body.version).toBe(1);
    expect(after.body.ledger).toHaveLength(2);
  });
});

describe('T6: cancel', () => {
  it('keeps the number, adds reversal rows dated like the original, nets every account to zero', async () => {
    const si = await postSi();
    expect((await api('accountant').post(url(si.id, '/cancel')).send({})).status).toBe(400);
    expect((await api('accountant').post(url(si.id, '/cancel')).send({ reason: 'no' })).status).toBe(400);

    const res = await api('accountant').post(url(si.id, '/cancel')).send({ reason: 'Customer returned all' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('cancelled');
    expect(res.body.number).toBe(si.number);
    expect(res.body.cancelReason).toBe('Customer returned all');
    expect(res.body.ledger).toHaveLength(6);
    expect(res.body.ledger.filter((r) => r.isReversal)).toHaveLength(3);

    const rows = await LedgerEntry.find({ voucherId: si.id }).lean();
    const byAccount = {};
    for (const r of rows) {
      byAccount[r.accountId] = (byAccount[r.accountId] ?? 0) + r.debitCents - r.creditCents;
      expect(r.date.toISOString().slice(0, 10)).toBe('2026-03-15');
    }
    expect(Object.values(byAccount).every((v) => v === 0)).toBe(true);

    const again = await api('accountant')
      .post(url(si.id, '/cancel'))
      .send({ reason: 'Customer returned all' });
    expect(again.status).toBe(409);
  });

  it('needs voucher.cancel; drafts cannot be cancelled', async () => {
    const si = await postSi();
    expect((await api('clerk').post(url(si.id, '/cancel')).send({ reason: 'Wrong entry' })).status).toBe(403);
    const draft = await postSi('clerk', simpleSi(seed, { post: false }));
    expect(
      (await api('accountant').post(url(draft.id, '/cancel')).send({ reason: 'Wrong entry' })).status,
    ).toBe(409);
  });

  it('a cancelled voucher cannot be edited', async () => {
    const si = await postSi();
    await api('accountant').post(url(si.id, '/cancel')).send({ reason: 'Wrong entry' });
    const res = await api('accountant').put(url(si.id)).set('If-Match', '2').send(editedBody());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
  });
});

describe('T7: delete', () => {
  it('a posted voucher cannot be deleted; a draft can', async () => {
    const si = await postSi();
    const del = await api('accountant').delete(url(si.id));
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('INVALID_STATE');

    const draft = await postSi('clerk', simpleSi(seed, { post: false }));
    expect((await api('clerk').delete(url(draft.id))).status).toBe(200);
    expect(await Voucher.exists({ _id: draft.id })).toBeNull();
    expect((await api('clerk').get(url(draft.id))).status).toBe(404);
  });

  it('a clerk deletes only their own drafts; a viewer cannot delete', async () => {
    const draft = await postSi('accountant', simpleSi(seed, { post: false }));
    expect((await api('clerk').delete(url(draft.id))).status).toBe(403);
    expect((await api('viewer').delete(url(draft.id))).status).toBe(403);
    expect((await api('accountant').delete(url(draft.id))).status).toBe(200);
  });

  it('another branch’s voucher is not found', async () => {
    const draft = (
      await api('admin', 'AUH')
        .post('/api/v1/vouchers')
        .send(simpleSi(seed, { post: false }))
    ).body;
    expect((await api('admin', 'DXB').delete(url(draft.id))).status).toBe(404);
  });
});

describe('T12: lock date', () => {
  beforeEach(async () => {
    await FinancialYear.updateOne({ _id: seed.fy._id }, { lockDate: new Date('2026-06-30T00:00:00Z') });
  });

  it('cannot post into the locked period', async () => {
    const res = await api('accountant')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { date: '2026-06-15' }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PERIOD_LOCKED');
  });

  it('cannot move a voucher into the locked period', async () => {
    const si = await postSi('accountant', siWorkedExample(seed, { date: '2026-07-10' }));
    const res = await api('accountant')
      .put(url(si.id))
      .set('If-Match', '1')
      .send(editedBody({ date: '2026-06-20' }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('PERIOD_LOCKED');
  });

  it('cannot edit or cancel a voucher already inside the locked period', async () => {
    await FinancialYear.updateOne({ _id: seed.fy._id }, { lockDate: null });
    const si = await postSi('accountant', siWorkedExample(seed, { date: '2026-05-10' }));
    await FinancialYear.updateOne({ _id: seed.fy._id }, { lockDate: new Date('2026-06-30T00:00:00Z') });

    const edit = await api('accountant')
      .put(url(si.id))
      .set('If-Match', '1')
      .send(editedBody({ date: '2026-07-20' }));
    expect(edit.status).toBe(422);
    expect(edit.body.error.code).toBe('PERIOD_LOCKED');
    const cancel = await api('accountant').post(url(si.id, '/cancel')).send({ reason: 'Wrong entry' });
    expect(cancel.status).toBe(422);
    expect(cancel.body.error.code).toBe('PERIOD_LOCKED');
  });
});

describe('receipts can be edited too', () => {
  it('a receipt amount change replaces its two rows', async () => {
    const rv = (await api('accountant').post('/api/v1/vouchers').send(rvBody(seed))).body;
    const body = rvBody(seed, { amount: '1200.00' });
    delete body.post;
    const res = await api('accountant').put(url(rv.id)).set('If-Match', '1').send(body);
    expect(res.status).toBe(200);
    expect(res.body.ledger.map((r) => (r.debit === '0.00' ? r.credit : r.debit))).toEqual([
      '1200.00',
      '1200.00',
    ]);
  });
});
