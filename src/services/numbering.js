// Voucher numbers (SPEC.md §9): DXB-SI-2026-00001
// One counter per company + branch + type + financial year.
import { Counter } from '../models/index.js';

export function formatNumber(branchCode, type, fyLabel, seq) {
  return `${branchCode}-${type}-${fyLabel}-${String(seq).padStart(5, '0')}`;
}

/**
 * Takes the next number. MUST run inside the voucher's transaction (pass its session):
 * if the save fails, the increment is rolled back with it, so no number is lost.
 * Concurrent saves conflict on the counter document; withTransaction retries them,
 * so each one gets the next number in turn.
 */
export async function takeNumber({ companyId, branchId, branchCode, type, fy }, session) {
  if (!session) throw new Error('takeNumber must run inside a transaction');
  const counter = await Counter.findOneAndUpdate(
    { companyId, branchId, type, fyId: fy._id },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, session, lean: true },
  );
  return formatNumber(branchCode, type, fy.label, counter.seq);
}

/** The number the next save would get. Reads only; never increments. */
export async function peekNumber({ companyId, branchId, branchCode, type, fy }) {
  const counter = await Counter.findOne({ companyId, branchId, type, fyId: fy._id }).select('seq').lean();
  return formatNumber(branchCode, type, fy.label, (counter?.seq ?? 0) + 1);
}
