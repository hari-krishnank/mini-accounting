import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { useTestDb } from './helpers/setup.js';
import { login, refreshCookie, as } from './helpers/auth.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { RefreshToken, Party } from '../src/models/index.js';
import { env } from '../src/config/env.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 }); // the limiter itself has its own test below

let seed;
beforeEach(async () => {
  seed = await seedBase();
});

const DXB = () => seed.branches.DXB._id;
const AUH = () => seed.branches.AUH._id;
const SHJ = () => seed.branches.SHJ._id;

describe('POST /auth/login', () => {
  it('returns an access token, the user and their branches with roles, and sets the refresh cookie', async () => {
    const { res, cookie } = await login(app, 'accountant@demo.test');

    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ name: 'Accountant', email: 'accountant@demo.test' });
    expect(res.body.user.passwordHash).toBeUndefined();
    const roles = Object.fromEntries(res.body.branches.map((b) => [b.code, b.role]));
    expect(roles).toEqual({ DXB: 'Accountant', AUH: 'Viewer' });

    const raw = [].concat(res.headers['set-cookie']).find((c) => c.startsWith('rt='));
    expect(cookie).toMatch(/^rt=.+/);
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Path=\/api\/v1\/auth/i);
  });

  it('accepts the email in any case', async () => {
    const { res } = await login(app, 'ADMIN@Demo.Test', 'Admin@123');
    expect(res.status).toBe(200);
  });

  it('gives the same 401 for an unknown email and for a wrong password', async () => {
    const wrongEmail = await login(app, 'nobody@demo.test', 'Admin@123');
    const wrongPassword = await login(app, 'admin@demo.test', 'not-the-password');

    expect(wrongEmail.res.status).toBe(401);
    expect(wrongPassword.res.status).toBe(401);
    expect(wrongEmail.res.body).toEqual(wrongPassword.res.body);
    expect(wrongEmail.res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongEmail.cookie).toBeNull();
  });

  it('rejects a body that is not { email, password }', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email', password: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(res.body.error.fields)).toEqual(expect.arrayContaining(['email', 'password']));
  });

  it('rate-limits login attempts', async () => {
    const limited = createApp({ loginRateLimit: 3 });
    for (let i = 0; i < 3; i++) await login(limited, 'admin@demo.test', 'wrong');
    const { res } = await login(limited, 'admin@demo.test', 'Admin@123');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('GET /me', () => {
  it('returns per-branch permissions: the accountant can post in DXB but not in AUH', async () => {
    const { token } = await login(app, 'accountant@demo.test');
    const res = await as(app, token).get('/api/v1/me');

    expect(res.status).toBe(200);
    const byCode = Object.fromEntries(res.body.branches.map((b) => [b.code, b]));
    expect(byCode.DXB.role).toBe('Accountant');
    expect(byCode.DXB.permissions).toContain('voucher.post');
    expect(byCode.AUH.role).toBe('Viewer');
    expect(byCode.AUH.permissions).not.toContain('voucher.post');
    expect(byCode.AUH.permissions).toContain('report.view');
    expect(byCode.SHJ).toBeUndefined();

    expect(res.body.company).toMatchObject({ name: 'Demo Trading LLC', baseCurrency: 'AED' });
    expect(res.body.activeFy).toMatchObject({
      label: '2026',
      startDate: '2026-01-01',
      endDate: '2026-12-31',
    });
  });

  it('needs a token', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('tells an expired token apart', async () => {
    const expired = jwt.sign(
      { sub: String(seed.users['admin@demo.test']._id), cid: String(seed.company._id) },
      env.JWT_ACCESS_SECRET,
      { expiresIn: -10 },
    );
    const res = await as(app, expired).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('rejects a token signed with another secret', async () => {
    const forged = jwt.sign(
      { sub: String(seed.users['admin@demo.test']._id), cid: String(seed.company._id) },
      'some-other-secret-1234567890',
    );
    const res = await as(app, forged).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('POST /auth/refresh', () => {
  it('rotates the refresh token and returns a new access token', async () => {
    const first = await login(app, 'admin@demo.test');

    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', first.cookie);
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    const next = refreshCookie(res);
    expect(next).toMatch(/^rt=.+/);
    expect(next).not.toBe(first.cookie);

    // The new access token works.
    const me = await as(app, res.body.accessToken).get('/api/v1/me');
    expect(me.status).toBe(200);
  });

  it('treats reuse of an old refresh token as theft and revokes the whole family', async () => {
    const first = await login(app, 'admin@demo.test');
    const r1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', first.cookie);
    const second = refreshCookie(r1);

    // The old token is used again (e.g. stolen): rejected…
    const reuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', first.cookie);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_INVALID');

    // …and the newer token from the same login no longer works either.
    const afterReuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', second);
    expect(afterReuse.status).toBe(401);

    const open = await RefreshToken.countDocuments({ revokedAt: null });
    expect(open).toBe(0);
  });

  it('rejects a missing or unknown refresh token', async () => {
    const none = await request(app).post('/api/v1/auth/refresh');
    expect(none.status).toBe(401);
    const unknown = await request(app).post('/api/v1/auth/refresh').set('Cookie', 'rt=made-up-token');
    expect(unknown.status).toBe(401);
  });

  it('stores only a hash of the refresh token', async () => {
    const { cookie } = await login(app, 'admin@demo.test');
    const token = cookie.slice('rt='.length);
    const rows = await RefreshToken.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).not.toContain(token);
  });
});

describe('POST /auth/logout', () => {
  it('revokes the refresh token and clears the cookie', async () => {
    const { token, cookie } = await login(app, 'admin@demo.test');
    const res = await as(app, token).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(204);
    expect([].concat(res.headers['set-cookie']).join(';')).toMatch(/rt=;/);

    const again = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    expect(again.status).toBe(401);
  });
});

describe('auth → tenant → permit chain (on real master routes)', () => {
  it('needs a token', async () => {
    const res = await as(app, null, DXB()).get('/api/v1/accounts');
    expect(res.status).toBe(401);
  });

  it('needs the X-Branch-Id header', async () => {
    const { token } = await login(app, 'viewer@demo.test');
    const res = await as(app, token).get('/api/v1/accounts');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BRANCH_REQUIRED');
  });

  it('refuses a branch the user has no role in', async () => {
    const { token } = await login(app, 'clerk@demo.test'); // Clerk in DXB only
    const res = await as(app, token, AUH()).get('/api/v1/accounts');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BRANCH_FORBIDDEN');
  });

  it('refuses a malformed branch id the same way', async () => {
    const { token } = await login(app, 'clerk@demo.test');
    const res = await as(app, token, 'not-an-id').get('/api/v1/accounts');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BRANCH_FORBIDDEN');
  });

  it('lets a viewer in DXB read masters', async () => {
    const { token } = await login(app, 'viewer@demo.test');
    const res = await as(app, token, DXB()).get('/api/v1/accounts');
    expect(res.status).toBe(200);
  });

  it('checks the permission of the role in the selected branch', async () => {
    const { token } = await login(app, 'accountant@demo.test');
    const party = { type: 'customer', name: 'New Customer' };
    const dxb = await as(app, token, DXB()).post('/api/v1/parties').send(party);
    const auh = await as(app, token, AUH())
      .post('/api/v1/parties')
      .send({ ...party, name: 'Other' });
    expect(dxb.status).toBe(201); // Accountant in DXB has master.manage
    expect(auh.status).toBe(403); // Viewer in AUH does not
    expect(auh.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'Missing permission master.manage' });
  });

  it('never takes company, branch, number, version or status from the body', async () => {
    const { token } = await login(app, 'admin@demo.test');
    const res = await as(app, token, DXB())
      .post('/api/v1/parties')
      .send({
        type: 'customer',
        name: 'Body Fields Ltd',
        companyId: '000000000000000000000000',
        branchId: String(SHJ()),
        number: 'DXB-SI-2026-99999',
        version: 7,
        status: 'posted',
      });
    expect(res.status).toBe(201);
    const saved = await Party.findById(res.body.id).lean();
    expect(String(saved.companyId)).toBe(String(seed.company._id));
    expect(saved).not.toHaveProperty('branchId');
    expect(saved).not.toHaveProperty('number');
  });

  it('refuses a user who has been deactivated, even with a valid token', async () => {
    const { token } = await login(app, 'viewer@demo.test');
    seed.users['viewer@demo.test'].isActive = false;
    await seed.users['viewer@demo.test'].save();
    const res = await as(app, token, DXB()).get('/api/v1/accounts');
    expect(res.status).toBe(401);
  });
});
