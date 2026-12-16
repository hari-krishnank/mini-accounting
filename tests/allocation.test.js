// Receipt ↔ invoice links (SPEC.md §11; T4 second half, T14, T17 multi-invoice allocation)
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
    expect(rv.allocations).toEqual([
      { invoiceId: si.id, number: si.number, date: si.date, amount: '1000.00' },
    ]);
    expect(await paid(si.id)).toBe(100000);
    expect((await api().get(url(si.id))).body.paid).toBe('1000.00');
    expect(await partyBalance(seed.parties['Al Noor Trading']._id)).toBe(56683);
  });
});

describe('link rules', () => {
  // L3 lifted the L2 "one link only" rule (SPEC.md §11); the same invoice still cannot appear twice.
  it('the same invoice cannot be listed twice in one receipt', async () => {
    const a = await create(siWorkedExample(seed));
    const res = await api()
      .post('/api/v1/vouchers')
      .send(
        rvBody(seed, {
          allocations: [
            { invoiceId: a.id, amount: '500.00' },
            { invoiceId: a.id, amount: '500.00' },
          ],
        }),
      );
    expect(res.status).toBe(400);
    expect(res.body.error.fields['allocations.1.invoiceId']).toBeTruthy();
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

describe('T17 (L3): one receipt allocated across several invoices', () => {
  const status = async (id) => (await api().get(url(id))).body.paymentStatus;

  it('splits one receipt over three invoices: Paid, Partly paid, Unpaid', async () => {
    const a = await create(siWorkedExample(seed, { date: '2026-03-01' })); // 1,566.83
    const b = await create(siWorkedExample(seed, { date: '2026-03-05' })); // 1,566.83
    const c = await create(siWorkedExample(seed, { date: '2026-03-10' })); // 1,566.83
    expect(await status(a.id)).toBe('unpaid');

    const rv = await create(
      rvBody(seed, {
        amount: '2000.00',
        allocations: [
          { invoiceId: a.id, amount: '1566.83' },
          { invoiceId: b.id, amount: '433.17' },
        ],
      }),
    );
    expect(rv.allocations.map((x) => x.amount)).toEqual(['1566.83', '433.17']);
    expect(rv.allocations.map((x) => x.number)).toEqual([a.number, b.number]);
    expect(await paid(a.id)).toBe(156683);
    expect(await paid(b.id)).toBe(43317);
    expect([await status(a.id), await status(b.id), await status(c.id)]).toEqual([
      'paid',
      'partly_paid',
      'unpaid',
    ]);
    // The ledger is one credit to the customer for the whole receipt.
    expect(await partyBalance(seed.parties['Al Noor Trading']._id)).toBe(3 * 156683 - 200000);

    // The console can filter on it.
    const list = await api().get('/api/v1/vouchers?type=SI&paymentStatus=partly_paid');
    expect(list.body.data.map((v) => v.id)).toEqual([b.id]);
    expect(list.body.data[0].paymentStatus).toBe('partly_paid');
  });

  it('the sum of the allocations cannot exceed the receipt; nothing is applied when one fails', async () => {
    const a = await create(siWorkedExample(seed));
    const b = await create(siWorkedExample(seed));
    const over = await api()
      .post('/api/v1/vouchers')
      .send(
        rvBody(seed, {
          amount: '1000.00',
          allocations: [
            { invoiceId: a.id, amount: '600.00' },
            { invoiceId: b.id, amount: '600.00' },
          ],
        }),
      );
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('OVER_ALLOCATED');

    // The second invoice can only take 66.83 more after a 1,500.00 receipt: the whole voucher rolls back.
    await create(rvBody(seed, { amount: '1500.00', allocations: [{ invoiceId: b.id, amount: '1500.00' }] }));
    const partial = await api()
      .post('/api/v1/vouchers')
      .send(
        rvBody(seed, {
          amount: '1000.00',
          allocations: [
            { invoiceId: a.id, amount: '500.00' },
            { invoiceId: b.id, amount: '100.00' },
          ],
        }),
      );
    expect(partial.status).toBe(422);
    expect(partial.body.error.fields['allocations.1.amount']).toBe('At most 66.83');
    expect(await paid(a.id)).toBe(0);
  });

  it('editing the receipt moves the allocations; cancelling it frees every invoice', async () => {
    const a = await create(siWorkedExample(seed));
    const b = await create(siWorkedExample(seed));
    const rv = await create(
      rvBody(seed, {
        amount: '1000.00',
        allocations: [
          { invoiceId: a.id, amount: '400.00' },
          { invoiceId: b.id, amount: '600.00' },
        ],
      }),
    );
    const body = rvBody(seed, { amount: '1000.00', allocations: [{ invoiceId: b.id, amount: '1000.00' }] });
    delete body.post;
    const edited = await api().put(url(rv.id)).set('If-Match', String(rv.version)).send(body);
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect([await paid(a.id), await paid(b.id)]).toEqual([0, 100000]);

    const cancelled = await api().post(url(rv.id, '/cancel')).send({ reason: 'Cheque bounced' });
    expect(cancelled.status).toBe(200);
    expect([await paid(a.id), await paid(b.id)]).toEqual([0, 0]);
  });

  it('GET /parties/:id/open-invoices lists what is still owed, oldest first', async () => {
    const a = await create(siWorkedExample(seed, { date: '2026-03-01' }));
    const b = await create(siWorkedExample(seed, { date: '2026-02-01' }));
    await create(simpleSi(seed, { date: '2026-02-15' })); // another customer
    const rv = await create(
      rvBody(seed, { amount: '1566.83', allocations: [{ invoiceId: b.id, amount: '1566.83' }] }),
    );

    const party = String(seed.parties['Al Noor Trading']._id);
    const res = await api().get(`/api/v1/parties/${party}/open-invoices`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({
        id: a.id,
        number: a.number,
        total: '1566.83',
        paid: '0.00',
        outstanding: '1566.83',
      }),
    ]);

    // Editing a receipt: its own allocations count as still open, so it can keep them.
    const editing = await api().get(`/api/v1/parties/${party}/open-invoices?excludeVoucherId=${rv.id}`);
    expect(editing.body.data.map((i) => [i.id, i.outstanding])).toEqual([
      [b.id, '1566.83'],
      [a.id, '1566.83'],
    ]);

    const clerk = await login(app, 'clerk@demo.test');
    expect(
      (await as(app, clerk.token, seed.branches.DXB._id).get(`/api/v1/parties/${party}/open-invoices`))
        .status,
    ).toBe(200);
    const other = await api()
      .get(`/api/v1/parties/${party}/open-invoices`)
      .set('X-Branch-Id', String(seed.branches.AUH._id));
    expect(other.body.data).toEqual([]);
  });
});
