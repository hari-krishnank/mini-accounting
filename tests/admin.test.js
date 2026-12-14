import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';

useTestDb();
const app = createApp({ loginRateLimit: 1000 });

let seed;
const tokens = {};
beforeEach(async () => {
  seed = await seedBase();
  for (const who of ['admin', 'accountant', 'viewer']) {
    tokens[who] = (await login(app, `${who}@demo.test`)).token;
  }
});

const id = (doc) => String(doc._id);
const api = (who, code = 'DXB') => as(app, tokens[who], seed.branches[code]._id);

describe('users', () => {
  it('admin lists users with their role in each branch, without password hashes', async () => {
    const res = await api('admin').get('/api/v1/users');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(4);
    const acc = res.body.data.find((u) => u.email === 'accountant@demo.test');
    expect(acc.branchRoles.map((br) => `${br.branch.code}:${br.role.name}`).sort()).toEqual([
      'AUH:Viewer',
      'DXB:Accountant',
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  it('only admin.users may manage users', async () => {
    expect((await api('accountant').get('/api/v1/users')).status).toBe(403);
    expect((await api('viewer').get('/api/v1/users')).status).toBe(403);
  });

  it('creates a user with a different role per branch, who can then log in', async () => {
    const res = await api('admin')
      .post('/api/v1/users')
      .send({
        name: 'Sara',
        email: 'Sara@Demo.test',
        password: 'Sara@1234',
        branchRoles: [
          { branchId: id(seed.branches.SHJ), roleId: id(seed.roles.Clerk) },
          { branchId: id(seed.branches.DXB), roleId: id(seed.roles.Viewer) },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('sara@demo.test');

    const { res: loginRes } = await login(app, 'sara@demo.test', 'Sara@1234');
    expect(loginRes.status).toBe(200);
    expect(Object.fromEntries(loginRes.body.branches.map((b) => [b.code, b.role]))).toEqual({
      SHJ: 'Clerk',
      DXB: 'Viewer',
    });
  });

  it('refuses a duplicate email, two roles in one branch, unknown branches or roles, and short passwords', async () => {
    const base = { name: 'X', password: 'Long@enough1', branchRoles: [] };
    const dupEmail = await api('admin')
      .post('/api/v1/users')
      .send({ ...base, email: 'clerk@demo.test' });
    expect(dupEmail.status).toBe(409);

    const twoRoles = await api('admin')
      .post('/api/v1/users')
      .send({
        ...base,
        email: 'two@demo.test',
        branchRoles: [
          { branchId: id(seed.branches.DXB), roleId: id(seed.roles.Clerk) },
          { branchId: id(seed.branches.DXB), roleId: id(seed.roles.Viewer) },
        ],
      });
    expect(twoRoles.status).toBe(400);

    const unknown = await api('admin')
      .post('/api/v1/users')
      .send({
        ...base,
        email: 'unknown@demo.test',
        branchRoles: [{ branchId: '64b000000000000000000000', roleId: id(seed.roles.Clerk) }],
      });
    expect(unknown.status).toBe(422);

    const short = await api('admin')
      .post('/api/v1/users')
      .send({ ...base, email: 's@demo.test', password: 'short' });
    expect(short.status).toBe(400);
    expect(short.body.error.fields).toHaveProperty('password');
  });

  it('deactivating a user stops their login; an admin cannot deactivate themselves', async () => {
    const clerk = id(seed.users['clerk@demo.test']);
    const off = await api('admin').patch(`/api/v1/users/${clerk}`).send({ isActive: false });
    expect(off.status).toBe(200);
    expect((await login(app, 'clerk@demo.test')).res.status).toBe(401);

    const self = await api('admin')
      .patch(`/api/v1/users/${id(seed.users['admin@demo.test'])}`)
      .send({ isActive: false });
    expect(self.status).toBe(422);
    expect(self.body.error.code).toBe('LOCKOUT');
  });

  it('changes a password', async () => {
    const clerk = id(seed.users['clerk@demo.test']);
    await api('admin').patch(`/api/v1/users/${clerk}`).send({ password: 'New@Pass123' });
    expect((await login(app, 'clerk@demo.test', 'Clerk@123')).res.status).toBe(401);
    expect((await login(app, 'clerk@demo.test', 'New@Pass123')).res.status).toBe(200);
  });
});

describe('roles and the permission tick grid', () => {
  it('lists permissions grouped by module, and roles with their permissions', async () => {
    const perms = await api('admin').get('/api/v1/permissions');
    expect(perms.status).toBe(200);
    const voucher = perms.body.find((g) => g.module === 'voucher');
    expect(voucher.permissions).toContain('voucher.post');

    const roles = await api('admin').get('/api/v1/roles');
    expect(roles.body.map((r) => r.name)).toEqual(['Accountant', 'Admin', 'Clerk', 'Viewer']);
  });

  it('a change takes effect on the next request (permissions are not cached in the token)', async () => {
    const accountantRole = seed.roles.Accountant;
    const without = accountantRole.permissions.filter((p) => p !== 'master.manage');

    expect(
      (await api('accountant').post('/api/v1/taxes').send({ name: 'Before', ratePct: '1' })).status,
    ).toBe(201);
    const put = await api('admin')
      .put(`/api/v1/roles/${id(accountantRole)}/permissions`)
      .send({ permissions: without });
    expect(put.status).toBe(200);
    expect(put.body.permissions).not.toContain('master.manage');
    expect((await api('accountant').post('/api/v1/taxes').send({ name: 'After', ratePct: '1' })).status).toBe(
      403,
    );
  });

  it('refuses unknown permissions', async () => {
    const res = await api('admin')
      .put(`/api/v1/roles/${id(seed.roles.Viewer)}/permissions`)
      .send({ permissions: ['voucher.view', 'voucher.fly'] });
    expect(res.status).toBe(400);
  });

  it('will not let the Admin role lose role management (lockout guard)', async () => {
    const res = await api('admin')
      .put(`/api/v1/roles/${id(seed.roles.Admin)}/permissions`)
      .send({ permissions: ['voucher.view'] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('LOCKOUT');
  });

  it('only admin.roles may change roles', async () => {
    const res = await api('accountant')
      .put(`/api/v1/roles/${id(seed.roles.Viewer)}/permissions`)
      .send({ permissions: ['voucher.view'] });
    expect(res.status).toBe(403);
  });
});
