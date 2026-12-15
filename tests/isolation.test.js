// T8: branch isolation. Vouchers, ledger rows and reports belong to one branch; masters are company-wide.
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi, rvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
const tokens = {};
let auhPosted;
let auhDraft;
beforeEach(async () => {
  seed = await seedBase();
  for (const who of ['admin', 'accountant', 'clerk'])
    tokens[who] = (await login(app, `${who}@demo.test`)).token;

  auhPosted = (await api('admin', 'AUH').post('/api/v1/vouchers').send(siWorkedExample(seed))).body;
  auhDraft = (
    await api('admin', 'AUH')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { post: false }))
  ).body;
  expect(auhPosted.number).toBe('AUH-SI-2026-00001');
});
function api(who, code = 'DXB') {
  return as(app, tokens[who], seed.branches[code]._id);
}
const url = (id, suffix = '') => `/api/v1/vouchers/${id}${suffix}`;

describe('T8: another branch’s vouchers are invisible', () => {
  it('every voucher route answers 404 for an AUH voucher through the DXB header', async () => {
    const dxb = api('accountant', 'DXB'); // Accountant in DXB has every voucher permission there
    const edit = siWorkedExample(seed);
    delete edit.post;

    expect((await dxb.get(url(auhPosted.id))).status).toBe(404);
    expect((await dxb.get(url(auhPosted.id, '/history'))).status).toBe(404);
    expect((await dxb.put(url(auhPosted.id)).set('If-Match', '1').send(edit)).status).toBe(404);
    expect((await dxb.post(url(auhPosted.id, '/cancel')).send({ reason: 'Not my branch' })).status).toBe(404);
    expect((await dxb.post(url(auhDraft.id, '/post'))).status).toBe(404);
    expect((await dxb.put(url(auhDraft.id)).send({ ...simpleSi(seed), post: undefined })).status).toBe(404);
    expect((await dxb.delete(url(auhDraft.id))).status).toBe(404);

    // ...and nothing changed in AUH.
    const still = await api('admin', 'AUH').get(url(auhPosted.id));
    expect(still.body.status).toBe('posted');
    expect(still.body.version).toBe(1);
  });

  it('lists and numbering are per branch', async () => {
    expect((await api('accountant', 'DXB').get('/api/v1/vouchers')).body.total).toBe(0);
    expect((await api('admin', 'AUH').get('/api/v1/vouchers')).body.total).toBe(2);
    const dxb = await api('accountant', 'DXB').post('/api/v1/vouchers').send(siWorkedExample(seed));
    expect(dxb.body.number).toBe('DXB-SI-2026-00001'); // its own counter, not AUH's
    expect((await api('accountant', 'DXB').get('/api/v1/vouchers/next-number?type=SI')).body.next).toBe(
      'DXB-SI-2026-00002',
    );
  });

  it('a DXB receipt cannot be linked to an AUH invoice', async () => {
    const res = await api('accountant', 'DXB')
      .post('/api/v1/vouchers')
      .send(rvBody(seed, { allocations: [{ invoiceId: auhPosted.id, amount: '100.00' }] }));
    expect(res.status).toBe(422);
    expect(res.body.error.fields['allocations.0.invoiceId']).toBeTruthy();
  });

  it('reports only read the current branch', async () => {
    const dxb = api('accountant', 'DXB');
    const tb = (await dxb.get('/api/v1/reports/trial-balance?asOf=2026-12-31')).body;
    expect(tb.rows).toEqual([]);
    expect(tb.totals.debit).toBe('0.00');
    const party = String(seed.parties['Al Noor Trading']._id);
    expect(
      (await dxb.get(`/api/v1/reports/statement?partyId=${party}&from=2026-01-01&to=2026-12-31`)).body.total,
    ).toBe(0);
    expect((await dxb.get('/api/v1/reports/day-book?from=2026-01-01&to=2026-12-31')).body.total).toBe(0);
    expect((await dxb.get('/api/v1/reports/profit-loss?from=2026-01-01&to=2026-12-31')).body.netProfit).toBe(
      '0.00',
    );

    const auh = (await api('admin', 'AUH').get('/api/v1/reports/trial-balance?asOf=2026-12-31')).body;
    expect(auh.totals.debit).toBe('1566.83');
  });
});

describe('T8: branch header and masters', () => {
  it('a user without a role in the branch gets 403 BRANCH_FORBIDDEN', async () => {
    const res = await api('clerk', 'AUH').get('/api/v1/vouchers');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BRANCH_FORBIDDEN');
  });

  it('masters are company-wide: the same lists from every branch', async () => {
    for (const path of ['/accounts', '/parties', '/items', '/taxes']) {
      const dxb = (await api('admin', 'DXB').get(`/api/v1${path}`)).body.data.map((x) => x.id);
      const auh = (await api('admin', 'AUH').get(`/api/v1${path}`)).body.data.map((x) => x.id);
      expect(dxb.length, path).toBeGreaterThan(0);
      expect(auh, path).toEqual(dxb);
    }
  });
});
