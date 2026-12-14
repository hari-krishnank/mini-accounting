// Ledger rows for each voucher type (SPEC.md §7). Pure functions: no database access.
// Every builder returns rows: [{ accountId, partyId, debitCents, creditCents }].
import { AppError } from '../utils/AppError.js';
import { formatCents } from './money.js';

const dr = (accountId, cents, partyId = null) => ({ accountId, partyId, debitCents: cents, creditCents: 0 });
const cr = (accountId, cents, partyId = null) => ({ accountId, partyId, debitCents: 0, creditCents: cents });

/**
 * Item vouchers. `party` is the side the party sits on; the income/expense and VAT rows
 * go on the other side.
 *   SI: Dr Customer (total)            / Cr Sales (net), VAT Output (vat)
 *   PI: Dr Purchases (net), VAT Input  / Cr Supplier (total)
 *   CN: Dr Sales Returns, VAT Output   / Cr Customer (total)
 *   DN: Dr Supplier (total)            / Cr Purchase Returns, VAT Input
 */
const ITEM_RULES = {
  SI: { partySide: 'dr', control: 'CUSTOMERS', net: 'SALES', vat: 'VAT_OUTPUT' },
  PI: { partySide: 'cr', control: 'SUPPLIERS', net: 'PURCHASES', vat: 'VAT_INPUT' },
  CN: { partySide: 'cr', control: 'CUSTOMERS', net: 'SALES_RETURNS', vat: 'VAT_OUTPUT' },
  DN: { partySide: 'dr', control: 'SUPPLIERS', net: 'PURCHASE_RETURNS', vat: 'VAT_INPUT' },
};

function itemRows(type, v, acc) {
  const rule = ITEM_RULES[type];
  const { netCents, vatCents, roundOffCents, totalCents } = v.totals;
  const partyRow = rule.partySide === 'dr' ? dr : cr;
  const otherRow = rule.partySide === 'dr' ? cr : dr;

  const rows = [
    partyRow(acc[rule.control], totalCents, v.partyId),
    otherRow(acc[rule.net], netCents),
    otherRow(acc[rule.vat], vatCents),
  ];
  // Round Off goes on whichever side makes the voucher balance.
  if (roundOffCents > 0) rows.push(otherRow(acc.ROUND_OFF, roundOffCents));
  if (roundOffCents < 0) rows.push(partyRow(acc.ROUND_OFF, -roundOffCents));
  // Debits first, then credits: the order an accountant reads a journal in.
  return [...rows.filter((r) => r.debitCents), ...rows.filter((r) => !r.debitCents)];
}

/**
 * RV: Dr Cash/Bank (amount), Dr Discount Allowed (discount) / Cr Customer (amount + discount)
 * PV: Dr Supplier (amount) / Cr Cash/Bank (amount)
 */
function cashRows(type, v, acc) {
  const { amountCents, discountAllowedCents = 0 } = v;
  if (type === 'RV') {
    return [
      dr(v.cashBankAccountId, amountCents),
      dr(acc.DISCOUNT_ALLOWED, discountAllowedCents),
      cr(acc.CUSTOMERS, amountCents + discountAllowedCents, v.partyId),
    ];
  }
  return [dr(acc.SUPPLIERS, amountCents, v.partyId), cr(v.cashBankAccountId, amountCents)];
}

function journalRows(v) {
  return v.journalLines.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debitCents: l.debitCents,
    creditCents: l.creditCents,
  }));
}

/**
 * Builds the ledger rows of a voucher.
 * @param v   the voucher with server-computed amounts (cents) and ids
 * @param acc system account ids by systemKey: { CUSTOMERS, SALES, VAT_OUTPUT, … }
 */
export function buildRows(v, acc) {
  let rows;
  if (ITEM_RULES[v.type]) rows = itemRows(v.type, v, acc);
  else if (v.type === 'RV' || v.type === 'PV') rows = cashRows(v.type, v, acc);
  else if (v.type === 'JV') rows = journalRows(v);
  else throw new AppError('VALIDATION_ERROR', 400, `Unknown voucher type ${v.type}`);

  // Zero rows (e.g. VAT on zero-rated lines) are left out.
  return rows.filter((r) => r.debitCents > 0 || r.creditCents > 0).map((r, seq) => ({ ...r, seq }));
}

/**
 * Debit must equal credit, or nothing is saved (SPEC.md §7.1).
 * Called by preview, create, post and edit.
 */
export function assertBalanced(rows) {
  const unbalanced = (message) => new AppError('UNBALANCED', 422, message, { totals: message });

  for (const r of rows) {
    const okAmounts = [r.debitCents, r.creditCents].every((c) => Number.isInteger(c) && c >= 0);
    const oneSide = r.debitCents > 0 !== r.creditCents > 0;
    if (!okAmounts || !oneSide) throw unbalanced('Each ledger row needs exactly one positive side');
  }
  if (rows.length < 2) throw unbalanced('A voucher needs at least two ledger rows');

  const debit = rows.reduce((t, r) => t + r.debitCents, 0);
  const credit = rows.reduce((t, r) => t + r.creditCents, 0);
  if (debit !== credit) {
    throw unbalanced(`Debit ${formatCents(debit)} ≠ Credit ${formatCents(credit)}`);
  }
  if (debit === 0) throw unbalanced('The voucher total is zero');
  return { debitCents: debit, creditCents: credit };
}
