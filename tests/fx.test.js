// T18 (L3): foreign-currency vouchers retain their FX amounts but post local AED cents.
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { LedgerEntry } from '../src/models/index.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
let admin;
beforeEach(async () => {
  seed = await seedBase();
  const { token } = await login(app, 'admin@demo.test');
  admin = () => as(app, token, seed.branches.DXB._id);
});

describe('T18: foreign currency', () => {
  it('creates a USD party and posts each foreign line in local AED, half-up', async () => {
    const party = await admin().post('/api/v1/parties').send({
      type: 'customer',
      name: 'US Dollar Customer',
      currency: 'USD',
    });
    expect(party.status).toBe(201);
    expect(party.body.currency).toBe('USD');

    const posted = await admin()
      .post('/api/v1/vouchers')
      .send({
        type: 'SI',
        date: '2026-03-15',
        partyId: party.body.id,
        exchangeRate: '3.6725',
        lines: [{ itemId: String(seed.items['Item A']._id), qty: '1', rate: '100.00' }],
        post: true,
      });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    expect(posted.body).toMatchObject({ currency: 'USD', exchangeRate: '3.6725' });
    // USD 100.00 + USD 5.00 VAT: each component is converted and rounded in AED.
    expect(posted.body.totals).toMatchObject({ net: '367.25', vat: '18.36', total: '385.61' });
    expect(posted.body.lines[0]).toMatchObject({
      rate: '100.00',
      amount: '100.00',
      net: '100.00',
      vat: '5.00',
      total: '105.00',
      local: { net: '367.25', vat: '18.36', total: '385.61' },
    });
    expect(posted.body.ledger.map((r) => [r.debit, r.credit])).toEqual([
      ['385.61', '0.00'],
      ['0.00', '367.25'],
      ['0.00', '18.36'],
    ]);

    const partyRow = await LedgerEntry.findOne({ voucherId: posted.body.id, partyId: party.body.id }).lean();
    expect(partyRow).toMatchObject({ fxCurrency: 'USD', fxAmountCents: 10500, fxRate: '3.6725' });
  });

  it('requires a positive six-decimal exchange rate for a foreign party and never accepts client currency', async () => {
    const party = await admin()
      .post('/api/v1/parties')
      .send({ type: 'customer', name: 'Rate Check Customer', currency: 'USD' });
    const body = {
      type: 'SI',
      date: '2026-03-15',
      partyId: party.body.id,
      lines: [{ itemId: String(seed.items['Item A']._id), qty: '1', rate: '1.00' }],
      post: true,
    };
    const missing = await admin().post('/api/v1/vouchers').send(body);
    expect(missing.status).toBe(422);
    expect(missing.body.error.fields).toHaveProperty('exchangeRate');

    const tooPrecise = await admin()
      .post('/api/v1/vouchers')
      .send({ ...body, exchangeRate: '3.6725123' });
    expect(tooPrecise.status).toBe(400);
    expect(tooPrecise.body.error.fields).toHaveProperty('exchangeRate');

    const injectedCurrency = await admin()
      .post('/api/v1/vouchers')
      .send({ ...body, exchangeRate: '3.6725', currency: 'EUR' });
    expect(injectedCurrency.status).toBe(400);
  });
});
