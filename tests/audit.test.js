// Audit trail: diff, immutability, history (SPEC.md §5.2, §12; T10)
import { describe, it, expect, beforeEach } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { login, as } from './helpers/auth.js';
import { siWorkedExample, simpleSi } from './helpers/factory.js';
import { createApp } from '../src/app.js';
import { seedBase } from '../seed/baseData.js';
import { AuditLog } from '../src/models/index.js';
import { diff } from '../src/utils/diff.js';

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
const api = (who, code = 'DXB') => as(app, tokens[who], seed.branches[code]._id);
const url = (id, suffix = '') => `/api/v1/vouchers/${id}${suffix}`;

async function editPosted() {
  const si = (await api('accountant').post('/api/v1/vouchers').send(siWorkedExample(seed))).body;
  const body = siWorkedExample(seed);
  delete body.post;
  body.lines[0].qty = '12';
  const res = await api('accountant').put(url(si.id)).set('If-Match', '1').send(body);
  expect(res.status).toBe(200);
  return { si, edited: res.body };
}

describe('diff()', () => {
  it('lists changed, added and removed dotted paths and ignores timestamps', () => {
    const before = { a: 1, totals: { total: '1.00' }, lines: [{ qty: '1' }], updatedAt: 'x', gone: true };
    const after = { a: 1, totals: { total: '2.00' }, lines: [{ qty: '1' }, { qty: '2' }], updatedAt: 'y' };
    expect(diff(before, after)).toEqual(
      expect.arrayContaining([
        { path: 'totals.total', old: '1.00', new: '2.00' },
        { path: 'lines.1.qty', old: null, new: '2' },
        { path: 'gone', old: true, new: null },
      ]),
    );
    expect(diff(before, after).some((d) => d.path === 'updatedAt' || d.path === 'a')).toBe(false);
    expect(diff(null, { x: 1 })).toEqual([{ path: 'x', old: null, new: 1 }]);
  });
});

describe('T10: audit of a posted edit', () => {
  it('stores before/after with a diff entry for the total', async () => {
    const { si, edited } = await editPosted();
    const row = await AuditLog.findOne({ entityId: si.id, action: 'voucher.update' }).lean();
    expect(row).toBeTruthy();
    expect(row.before.totals.total).toBe(si.totals.total);
    expect(row.after.totals.total).toBe(edited.totals.total);
    expect(row.before.totals.total).not.toBe(row.after.totals.total);
    expect(row.diff).toEqual(
      expect.arrayContaining([{ path: 'totals.total', old: si.totals.total, new: edited.totals.total }]),
    );
    expect(row.userName).toBeTruthy();
    expect(row.entityLabel).toBe(si.number);
  });

  it('audit rows cannot be changed or deleted', async () => {
    await editPosted();
    await expect(AuditLog.updateOne({}, { $set: { action: 'x' } })).rejects.toThrow(/cannot be changed/);
    await expect(AuditLog.updateMany({}, { $set: { action: 'x' } })).rejects.toThrow(/cannot be changed/);
    await expect(AuditLog.findOneAndUpdate({}, { action: 'x' })).rejects.toThrow(/cannot be changed/);
    await expect(AuditLog.deleteOne({})).rejects.toThrow(/cannot be changed/);
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/cannot be changed/);
    const doc = await AuditLog.findOne();
    doc.action = 'x';
    await expect(doc.save()).rejects.toThrow(/cannot be changed/);
    expect(await AuditLog.countDocuments({ action: 'x' })).toBe(0);
  });

  it('there is no route that edits or deletes audit rows', async () => {
    const row = (await editPosted()) && (await AuditLog.findOne().lean());
    for (const method of ['put', 'patch', 'delete']) {
      expect((await api('admin')[method](`/api/v1/audit/${row._id}`)).status).toBe(404);
    }
  });
});

describe('every voucher action is logged', () => {
  it('create, post, update, cancel and delete', async () => {
    const draft = (
      await api('clerk')
        .post('/api/v1/vouchers')
        .send(simpleSi(seed, { post: false }))
    ).body;
    await api('accountant').post(url(draft.id, '/post'));
    await api('accountant').post(url(draft.id, '/cancel')).send({ reason: 'Entered twice' });
    const other = (
      await api('clerk')
        .post('/api/v1/vouchers')
        .send(simpleSi(seed, { post: false }))
    ).body;
    await api('clerk').delete(url(other.id));

    const actions = (await AuditLog.find({ entityId: draft.id }).sort({ _id: 1 }).lean()).map(
      (r) => r.action,
    );
    expect(actions).toEqual(['voucher.create', 'voucher.post', 'voucher.cancel']);
    const cancel = await AuditLog.findOne({ entityId: draft.id, action: 'voucher.cancel' }).lean();
    expect(cancel.reason).toBe('Entered twice');

    const del = await AuditLog.findOne({ entityId: other.id, action: 'voucher.delete' }).lean();
    expect(del.before.id).toBe(other.id);
    expect(del.after).toBeNull();
  });

  it('a failed post leaves no audit row', async () => {
    const res = await api('accountant')
      .post('/api/v1/vouchers')
      .send(simpleSi(seed, { date: '2027-02-01' }));
    expect(res.status).toBe(422);
    // Logins are audited too (L3), so count only voucher rows.
    expect(await AuditLog.countDocuments({ entity: 'voucher' })).toBe(0);
  });
});

describe('master and admin changes are logged', () => {
  it('party update, lock date and settings', async () => {
    const party = seed.parties['Gulf Star LLC'];
    expect(
      (await api('accountant').patch(`/api/v1/parties/${party._id}`).send({ creditLimit: '9000.00' })).status,
    ).toBe(200);
    expect(
      (await api('admin').patch(`/api/v1/financial-years/${seed.fy._id}`).send({ lockDate: '2026-01-31' }))
        .status,
    ).toBe(200);
    expect((await api('admin').patch('/api/v1/settings').send({ creditLimitMode: 'warn' })).status).toBe(200);

    const partyRow = await AuditLog.findOne({ entity: 'party', entityId: String(party._id) }).lean();
    expect(partyRow.action).toBe('master.update');
    expect(partyRow.diff).toEqual(
      expect.arrayContaining([{ path: 'creditLimit', old: '0.00', new: '9000.00' }]),
    );
    expect(await AuditLog.countDocuments({ action: 'period.update' })).toBe(1);
    expect(await AuditLog.countDocuments({ action: 'settings.update' })).toBe(1);
  });

  it('user and role changes; password hashes never reach the log', async () => {
    const created = await api('admin')
      .post('/api/v1/users')
      .send({
        name: 'New Clerk',
        email: 'new@demo.test',
        password: 'Secret@123',
        branchRoles: [{ branchId: String(seed.branches.DXB._id), roleId: String(seed.roles.Clerk._id) }],
      });
    expect(created.status).toBe(201);
    const row = await AuditLog.findOne({ action: 'user.create' }).lean();
    expect(JSON.stringify(row)).not.toMatch(/passwordHash|Secret@123/);

    const perms = [...seed.roles.Viewer.permissions, 'audit.view'];
    expect(
      (
        await api('admin')
          .put(`/api/v1/roles/${seed.roles.Viewer._id}/permissions`)
          .send({ permissions: perms })
      ).status,
    ).toBe(200);
    expect(await AuditLog.countDocuments({ action: 'role.update' })).toBe(1);
  });
});

describe('GET /vouchers/:id/history', () => {
  it('newest first with diffs; needs audit.view; scoped to the branch', async () => {
    const { si } = await editPosted();
    const res = await api('accountant').get(url(si.id, '/history'));
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.action)).toEqual(['voucher.update', 'voucher.post', 'voucher.create']);
    expect(res.body.data[0].user.name).toBeTruthy();
    expect(res.body.data[0].diff.length).toBeGreaterThan(0);

    expect((await api('viewer').get(url(si.id, '/history'))).status).toBe(403);
    expect((await api('admin', 'AUH').get(url(si.id, '/history'))).status).toBe(404);
  });
});
