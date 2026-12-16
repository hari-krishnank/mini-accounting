// L3: audit report with filters and export; logins and failed logins are logged (SPEC.md §8.1, §12).
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { simpleSi } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { AuditLog } from '../src/models/index.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });
const A = '/api/v1/audit';

let seed;
beforeEach(async () => {
  seed = await seedBase();
});

describe('logins are audited', () => {
  it('a successful login, a wrong password and a logout each write a row with the IP', async () => {
    const ok = await login(app, 'clerk@demo.test');
    expect(ok.res.status).toBe(200);
    const bad = await login(app, 'clerk@demo.test', 'wrong-password');
    expect(bad.res.status).toBe(401);
    await request(app).post('/api/v1/auth/logout').set('Cookie', ok.cookie).expect(204);

    const rows = await AuditLog.find({ entity: 'auth' }).sort({ createdAt: 1, _id: 1 }).lean();
    expect(rows.map((r) => r.action)).toEqual(['auth.login', 'auth.login_failed', 'auth.logout']);
    const clerkId = String(seed.users['clerk@demo.test']._id);
    for (const r of rows) {
      expect(String(r.userId)).toBe(clerkId);
      expect(String(r.companyId)).toBe(String(seed.company._id));
      expect(r.entityLabel).toBe('clerk@demo.test');
      expect(r.ip).toBeTruthy();
      expect(r.branchId).toBeNull();
    }
    expect(rows[1].reason).toBe('Wrong password');
  });

  it('an unknown email is refused the same way and writes no company row', async () => {
    const res = await login(app, 'nobody@demo.test', 'whatever-123');
    expect(res.res.status).toBe(401);
    expect(res.res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await AuditLog.countDocuments({ entity: 'auth' })).toBe(0);
  });

  it('a deactivated user is refused and the failure is logged', async () => {
    const admin = await login(app, 'admin@demo.test');
    const clerkId = String(seed.users['clerk@demo.test']._id);
    await as(app, admin.token, seed.branches.DXB._id)
      .patch(`/api/v1/users/${clerkId}`)
      .send({ isActive: false })
      .expect(200);
    const res = await login(app, 'clerk@demo.test');
    expect(res.res.status).toBe(401);
    const row = await AuditLog.findOne({ action: 'auth.login_failed' }).lean();
    expect(row.reason).toBe('User is inactive');
  });
});

describe('GET /audit', () => {
  let tokens;
  const api = (who = 'accountant', code = 'DXB') => as(app, tokens[who], seed.branches[code]._id);

  beforeEach(async () => {
    tokens = {};
    for (const who of ['admin', 'accountant', 'clerk', 'viewer']) {
      tokens[who] = (await login(app, `${who}@demo.test`)).token;
    }
    await login(app, 'viewer@demo.test', 'bad-password-1');
    const si = await api().post('/api/v1/vouchers').send(simpleSi(seed)).expect(201);
    await api()
      .post(`/api/v1/vouchers/${si.body.id}/cancel`)
      .send({ reason: 'Duplicate invoice' })
      .expect(200);
    await api('admin', 'AUH').post('/api/v1/vouchers').send(simpleSi(seed)).expect(201);
  });

  it('lists this branch’s rows and company-wide rows, newest first, with server paging', async () => {
    const res = await api().get(A);
    expect(res.status).toBe(200);
    const actions = res.body.data.map((r) => r.action);
    expect(actions.slice(0, 3)).toEqual(['voucher.cancel', 'voucher.post', 'voucher.create']);
    expect(actions.filter((a) => a === 'auth.login')).toHaveLength(4);
    expect(actions).toContain('auth.login_failed');
    // The AUH voucher is not in the DXB report.
    expect(res.body.data.filter((r) => r.entity === 'voucher')).toHaveLength(3);
    expect(res.body.total).toBe(res.body.data.length);

    const cancel = res.body.data[0];
    expect(cancel).toMatchObject({
      action: 'voucher.cancel',
      entity: 'voucher',
      entityLabel: 'DXB-SI-2026-00001',
      user: { name: 'Accountant' },
      branch: { code: 'DXB' },
      reason: 'Duplicate invoice',
    });
    expect(cancel.diff).toEqual(
      expect.arrayContaining([{ path: 'status', old: 'posted', new: 'cancelled' }]),
    );

    const page = await api().get(`${A}?limit=2&page=2`);
    expect(page.body.data.map((r) => r.id)).toEqual(res.body.data.slice(2, 4).map((r) => r.id));
  });

  it('filters by action, entity, user, text and date', async () => {
    const failed = await api().get(`${A}?action=auth.login_failed`);
    expect(failed.body.data).toHaveLength(1);
    expect(failed.body.data[0].user.name).toBe('Viewer');

    const vouchers = await api().get(`${A}?entity=voucher`);
    expect(vouchers.body.total).toBe(3);

    const viewerId = String(seed.users['viewer@demo.test']._id);
    const byUser = await api().get(`${A}?userId=${viewerId}`);
    expect(byUser.body.data.map((r) => r.action).sort()).toEqual(['auth.login', 'auth.login_failed']);

    const text = await api().get(`${A}?q=duplicate`);
    expect(text.body.data.map((r) => r.action)).toEqual(['voucher.cancel']);

    expect((await api().get(`${A}?to=2020-01-01`)).body.total).toBe(0);
    const today = new Date().toISOString().slice(0, 10);
    expect((await api().get(`${A}?from=${today}&to=${today}`)).body.total).toBe(
      (await api().get(A)).body.total,
    );
  });

  it('exports CSV and Excel with every matching row', async () => {
    const csv = await api().get(`${A}?format=csv&entity=voucher`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('When,User,Action,Entity,Record,Branch,IP,Reason,Changes');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('voucher.cancel');
    expect(lines[1]).toContain('status: posted → cancelled');

    const xlsx = await api().get(`${A}?format=xlsx`);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
  });

  it('needs audit.view', async () => {
    expect((await api('clerk').get(A)).status).toBe(403);
    expect((await api('viewer').get(A)).status).toBe(403);
    expect((await api('accountant', 'AUH').get(A)).status).toBe(403); // a Viewer there
    expect((await api('admin', 'AUH').get(A)).status).toBe(200);
  });

  it('there is still no route that changes an audit row', async () => {
    const [row] = (await api().get(A)).body.data;
    for (const method of ['put', 'patch', 'delete']) {
      expect((await api()[method](`${A}/${row.id}`)).status).toBe(404);
    }
  });
});
