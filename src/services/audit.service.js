// The audit log (SPEC.md §12). Always called with the session of the change it records.
import mongoose from 'mongoose';
import { AuditLog, User } from '../models/index.js';
import { diff } from '../utils/diff.js';
import { inTransaction } from '../utils/transaction.js';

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
