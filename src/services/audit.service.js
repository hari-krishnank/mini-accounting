// The audit log (SPEC.md §12). Always called with the session of the change it records.
import mongoose from 'mongoose';
import { AuditLog, User, Branch } from '../models/index.js';
import { diff } from '../utils/diff.js';
import { inTransaction } from '../utils/transaction.js';
import { fromDateString } from '../utils/dates.js';
import { containsRegex } from '../utils/pagination.js';

export async function log(
  { ctx, action, entity, entityId, entityLabel = '', before = null, after = null, reason = null },
  session,
) {
  await AuditLog.create(
    [
      {
        companyId: ctx.companyId,
        branchId: ctx.branchId ?? null,
        userId: ctx.userId,
        userName: ctx.userName ?? '',
        action,
        entity,
        entityId: String(entityId),
        entityLabel: entityLabel ?? '',
        before,
        after,
        diff: diff(before, after),
        reason,
        ip: ctx.ip ?? null,
        userAgent: ctx.userAgent ?? null,
      },
    ],
    { session },
  );
}

/** Audit rows for one record, newest first. */
export async function historyFor(ctx, entity, entityId) {
  const rows = await AuditLog.find({
    companyId: new mongoose.Types.ObjectId(String(ctx.companyId)),
    entity,
    entityId: String(entityId),
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  const users = await User.find({ _id: { $in: [...new Set(rows.map((r) => String(r.userId)))] } })
    .select('name')
    .lean();
  const nameById = new Map(users.map((u) => [String(u._id), u.name]));
  return {
    data: rows.map((r) => ({
      id: String(r._id),
      action: r.action,
      at: r.createdAt,
      user: { id: String(r.userId), name: nameById.get(String(r.userId)) ?? r.userName },
      reason: r.reason,
      diff: r.diff,
      before: r.before,
      after: r.after,
    })),
  };
}

/**
 * Runs a master/admin write and its audit row in one transaction.
 * fn(session) returns { id, label, before, after, result? }; result defaults to after.
 */
export function audited(ctx, { action, entity }, fn) {
  return inTransaction(async (session) => {
    const { id, label = '', before = null, after = null, result = after } = await fn(session);
    await log({ ctx, action, entity, entityId: id, entityLabel: label, before, after }, session);
    return result;
  });
}

// ── L3: audit report (GET /audit) ──────────────────────────────────────────────

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const DAY_MS = 24 * 60 * 60 * 1000;
/** An export holds every matching row up to this many; the JSON report is paged. */
export const EXPORT_MAX_ROWS = 10000;

/**
 * Rows of this branch plus the company-wide ones (masters, admin, logins have branchId null),
 * newest first. Read only: there is no API that changes or deletes an audit row.
 */
export async function report(ctx, { userId, action, entity, from, to, q, page, limit, format }) {
  const filter = { companyId: oid(ctx.companyId), branchId: { $in: [oid(ctx.branchId), null] } };
  if (userId) filter.userId = oid(userId);
  if (action) filter.action = action;
  if (entity) filter.entity = entity;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = fromDateString(from);
    if (to) filter.createdAt.$lt = new Date(fromDateString(to).getTime() + DAY_MS); // the whole day
  }
  if (q) {
    const rx = containsRegex(q);
    filter.$or = [{ entityLabel: rx }, { reason: rx }, { userName: rx }, { action: rx }, { ip: rx }];
  }
  const exporting = format && format !== 'json';
  const size = exporting ? EXPORT_MAX_ROWS : limit;
  const skip = exporting ? 0 : (page - 1) * limit;

  const [rows, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(size)
      .select(
        'createdAt userId userName action entity entityId entityLabel branchId ip userAgent reason diff',
      )
      .lean(),
    AuditLog.countDocuments(filter),
  ]);
  const ids = (key) => [
    ...new Set(
      rows
        .map((r) => r[key])
        .filter(Boolean)
        .map(String),
    ),
  ];
  const [users, branches] = await Promise.all([
    User.find({ _id: { $in: ids('userId') } })
      .select('name')
      .lean(),
    Branch.find({ _id: { $in: ids('branchId') } })
      .select('code')
      .lean(),
  ]);
  const userName = new Map(users.map((u) => [String(u._id), u.name]));
  const branchCode = new Map(branches.map((b) => [String(b._id), b.code]));

  return {
    data: rows.map((r) => ({
      id: String(r._id),
      at: r.createdAt,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      entityLabel: r.entityLabel,
      user: { id: String(r.userId), name: userName.get(String(r.userId)) ?? r.userName },
      branch: r.branchId ? { id: String(r.branchId), code: branchCode.get(String(r.branchId)) ?? '' } : null,
      ip: r.ip,
      userAgent: r.userAgent,
      reason: r.reason,
      diff: r.diff,
    })),
    page: exporting ? 1 : page,
    limit: size,
    total,
    truncated: exporting && total > EXPORT_MAX_ROWS,
  };
}

const show = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
const MAX_CHANGES_TEXT = 2000;

/** The CSV / XLSX table of an audit report. */
export function reportTable(r) {
  const changes = (d) => {
    const text = (d ?? []).map((c) => `${c.path}: ${show(c.old)} → ${show(c.new)}`).join('; ');
    return text.length > MAX_CHANGES_TEXT ? `${text.slice(0, MAX_CHANGES_TEXT)}…` : text;
  };
  const stamp = (at) => new Date(at).toISOString().slice(0, 19).replace('T', ' ');
  const text = (header, width = 14) => ({ header, type: 'text', width });
  return {
    filename: `audit-${stamp(new Date()).slice(0, 10)}`,
    title: 'Audit report (times in UTC)',
    columns: [
      text('When', 20),
      text('User', 16),
      text('Action', 18),
      text('Entity', 10),
      text('Record', 22),
      text('Branch', 8),
      text('IP', 16),
      text('Reason', 30),
      text('Changes', 80),
    ],
    rows: r.data.map((x) => [
      stamp(x.at),
      x.user.name,
      x.action,
      x.entity,
      x.entityLabel,
      x.branch?.code ?? '',
      x.ip ?? '',
      x.reason ?? '',
      changes(x.diff),
    ]),
  };
}
