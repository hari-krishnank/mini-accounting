// T9: every protected route against every demo role (SPEC.md §8.2).
// Writes send empty or deliberately stale bodies: an allowed role gets 400/404/409 (never 403),
// a denied role gets 403 FORBIDDEN before validation, so the matrix changes no data it relies on.
import { describe, it, expect, beforeAll } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';

useTestDb({ resetBeforeEach: false });
const app = createApp({ loginRateLimit: 1000 });

const ROLES = ['admin', 'accountant', 'clerk', 'viewer'];
const ALL = ROLES;
const MANAGERS = ['admin', 'accountant'];
const CREATORS = ['admin', 'accountant', 'clerk'];
const READERS = ['admin', 'accountant', 'viewer'];
const ADMIN = ['admin'];

let seed;
const tokens = {};
const ids = {};
beforeAll(async () => {
  const mongoose = (await import('mongoose')).default;
  await mongoose.connection.db.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  seed = await seedBase();
  for (const who of ROLES) tokens[who] = (await login(app, `${who}@demo.test`)).token;
  const posted = await as(app, tokens.accountant, seed.branches.DXB._id)
    .post('/api/v1/vouchers')
    .send(siWorkedExample(seed));
  ids.posted = posted.body.id;
  ids.account = String(seed.accounts.BANK._id);
  ids.party = String(seed.parties['Gulf Star LLC']._id);
  ids.item = String(seed.items['Item C']._id);
  ids.tax = String(seed.taxes.zero._id);
  ids.fy = String(seed.fy._id);
  ids.user = String(seed.users['clerk@demo.test']._id);
  ids.role = String(seed.roles.Viewer._id);
});

const edit = () => {
  const body = siWorkedExample(seed);
  delete body.post;
  return body;
};

// [method, path, allowed roles, body?, headers?]
const MATRIX = () => [
  ['get', '/me', ALL],
  ['get', '/branches', ALL],
  ['get', '/accounts', ALL],
  ['post', '/accounts', MANAGERS, {}],
  ['patch', `/accounts/${ids.account}`, MANAGERS, { code: 'x' }],
  ['get', '/parties', ALL],
  ['post', '/parties', MANAGERS, {}],
  ['patch', `/parties/${ids.party}`, MANAGERS, { creditLimit: 'x' }],
  ['get', '/items', ALL],
  ['post', '/items', MANAGERS, {}],
  ['patch', `/items/${ids.item}`, MANAGERS, { price: 'x' }],
  ['get', '/taxes', ALL],
  ['post', '/taxes', MANAGERS, {}],
  ['patch', `/taxes/${ids.tax}`, MANAGERS, { ratePct: 'x' }],
  ['get', '/financial-years', ALL],
  ['patch', `/financial-years/${ids.fy}`, ADMIN, { lockDate: 'x' }],
  ['get', '/settings', ADMIN],
  ['patch', '/settings', ADMIN, { totalRounding: 'x' }],
  ['get', '/users', ADMIN],
  ['post', '/users', ADMIN, {}],
  ['patch', `/users/${ids.user}`, ADMIN, { email: 'x' }],
  ['get', '/roles', ADMIN],
  ['get', '/permissions', ADMIN],
  ['put', `/roles/${ids.role}/permissions`, ADMIN, {}],

  ['get', '/vouchers', ALL],
  ['get', `/vouchers/${ids.posted}`, ALL],
  ['get', '/vouchers/next-number?type=SI', CREATORS],
  ['post', '/vouchers/preview', CREATORS, {}],
  ['post', '/vouchers', CREATORS, {}],
  ['put', `/vouchers/${ids.posted}`, MANAGERS, edit(), { 'If-Match': '99' }], // posted: voucher.edit; stale → 409
  ['post', `/vouchers/${ids.posted}/post`, MANAGERS], // already posted → 409
  ['post', `/vouchers/${ids.posted}/cancel`, MANAGERS, {}], // no reason → 400
  ['delete', `/vouchers/${ids.posted}`, CREATORS], // posted → 409 (clerk has voucher.delete)
  ['get', `/vouchers/${ids.posted}/history`, MANAGERS],

  ['get', '/reports/statement?partyId=' + ids.party, READERS],
  ['get', '/reports/trial-balance', READERS],
  ['get', '/reports/day-book', READERS],
  ['get', '/reports/profit-loss', READERS],
  ['get', '/reports/balance-sheet', READERS],
  ['get', '/reports/trial-balance?allBranches=true', ADMIN],
];

describe('T9: role × route matrix in DXB', () => {
  it('allowed roles never get 403; every other role gets 403 FORBIDDEN', async () => {
    const failures = [];
    for (const [method, path, allowed, body, headers] of MATRIX()) {
      for (const who of ROLES) {
        let req = as(app, tokens[who], seed.branches.DXB._id)[method](`/api/v1${path}`);
        for (const [k, v] of Object.entries(headers ?? {})) req = req.set(k, v);
        const res = body === undefined ? await req : await req.send(body);
        const ok = allowed.includes(who)
          ? res.status !== 403 && res.status < 500
          : res.status === 403 && res.body.error?.code === 'FORBIDDEN';
        if (!ok)
          failures.push(
            `${who} ${method.toUpperCase()} ${path} → ${res.status} ${res.body.error?.code ?? ''}`,
          );
      }
    }
    expect(failures).toEqual([]);
  });

  it('posting at create time needs voucher.post on top of voucher.create', async () => {
    const res = await as(app, tokens.clerk, seed.branches.DXB._id)
      .post('/api/v1/vouchers')
      .send(simpleSi(seed));
    expect(res.status).toBe(403);
    expect(res.body.error.message).toBe('Missing permission voucher.post');
  });
});

describe('T9: permissions follow the branch', () => {
  it('the accountant posts in DXB, is only a viewer in AUH, and has no role in SHJ', async () => {
    const dxb = as(app, tokens.accountant, seed.branches.DXB._id);
    const auh = as(app, tokens.accountant, seed.branches.AUH._id);
    const shj = as(app, tokens.accountant, seed.branches.SHJ._id);
    expect((await dxb.post('/api/v1/vouchers').send(simpleSi(seed))).status).toBe(201);
    expect((await auh.post('/api/v1/vouchers').send(simpleSi(seed))).status).toBe(403);
    expect((await auh.get('/api/v1/reports/trial-balance')).status).toBe(200);
    expect((await auh.get('/api/v1/vouchers')).status).toBe(200);
    expect((await shj.get('/api/v1/vouchers')).body.error.code).toBe('BRANCH_FORBIDDEN');
  });
});
