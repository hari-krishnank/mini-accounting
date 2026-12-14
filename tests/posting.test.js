// T3, T4: posting rules and debit = credit (SPEC.md §7)
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import {
  siWorkedExample,
  simpleSi,
  piBody,
  rvBody,
  pvBody,
  jvBody,
  cnBody,
  dnBody,
} from './helpers/factory.js';
import { sums, partyBalance, describeRows } from './helpers/ledger.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { Company } from '../src/models/index.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
let admin;
beforeEach(async () => {
  seed = await seedBase();
  const { token } = await login(app, 'admin@demo.test');
  admin = () => as(app, token, seed.branches.DXB._id);
});
const post = (body) => admin().post('/api/v1/vouchers').send(body);

describe('T4: the worked example', () => {
  it('gives exactly 1,492.22 / 74.61 / 1,566.83 and posts Dr Customer / Cr Sales / Cr VAT Output', async () => {
    const res = await post(siWorkedExample(seed));
    expect(res.status).toBe(201);

    expect(res.body.totals).toEqual({
      amount: '1554.97',
      discount: '62.75',
      net: '1492.22',
      vat: '74.61',
      roundOff: '0.00',
      total: '1566.83',
    });
    expect(res.body.lines.map((l) => [l.amount, l.discount, l.net, l.vat, l.total])).toEqual([
      ['1255.00', '62.75', '1192.25', '59.61', '1251.86'],
      ['299.97', '0.00', '299.97', '15.00', '314.97'],
    ]);
    expect(describeRows(res.body.ledger)).toEqual([
      'Dr 1100 Customers 1566.83',
      'Cr 4000 Sales 1492.22',
      'Cr 2100 VAT Output 74.61',
    ]);
    expect(res.body.ledger[0].party.name).toBe('Al Noor Trading');
  });

  it('after a receipt of 1,000.00 the customer balance is 566.83 Dr', async () => {
    await post(siWorkedExample(seed));
    const rv = await post(rvBody(seed));
    expect(rv.status).toBe(201);
    expect(describeRows(rv.body.ledger)).toEqual(['Dr 1010 Bank 1000.00', 'Cr 1100 Customers 1000.00']);

    expect(await partyBalance(seed.parties['Al Noor Trading']._id)).toBe(56683);
  });
});

describe('T3: every voucher type balances', () => {
  it('posts each of the 7 types with debit = credit, and the whole ledger balances', async () => {
    const bodies = [
      jvBody(seed),
      piBody(seed),
      siWorkedExample(seed),
      rvBody(seed),
      pvBody(seed),
      cnBody(seed),
      dnBody(seed),
    ];
    for (const body of bodies) {
      const res = await post(body);
      expect(res.status, `${body.type}: ${JSON.stringify(res.body.error)}`).toBe(201);
      const dr = res.body.ledger.reduce((t, r) => t + Math.round(Number(r.debit) * 100), 0);
      const cr = res.body.ledger.reduce((t, r) => t + Math.round(Number(r.credit) * 100), 0);
      expect(dr, body.type).toBe(cr);
      expect(dr, body.type).toBeGreaterThan(0);
    }
    const all = await sums();
    expect(all.dr).toBe(all.cr);
  });

  it('PI: Dr Purchases + VAT Input / Cr Supplier', async () => {
    const res = await post(piBody(seed));
    expect(describeRows(res.body.ledger)).toEqual([
      'Dr 5000 Purchases 5000.00',
      'Dr 1200 VAT Input 250.00',
      'Cr 2000 Suppliers 5250.00',
    ]);
  });

  it('PV: Dr Supplier / Cr Cash', async () => {
    const res = await post(pvBody(seed));
    expect(describeRows(res.body.ledger)).toEqual(['Dr 2000 Suppliers 2500.00', 'Cr 1000 Cash 2500.00']);
  });

  it('CN: Dr Sales Returns + VAT Output / Cr Customer', async () => {
    const res = await post(cnBody(seed));
    expect(describeRows(res.body.ledger)).toEqual([
      'Dr 4010 Sales Returns 99.99',
      'Dr 2100 VAT Output 5.00',
      'Cr 1100 Customers 104.99',
    ]);
  });

  it('DN: Dr Supplier / Cr Purchase Returns + VAT Input', async () => {
    const res = await post(dnBody(seed));
    expect(describeRows(res.body.ledger)).toEqual([
      'Dr 2000 Suppliers 210.00',
      'Cr 5010 Purchase Returns 200.00',
      'Cr 1200 VAT Input 10.00',
    ]);
  });

  it('RV with a settlement discount: Dr Bank + Discount Allowed / Cr Customer', async () => {
    const res = await post(rvBody(seed, { amount: '990.00', discountAllowed: '10.00' }));
    expect(res.status).toBe(201);
    expect(describeRows(res.body.ledger)).toEqual([
      'Dr 1010 Bank 990.00',
      'Dr 5100 Discount Allowed 10.00',
      'Cr 1100 Customers 1000.00',
    ]);
  });

  it('skips zero rows: a zero-rated sale has no VAT row', async () => {
    const res = await post(simpleSi(seed));
    expect(describeRows(res.body.ledger)).toEqual(['Dr 1100 Customers 50.00', 'Cr 4000 Sales 50.00']);
  });
});

describe('journal rules', () => {
  it('refuses an unbalanced journal with both totals in the message', async () => {
    const body = jvBody(seed);
    body.journalLines[1].credit = '99999.99';
    const res = await post(body);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'UNBALANCED' });
    expect(res.body.error.fields.totals).toMatch(/100,000\.00.*99,999\.99/);
  });

  it('refuses a line with both a debit and a credit, or neither', async () => {
    const body = jvBody(seed);
    body.journalLines[0].credit = '5.00';
    const both = await post(body);
    expect(both.status).toBe(400);
    expect(both.body.error.fields).toHaveProperty('journalLines.0');

    const body2 = jvBody(seed);
    body2.journalLines.push({ accountId: String(seed.accounts.CASH._id) });
    const neither = await post(body2);
    expect(neither.status).toBe(400);
  });

  it('needs a matching party on Customers / Suppliers lines', async () => {
    const noParty = await post(
      jvBody(seed, {
        journalLines: [
          { accountId: String(seed.accounts.CUSTOMERS._id), debit: '10.00' },
          { accountId: String(seed.accounts.SALES._id), credit: '10.00' },
        ],
      }),
    );
    expect(noParty.status).toBe(422);
    expect(noParty.body.error.fields).toHaveProperty('journalLines.0.partyId');

    const wrongType = await post(
      jvBody(seed, {
        journalLines: [
          {
            accountId: String(seed.accounts.CUSTOMERS._id),
            partyId: String(seed.parties['Desert Metals']._id),
            debit: '10.00',
          },
          { accountId: String(seed.accounts.SALES._id), credit: '10.00' },
        ],
      }),
    );
    expect(wrongType.status).toBe(422);
  });
});

describe('Round Off (company setting)', () => {
  it('rounds the invoice total to 1.00 and posts the difference to Round Off', async () => {
    await Company.updateOne({}, { $set: { 'settings.totalRounding': '1.00' } });
    const res = await post(siWorkedExample(seed));
    expect(res.status).toBe(201);
    expect(res.body.totals).toMatchObject({ total: '1567.00', roundOff: '0.17' });
    expect(describeRows(res.body.ledger)).toEqual([
      'Dr 1100 Customers 1567.00',
      'Cr 4000 Sales 1492.22',
      'Cr 2100 VAT Output 74.61',
      'Cr 5900 Round Off 0.17',
    ]);
  });

  it('rounds down to 0.05 with a debit to Round Off', async () => {
    await Company.updateOne({}, { $set: { 'settings.totalRounding': '0.05' } });
    const res = await post(siWorkedExample(seed)); // 1566.83 → nearest 0.05 is 1566.85
    expect(res.body.totals).toMatchObject({ total: '1566.85', roundOff: '0.02' });

    const pi = await post(
      piBody(seed, { lines: [{ itemId: String(seed.items['Item B']._id), qty: '1', rate: '0.42' }] }),
    );
    // 0.42 + VAT 0.02 = 0.44 → 0.45 for the supplier: Dr Round Off 0.01 balances it
    expect(pi.body.totals).toMatchObject({ total: '0.45', roundOff: '0.01' });
    expect(describeRows(pi.body.ledger)).toContain('Dr 5900 Round Off 0.01');
  });
});

describe('credit limit', () => {
  it('blocks a sales invoice that takes the customer over the limit', async () => {
    const big = siWorkedExample(seed, {
      lines: [{ itemId: String(seed.items['Item A']._id), qty: '400', rate: '125.50' }], // 52,710.00 incl. VAT
    });
    const res = await post(big);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CREDIT_LIMIT_EXCEEDED');
  });

  it('only warns when the company is set to warn', async () => {
    await Company.updateOne({}, { $set: { 'settings.creditLimitMode': 'warn' } });
    const big = siWorkedExample(seed, {
      lines: [{ itemId: String(seed.items['Item A']._id), qty: '400', rate: '125.50' }],
    });
    const res = await post(big);
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual([expect.stringMatching(/credit limit/i)]);
  });
});
