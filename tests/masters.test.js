import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { Item, Party } from '../src/models/index.js';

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

const branch = (code) => seed.branches[code]._id;
const api = (who, code = 'DXB') => as(app, tokens[who], branch(code));

describe('chart of accounts', () => {
  it('has the 13 system accounts and 3 extra accounts from the seed', async () => {
    const res = await api('viewer').get('/api/v1/accounts');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(16);
    const system = res.body.data.filter((a) => a.isSystem);
    expect(system.map((a) => a.systemKey).sort()).toEqual(
      [
        'BANK',
        'CAPITAL',
        'CASH',
        'CUSTOMERS',
        'DISCOUNT_ALLOWED',
        'PURCHASES',
        'PURCHASE_RETURNS',
        'ROUND_OFF',
        'SALES',
        'SALES_RETURNS',
        'SUPPLIERS',
        'VAT_INPUT',
        'VAT_OUTPUT',
      ].sort(),
    );
    expect(res.body.data[0]).toEqual({
      id: expect.any(String),
      code: '1000',
      name: 'Cash',
      group: 'Asset',
      systemKey: 'CASH',
      isSystem: true,
      isActive: true,
    });
  });

  it('filters by group and searches by code or name', async () => {
    const income = await api('viewer').get('/api/v1/accounts?group=Income');
    expect(income.body.data.map((a) => a.name)).toEqual(['Sales', 'Sales Returns']);
    const search = await api('viewer').get('/api/v1/accounts?q=vat');
    expect(search.body.data.map((a) => a.code)).toEqual(['1200', '2100']);
  });

  it('creates an account and refuses a duplicate code', async () => {
    const created = await api('accountant')
      .post('/api/v1/accounts')
      .send({ code: '5400', name: 'Utilities', group: 'Expense' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      code: '5400',
      name: 'Utilities',
      group: 'Expense',
      isSystem: false,
    });

    const dup = await api('accountant')
      .post('/api/v1/accounts')
      .send({ code: '5400', name: 'Other', group: 'Expense' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DUPLICATE');
  });

  it('lets a system account be renamed but not regrouped, recoded or deactivated', async () => {
    const id = String(seed.accounts.SALES._id);
    const rename = await api('admin').patch(`/api/v1/accounts/${id}`).send({ name: 'Sales Revenue' });
    expect(rename.status).toBe(200);
    expect(rename.body.name).toBe('Sales Revenue');

    for (const change of [{ group: 'Expense' }, { code: '9999' }, { isActive: false }]) {
      const res = await api('admin').patch(`/api/v1/accounts/${id}`).send(change);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(Object.keys(res.body.error.fields)).toEqual(Object.keys(change));
    }
  });

  it('cannot invent a systemKey', async () => {
    const res = await api('admin')
      .post('/api/v1/accounts')
      .send({ code: '1300', name: 'Fake', group: 'Asset', systemKey: 'CASH' });
    expect(res.status).toBe(400);
  });
});

describe('masters are company-wide (shared by every branch)', () => {
  it('a party created in DXB is visible from AUH and SHJ', async () => {
    const created = await api('admin', 'DXB')
      .post('/api/v1/parties')
      .send({ type: 'customer', name: 'Shared Co' });
    expect(created.status).toBe(201);

    for (const [who, code] of [
      ['admin', 'AUH'],
      ['admin', 'SHJ'],
      ['accountant', 'AUH'],
    ]) {
      const res = await api(who, code).get('/api/v1/parties?q=Shared');
      expect(res.status).toBe(200);
      expect(res.body.data.map((p) => p.name)).toEqual(['Shared Co']);
    }
  });

  it('lists all company branches', async () => {
    const res = await api('viewer').get('/api/v1/branches');
    expect(res.status).toBe(200);
    expect(res.body.map((b) => b.code)).toEqual(['AUH', 'DXB', 'SHJ']);
  });
});

describe('who may change masters', () => {
  it('viewer and clerk can read but not create; accountant and admin can', async () => {
    const item = { name: 'Item X', price: '10.00', taxId: String(seed.taxes.vat5._id) };
    expect((await api('viewer').get('/api/v1/items')).status).toBe(200);
    expect((await api('clerk').get('/api/v1/items')).status).toBe(200);
    expect((await api('viewer').post('/api/v1/items').send(item)).status).toBe(403);
    expect((await api('clerk').post('/api/v1/items').send(item)).status).toBe(403);
    expect((await api('accountant').post('/api/v1/items').send(item)).status).toBe(201);
    expect(
      (
        await api('admin')
          .post('/api/v1/items')
          .send({ ...item, name: 'Item Y' })
      ).status,
    ).toBe(201);
  });
});

describe('money in masters', () => {
  it('takes and returns prices as decimal strings, stores whole cents', async () => {
    const res = await api('admin')
      .post('/api/v1/items')
      .send({ name: 'Widget', price: '125.5', taxId: String(seed.taxes.vat5._id) });
    expect(res.status).toBe(201);
    expect(res.body.price).toBe('125.50');
    expect(res.body.tax).toMatchObject({ name: 'VAT 5%', ratePct: '5' });
    const saved = await Item.findById(res.body.id).lean();
    expect(saved.priceCents).toBe(12550);
  });

  it('returns seeded prices exactly', async () => {
    const res = await api('viewer').get('/api/v1/items');
    const prices = Object.fromEntries(res.body.data.map((i) => [i.name, i.price]));
    expect(prices).toEqual({ 'Item A': '125.50', 'Item B': '99.99', 'Item C': '50.00' });
  });

  it.each(['12.345', '-1', 'abc', '1e3', '', 12.5])('rejects the amount %j', async (price) => {
    const res = await api('admin')
      .post('/api/v1/items')
      .send({ name: 'Bad', price, taxId: String(seed.taxes.vat5._id) });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toHaveProperty('price');
  });

  it('stores a party credit limit in cents and returns it with 2 decimals', async () => {
    const res = await api('admin')
      .post('/api/v1/parties')
      .send({ type: 'supplier', name: 'Limit Co', creditLimit: '50000' });
    expect(res.status).toBe(201);
    expect(res.body.creditLimit).toBe('50000.00');
    expect((await Party.findById(res.body.id).lean()).creditLimitCents).toBe(5_000_000);
  });
});

describe('parties, items and taxes', () => {
  it('filters parties by type, searches and paginates', async () => {
    const customers = await api('viewer').get('/api/v1/parties?type=customer');
    expect(customers.body.data.map((p) => p.name)).toEqual(['Al Noor Trading', 'Gulf Star LLC']);

    const search = await api('viewer').get('/api/v1/parties?q=noor');
    expect(search.body.data.map((p) => p.name)).toEqual(['Al Noor Trading']);

    const page2 = await api('viewer').get('/api/v1/parties?limit=3&page=2');
    expect(page2.body).toMatchObject({ page: 2, limit: 3, total: 4 });
    expect(page2.body.data).toHaveLength(1);
  });

  it('cannot change a party type after creation', async () => {
    const id = String(seed.parties['Al Noor Trading']._id);
    const res = await api('admin').patch(`/api/v1/parties/${id}`).send({ type: 'supplier' });
    expect(res.status).toBe(400);
  });

  it('refuses an item whose tax does not exist', async () => {
    const res = await api('admin')
      .post('/api/v1/items')
      .send({ name: 'No Tax', price: '1.00', taxId: '64b000000000000000000000' });
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toHaveProperty('taxId');
  });

  it('returns 404 for an unknown id and 400 for a malformed one', async () => {
    expect(
      (await api('admin').patch('/api/v1/parties/64b000000000000000000000').send({ name: 'x' })).status,
    ).toBe(404);
    expect((await api('admin').patch('/api/v1/parties/nope').send({ name: 'x' })).status).toBe(400);
  });

  it('lists and creates taxes', async () => {
    const list = await api('viewer').get('/api/v1/taxes');
    expect(list.body.data.map((t) => [t.name, t.ratePct])).toEqual([
      ['VAT 5%', '5'],
      ['Zero rated', '0'],
    ]);
    const created = await api('admin').post('/api/v1/taxes').send({ name: 'Reduced', ratePct: '2.5' });
    expect(created.status).toBe(201);
    expect((await api('admin').post('/api/v1/taxes').send({ name: 'Too much', ratePct: '120' })).status).toBe(
      400,
    );
  });
});

describe('financial year lock date and settings', () => {
  const fyUrl = () => `/api/v1/financial-years/${seed.fy._id}`;

  it('admin sets and clears the lock date; it shows in /me', async () => {
    const set = await api('admin').patch(fyUrl()).send({ lockDate: '2026-06-30' });
    expect(set.status).toBe(200);
    expect(set.body.lockDate).toBe('2026-06-30');
    const me = await api('admin').get('/api/v1/me');
    expect(me.body.activeFy.lockDate).toBe('2026-06-30');

    const clear = await api('admin').patch(fyUrl()).send({ lockDate: null });
    expect(clear.body.lockDate).toBeNull();
  });

  it('refuses a lock date outside the financial year', async () => {
    const res = await api('admin').patch(fyUrl()).send({ lockDate: '2025-12-31' });
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toHaveProperty('lockDate');
  });

  it('only admin.period may change it', async () => {
    const res = await api('accountant').patch(fyUrl()).send({ lockDate: '2026-03-31' });
    expect(res.status).toBe(403);
  });

  it('admin reads and updates company settings', async () => {
    const get = await api('admin').get('/api/v1/settings');
    expect(get.body).toEqual({ totalRounding: 'none', creditLimitMode: 'block', makerChecker: false });
    const set = await api('admin').patch('/api/v1/settings').send({ totalRounding: '0.05' });
    expect(set.body).toEqual({ totalRounding: '0.05', creditLimitMode: 'block', makerChecker: false });
    expect((await api('admin').patch('/api/v1/settings').send({ totalRounding: '0.10' })).status).toBe(400);
    expect((await api('accountant').patch('/api/v1/settings').send({ totalRounding: 'none' })).status).toBe(
      403,
    );
  });
});
