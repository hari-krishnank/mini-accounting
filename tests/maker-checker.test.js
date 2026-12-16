// T16 (L3): when maker–checker is on, the voucher author cannot post their own work.
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { simpleSi } from './helpers/factory.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
let admin;
let accountant;
beforeEach(async () => {
  seed = await seedBase();
  const [adminLogin, accountantLogin] = await Promise.all([
    login(app, 'admin@demo.test'),
    login(app, 'accountant@demo.test'),
  ]);
  admin = () => as(app, adminLogin.token, seed.branches.DXB._id);
  accountant = () => as(app, accountantLogin.token, seed.branches.DXB._id);
  const enabled = await admin().patch('/api/v1/settings').send({ makerChecker: true });
  expect(enabled.status).toBe(200);
  expect(enabled.body.makerChecker).toBe(true);
});

describe('T16: maker–checker', () => {
  it('blocks direct self-posting and lets a different approver post the maker’s draft', async () => {
    const direct = await accountant().post('/api/v1/vouchers').send(simpleSi(seed));
    expect(direct.status).toBe(403);
    expect(direct.body.error.code).toBe('SELF_APPROVAL');

    const draft = await accountant()
      .post('/api/v1/vouchers')
      .send({ ...simpleSi(seed), post: false });
    expect(draft.status).toBe(201);
    const ownPost = await accountant().post(`/api/v1/vouchers/${draft.body.id}/post`);
    expect(ownPost.status).toBe(403);
    expect(ownPost.body.error.code).toBe('SELF_APPROVAL');

    const approved = await admin().post(`/api/v1/vouchers/${draft.body.id}/post`);
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('posted');
    expect(approved.body.postedBy.email).toBeUndefined(); // DTO deliberately exposes names only.
  });

  it('does not change normal posting while the setting is off', async () => {
    await admin().patch('/api/v1/settings').send({ makerChecker: false });
    const posted = await accountant().post('/api/v1/vouchers').send(simpleSi(seed));
    expect(posted.status).toBe(201);
  });
});
