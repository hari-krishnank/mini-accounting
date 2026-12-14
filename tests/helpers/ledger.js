import mongoose from 'mongoose';
import { LedgerEntry } from '../../src/models/index.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));

/** Σdebit and Σcredit in cents for a filter. */
export async function sums(filter = {}) {
  const [r] = await LedgerEntry.aggregate([
    { $match: filter },
    { $group: { _id: null, dr: { $sum: '$debitCents' }, cr: { $sum: '$creditCents' }, n: { $sum: 1 } } },
  ]);
  return r ?? { dr: 0, cr: 0, n: 0 };
}

/** A party's balance in cents (debit − credit) across every branch. */
export async function partyBalance(partyId) {
  const { dr, cr } = await sums({ partyId: oid(partyId) });
  return dr - cr;
}

/** Ledger rows of one voucher as compact strings, e.g. "Dr 1100 Customers 1566.83". */
export function describeRows(ledger) {
  return ledger.map((r) =>
    Number(r.debit) > 0
      ? `Dr ${r.account.code} ${r.account.name} ${r.debit}`
      : `Cr ${r.account.code} ${r.account.name} ${r.credit}`,
  );
}
