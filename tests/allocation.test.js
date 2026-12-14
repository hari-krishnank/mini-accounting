// Receipt ↔ invoice link, one invoice per receipt (SPEC.md §11; T4 second half, T14)
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { partyBalance } from './helpers/ledger.js';
import { siWorkedExample, simpleSi, piBody, rvBody, pvBody } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { Voucher } from '../src/models/index.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
let token;
beforeEach(async () => {
  seed = await seedBase();
  token = (await login(app, 'accountant@demo.test')).token;
});
const api = () => as(app, token, seed.branches.DXB._id);
const url = (id, suffix = '') => `/api/v1/vouchers/${id}${suffix}`;
const paid = async (id) => (await Voucher.findById(id).lean()).paidCents;

async function create(body) {
  const res = await api().post('/api/v1/vouchers').send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

describe('T4 (second half): a receipt linked to the worked-example invoice', () => {
  it('leaves the customer at 566.83 Dr and the invoice paid 1,000.00', async () => {
    const si = await create(siWorkedExample(seed));
    const rv = await create(rvBody(seed, { allocations: [{ invoiceId: si.id, amount: '1000.00' }] }));
    expect(rv.allocations).toEqual([{ invoiceId: si.id, amount: '1000.00' }]);
    expect(await paid(si.id)).toBe(100000);
    expect((await api().get(url(si.id))).body.paid).toBe('1000.00');
    expect(await partyBalance(seed.parties['Al Noor Trading']._id)).toBe(56683);
  });
});

describe('link rules', () => {
  it('one link only', async () => {
    const a = await create(siWorkedExample(seed));
    const b = await create(siWorkedExample(seed));
    const res = await api()
      .post('/api/v1/vouchers')
      .send(
        rvBody(seed, {
          allocations: [
            { invoiceId: a.id, amount: '500.00' },
            { invoiceId: b.id, amount: '500.00' },
          ],
        }),
      );
    expect(res.status).toBe(400);
  });

  it('the invoice must be a posted SI of the same customer (PI for a payment)', async () => {
    const other = await create(simpleSi(seed)); // Gulf Star
    const wrongParty = await api()
      .post('/api/v1/vouchers')
      .send(rvBody(seed, { allocations: [{ invoiceId: other.id, amount: '10.00' }] }));
    expect(wrongParty.status).toBe(422);
    expect(wrongParty.body.error.fields['allocations.0.invoiceId']).toBeTruthy();

    const draft = await create(siWorkedExample(seed, { post: false }));
    const toDraft = await api()
      .post('/api/v1/vouchers')
      .send(rvBody(seed, { allocations: [{ invoiceId: draft.id, amount: '10.00' }] }));
    expect(toDraft.status).toBe(422);

    const pi = await create(piBody(seed));
    const pv = await create(pvBody(seed, { allocations: [{ invoiceId: pi.id, amount: '2500.00' }] }));
    expect(pv.status).toBe('posted');
    expect(await paid(pi.id)).toBe(250000);
  });

  it('cannot allocate more than the receipt or more than the invoice still owes', async () => {
    const si = await create(siWorkedExample(seed)); // 1,566.83
    const overReceipt = await api()
      .post('/api/v1/vouchers')
      .send(rvBody(seed, { amount: '100.00', allocations: [{ invoiceId: si.id, amount: '200.00' }] }));
    expect(overReceipt.status).toBe(422);
    expect(overReceipt.body.error.code).toBe('OVER_ALLOCATED');

    await create(rvBody(seed, { allocations: [{ invoiceId: si.id, amount: '1000.00' }] }));
    const overInvoice = await api()
      .post('/api/v1/vouchers')
      .send(rvBody(seed, { amount: '600.00', allocations: [{ invoiceId: si.id, amount: '600.00' }] }));
    expect(overInvoice.status).toBe(422);
    expect(overInvoice.body.error.code).toBe('OVER_ALLOCATED');
    expect(await paid(si.id)).toBe(100000);
  });

  it('two receipts racing for the same invoice cannot overpay it', async () => {
    const si = await create(siWorkedExample(seed)); // 1,566.83
    const body = rvBody(seed, { amount: '1000.00', allocations: [{ invoiceId: si.id, amount: '1000.00' }] });
    const results = await Promise.all([
      api().post('/api/v1/vouchers').send(body),
      api().post('/api/v1/vouchers').send(body),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await paid(si.id)).toBe(100000);
  });

  it('a draft receipt does not change the invoice until it is posted', async () => {
    const si = await create(siWorkedExample(seed));
    const draft = await create(
      rvBody(seed, { post: false, allocations: [{ invoiceId: si.id, amount: '300.00' }] }),
    );
    expect(await paid(si.id)).toBe(0);
    expect((await api().post(url(draft.id, '/post'))).status).toBe(200);
    expect(await paid(si.id)).toBe(30000);
  });
});

describe('T14: an invoice with a linked receipt cannot be cancelled until it is unlinked', () => {
  it('409 HAS_LINKED_RECEIPT, then unlink by editing the receipt, then cancel', async () => {
    const si = await create(siWorkedExample(seed));
    const rv = await create(rvBody(seed, { allocations: [{ invoiceId: si.id, amount: '1000.00' }] }));

    const blocked = await api().post(url(si.id, '/cancel')).send({ reason: 'Customer cancelled the order' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('HAS_LINKED_RECEIPT');
    expect(blocked.body.error.message).toContain(rv.number);

    const unlink = rvBody(seed);
    delete unlink.post;
    const edited = await api()
      .put(url(rv.id))
      .set('If-Match', '1')
      .send({ ...unlink, allocations: [] });
    expect(edited.status).toBe(200);
    expect(edited.body.allocations).toEqual([]);
    expect(await paid(si.id)).toBe(0);

    const ok = await api().post(url(si.id, '/cancel')).send({ reason: 'Customer cancelled the order' });
    expect(ok.status).toBe(200);
  });

  it('cancelling the receipt also frees the invoice', async () => {
    const si = await create(siWorkedExample(seed));
    const rv = await create(rvBody(seed, { allocations: [{ invoiceId: si.id, amount: '1000.00' }] }));
    expect((await api().post(url(rv.id, '/cancel')).send({ reason: 'Cheque bounced' })).status).toBe(200);
    expect(await paid(si.id)).toBe(0);
    expect((await api().post(url(si.id, '/cancel')).send({ reason: 'Order cancelled' })).status).toBe(200);
  });

  it("an invoice's total cannot be edited below what is already paid", async () => {
    const si = await create(siWorkedExample(seed));
    await create(rvBody(seed, { allocations: [{ invoiceId: si.id, amount: '1000.00' }] }));
    const body = siWorkedExample(seed);
    delete body.post;
    body.lines = [body.lines[1]]; // 3 × 99.99 + VAT = 314.97
    const res = await api().put(url(si.id)).set('If-Match', '1').send(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('BELOW_ALLOCATED');
  });
});
