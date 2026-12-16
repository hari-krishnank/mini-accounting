// The voucher engine (SPEC.md §9, §10). The only place that writes vouchers and ledger rows.
import mongoose from 'mongoose';
import {
  Voucher,
  LedgerEntry,
  Account,
  Party,
  Item,
  Tax,
  User,
  Branch,
  Company,
  FinancialYear,
} from '../models/index.js';
import { VOUCHER_TYPES } from '../constants/voucherTypes.js';
import { AppError } from '../utils/AppError.js';
import { toDateString, fromDateString } from '../utils/dates.js';
import { containsRegex } from '../utils/pagination.js';
import {
  toCents,
  fromCents,
  lineCalc,
  sumLines,
  roundTotal,
  roundCents,
  formatCents,
  Decimal,
} from './money.js';
import { buildRows, assertBalanced } from './posting.js';
import { takeNumber, peekNumber } from './numbering.js';
import * as audit from './audit.service.js';
import { inTransaction } from '../utils/transaction.js';
import { completenessIssues } from '../validators/voucher.validators.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const invalid = (fields, message = 'Some fields are invalid') =>
  new AppError('VALIDATION_ERROR', 422, message, fields);
const notFound = () => new AppError('NOT_FOUND', 404, 'Voucher not found');

// ── Lookups ─────────────────────────────────────────────────────────────────────

async function activeYear(companyId) {
  const fy = await FinancialYear.findOne({ companyId, isActive: true }).lean();
  if (!fy) throw new AppError('INVALID_STATE', 409, 'There is no active financial year');
  return fy;
}

async function systemAccounts(companyId) {
  const accounts = await Account.find({ companyId, systemKey: { $type: 'string' } })
    .select('systemKey')
    .lean();
  return Object.fromEntries(accounts.map((a) => [a.systemKey, a._id]));
}

/** Date checks for posting (SPEC.md §10): inside the active year, after the lock date. */
function assertPostableDate(date, fy) {
  if (date < fy.startDate || date > fy.endDate) {
    throw new AppError('DATE_OUTSIDE_FY', 422, `The date must be inside the financial year ${fy.label}`, {
      date: `Must be between ${toDateString(fy.startDate)} and ${toDateString(fy.endDate)}`,
    });
  }
  if (fy.lockDate && date <= fy.lockDate) {
    throw new AppError('PERIOD_LOCKED', 422, `The period up to ${toDateString(fy.lockDate)} is locked`, {
      date: `Must be after the lock date ${toDateString(fy.lockDate)}`,
    });
  }
}

/** A party's balance across the company; an edit leaves out the voucher's own current rows. */
async function partyBalanceCents(companyId, partyId, excludeVoucherId = null) {
  const match = { companyId: oid(companyId), partyId: oid(partyId) };
  if (excludeVoucherId) match.voucherId = { $ne: oid(excludeVoucherId) };
  const [r] = await LedgerEntry.aggregate([
    { $match: match },
    { $group: { _id: null, bal: { $sum: { $subtract: ['$debitCents', '$creditCents'] } } } },
  ]);
  return r?.bal ?? 0;
}

// ── Building a voucher from a request body ─────────────────────────────────────

async function resolveParty(ctx, body, typeInfo) {
  if (!body.partyId) return null;
  const party = await Party.findOne({ _id: body.partyId, companyId: ctx.companyId, isActive: true }).lean();
  if (!party) throw invalid({ partyId: 'Party not found' });
  if (typeInfo.partyType && party.type !== typeInfo.partyType) {
    throw invalid({ partyId: `Choose a ${typeInfo.partyType}` });
  }
  return party;
}

const localCents = (foreignCents, exchangeRate) => roundCents(new Decimal(foreignCents).times(exchangeRate));

async function buildItemLines(ctx, lines, exchangeRate) {
  const items = await Item.find({
    _id: { $in: lines.map((l) => l.itemId) },
    companyId: ctx.companyId,
    isActive: true,
  })
    .select('name taxId')
    .lean();
  const taxes = await Tax.find({ _id: { $in: items.map((i) => i.taxId) }, companyId: ctx.companyId })
    .select('ratePct')
    .lean();
  const itemById = new Map(items.map((i) => [String(i._id), i]));
  const taxById = new Map(taxes.map((t) => [String(t._id), t]));

  const errors = {};
  const built = lines.map((l, i) => {
    const item = itemById.get(l.itemId);
    if (!item) {
      errors[`lines.${i}.itemId`] = 'Item not found';
      return null;
    }
    const vatPct = taxById.get(String(item.taxId))?.ratePct ?? '0';
    const rateCents = toCents(l.rate);
    const fx = lineCalc({ qty: l.qty, rateCents, discountPct: l.discountPct, vatPct });
    // Convert each already-rounded foreign component; never convert an unrounded total.
    const calc = {
      amountCents: localCents(fx.amountCents, exchangeRate),
      discountCents: localCents(fx.discountCents, exchangeRate),
      netCents: localCents(fx.netCents, exchangeRate),
      vatCents: localCents(fx.vatCents, exchangeRate),
      totalCents: localCents(fx.totalCents, exchangeRate),
    };
    return {
      itemId: item._id,
      description: l.description || item.name,
      qty: l.qty,
      rateCents,
      discountPct: l.discountPct,
      vatPct,
      ...calc,
      fxRateCents: rateCents,
      fxAmountCents: fx.amountCents,
      fxDiscountCents: fx.discountCents,
      fxNetCents: fx.netCents,
      fxVatCents: fx.vatCents,
      fxTotalCents: fx.totalCents,
    };
  });
  if (Object.keys(errors).length) throw invalid(errors);
  return built;
}

async function buildJournalLines(ctx, lines, acc) {
  const accounts = await Account.find({
    _id: { $in: lines.map((l) => l.accountId) },
    companyId: ctx.companyId,
    isActive: true,
  })
    .select('systemKey')
    .lean();
  const partyIds = lines.map((l) => l.partyId).filter(Boolean);
  const parties = await Party.find({ _id: { $in: partyIds }, companyId: ctx.companyId, isActive: true })
    .select('type')
    .lean();
  const accountById = new Map(accounts.map((a) => [String(a._id), a]));
  const partyById = new Map(parties.map((p) => [String(p._id), p]));
  const controlType = { [String(acc.CUSTOMERS)]: 'customer', [String(acc.SUPPLIERS)]: 'supplier' };

  const errors = {};
  const built = lines.map((l, i) => {
    if (!accountById.has(l.accountId)) errors[`journalLines.${i}.accountId`] = 'Account not found';
    const party = l.partyId ? partyById.get(l.partyId) : null;
    if (l.partyId && !party) errors[`journalLines.${i}.partyId`] = 'Party not found';
    const needs = controlType[l.accountId];
    if (needs && (!party || party.type !== needs)) {
      errors[`journalLines.${i}.partyId`] = `Choose a ${needs} for this account`;
    }
    return {
      accountId: oid(l.accountId),
      partyId: l.partyId ? oid(l.partyId) : null,
      debitCents: toCents(l.debit),
      creditCents: toCents(l.credit),
      memo: l.memo ?? '',
    };
  });
  if (Object.keys(errors).length) throw invalid(errors);
  return built;
}

/**
 * Turns a validated request body into the voucher fields the server stores, computing every
 * amount itself. With forPosting, also checks dates and the credit limit and builds the
 * balanced ledger rows. Reads only; writes nothing.
 */
async function prepare(ctx, body, { forPosting, excludeVoucherId = null }) {
  const typeInfo = VOUCHER_TYPES[body.type];
  const [fy, acc, company] = await Promise.all([
    activeYear(ctx.companyId),
    systemAccounts(ctx.companyId),
    Company.findById(ctx.companyId).select('settings baseCurrency').lean(),
  ]);
  const date = fromDateString(body.date);
  if (forPosting) assertPostableDate(date, fy);

  const party = await resolveParty(ctx, body, typeInfo);
  const currency = party?.currency ?? company.baseCurrency;
  const isForeign = Boolean(party && currency !== company.baseCurrency);
  if (isForeign && !body.exchangeRate) {
    throw invalid({ exchangeRate: 'Enter the local-currency rate for this foreign party' });
  }
  const exchangeRate = isForeign ? body.exchangeRate : '1';
  const v = {
    companyId: oid(ctx.companyId),
    branchId: oid(ctx.branchId),
    fyId: fy._id,
    type: body.type,
    date,
    partyId: party?._id ?? null,
    currency,
    exchangeRate,
    _isForeign: isForeign,
    narration: body.narration ?? '',
    reference: body.reference ?? '',
    lines: [],
    journalLines: [],
    cashBankAccountId: null,
    amountCents: 0,
    discountAllowedCents: 0,
    allocations: [],
    totals: { amountCents: 0, discountCents: 0, netCents: 0, vatCents: 0, roundOffCents: 0, totalCents: 0 },
  };

  if (typeInfo.mode === 'items') {
    v.lines = await buildItemLines(ctx, body.lines ?? [], exchangeRate);
    const sum = sumLines(v.lines);
    const { roundedCents, roundOffCents } = roundTotal(sum.totalCents, company.settings.totalRounding);
    v.totals = { ...sum, roundOffCents, totalCents: roundedCents };
  } else if (typeInfo.mode === 'cash') {
    if (body.cashBankAccountId) {
      const ok = [String(acc.CASH), String(acc.BANK)].includes(body.cashBankAccountId);
      if (!ok) throw invalid({ cashBankAccountId: 'Choose Cash or Bank' });
      v.cashBankAccountId = oid(body.cashBankAccountId);
    }
    v.fxAmountCents = body.amount ? toCents(body.amount) : 0;
    v.fxDiscountAllowedCents = body.discountAllowed ? toCents(body.discountAllowed) : 0;
    v.amountCents = localCents(v.fxAmountCents, exchangeRate);
    v.discountAllowedCents = localCents(v.fxDiscountAllowedCents, exchangeRate);
    v.totals = {
      ...v.totals,
      amountCents: v.amountCents,
      discountCents: v.discountAllowedCents,
      totalCents: v.amountCents,
    };
    v.allocations = (body.allocations ?? []).map((a) => ({
      invoiceId: oid(a.invoiceId),
      fxAmountCents: toCents(a.amount),
      amountCents: localCents(toCents(a.amount), exchangeRate),
    }));
    const allocated = v.allocations.reduce((t, a) => t + a.amountCents, 0);
    if (allocated > v.amountCents + v.discountAllowedCents) {
      const max = formatCents(v.amountCents + v.discountAllowedCents);
      throw new AppError('OVER_ALLOCATED', 422, `The allocations add up to more than this voucher (${max})`, {
        allocations: `The allocations add up to ${formatCents(allocated)}; at most ${max}`,
      });
    }
  } else {
    v.journalLines = await buildJournalLines(ctx, body.journalLines ?? [], acc);
    const debit = v.journalLines.reduce((t, l) => t + l.debitCents, 0);
    v.totals = { ...v.totals, amountCents: debit, totalCents: debit };
  }

  const warnings = [];
  let rows = [];
  if (forPosting) {
    rows = buildRows(v, acc);
    assertBalanced(rows);

    if (v.type === 'SI' && party.creditLimitCents > 0) {
      const after =
        (await partyBalanceCents(ctx.companyId, party._id, excludeVoucherId)) + v.totals.totalCents;
      if (after > party.creditLimitCents) {
        const message = `This invoice takes ${party.name} to ${formatCents(after)}, over the credit limit of ${formatCents(party.creditLimitCents)}`;
        if (company.settings.creditLimitMode === 'block') {
          throw new AppError('CREDIT_LIMIT_EXCEEDED', 422, message, { partyId: message });
        }
        warnings.push(message);
      }
    }
  }
  return { v, rows, fy, party, warnings };
}

// ── DTOs ────────────────────────────────────────────────────────────────────────

async function namesFor(vouchers, ledger = []) {
  const ids = (key) => [
    ...new Set(
      vouchers
        .map((v) => v[key])
        .filter(Boolean)
        .map(String),
    ),
  ];
  const jl = vouchers.flatMap((v) => v.journalLines ?? []);
  const accountIds = [
    ...new Set([
      ...ledger.map((r) => String(r.accountId)),
      ...jl.map((l) => String(l.accountId)),
      ...vouchers
        .map((v) => v.cashBankAccountId)
        .filter(Boolean)
        .map(String),
    ]),
  ];
  const partyIds = [
    ...new Set([
      ...ids('partyId'),
      ...jl
        .map((l) => l.partyId)
        .filter(Boolean)
        .map(String),
      ...ledger
        .map((r) => r.partyId)
        .filter(Boolean)
        .map(String),
    ]),
  ];
  const userIds = [
    ...new Set(
      vouchers
        .flatMap((v) => [v.createdBy, v.postedBy, v.updatedBy])
        .filter(Boolean)
        .map(String),
    ),
  ];
  const voucherIds = [
    ...new Set(
      vouchers
        .flatMap((v) => [v.copiedFrom, ...(v.allocations ?? []).map((a) => a.invoiceId)])
        .filter(Boolean)
        .map(String),
    ),
  ];
  const [accounts, parties, users, branches, linked] = await Promise.all([
    Account.find({ _id: { $in: accountIds } })
      .select('code name')
      .lean(),
    Party.find({ _id: { $in: partyIds } })
      .select('name')
      .lean(),
    User.find({ _id: { $in: userIds } })
      .select('name')
      .lean(),
    Branch.find({ _id: { $in: ids('branchId') } })
      .select('code')
      .lean(),
    voucherIds.length
      ? Voucher.find({ _id: { $in: voucherIds } })
          .select('number date')
          .lean()
      : [],
  ]);
  const map = (list, f) => new Map(list.map((d) => [String(d._id), f(d)]));
  return {
    account: map(accounts, (a) => ({ id: String(a._id), code: a.code, name: a.name })),
    party: map(parties, (p) => ({ id: String(p._id), name: p.name })),
    user: map(users, (u) => ({ id: String(u._id), name: u.name })),
    branch: map(branches, (b) => ({ id: String(b._id), code: b.code })),
    voucher: map(linked, (x) => ({ id: String(x._id), number: x.number, date: toDateString(x.date) })),
  };
}

/** SI / PI only (L3): from the posted allocations summed in paidCents. Null for other vouchers. */
export function paymentStatus(v) {
  if (!['SI', 'PI'].includes(v.type) || v.status !== 'posted') return null;
  const paid = v.paidCents ?? 0;
  if (paid <= 0) return 'unpaid';
  return paid >= (v.totals?.totalCents ?? 0) ? 'paid' : 'partly_paid';
}

const lookup = (m, id) => (id ? (m.get(String(id)) ?? null) : null);

function voucherDto(v, ledger, names) {
  const t = v.totals ?? {};
  return {
    id: String(v._id),
    type: v.type,
    number: v.number,
    status: v.status,
    version: v.version,
    date: toDateString(v.date),
    branch: lookup(names.branch, v.branchId),
    party: lookup(names.party, v.partyId),
    currency: v.currency,
    exchangeRate: v.exchangeRate,
    narration: v.narration,
    reference: v.reference,
    lines: (v.lines ?? []).map((l) => ({
      itemId: String(l.itemId),
      description: l.description,
      qty: l.qty,
      rate: fromCents(l.fxRateCents ?? l.rateCents),
      discountPct: l.discountPct,
      vatPct: l.vatPct,
      amount: fromCents(l.fxAmountCents ?? l.amountCents),
      discount: fromCents(l.fxDiscountCents ?? l.discountCents),
      net: fromCents(l.fxNetCents ?? l.netCents),
      vat: fromCents(l.fxVatCents ?? l.vatCents),
      total: fromCents(l.fxTotalCents ?? l.totalCents),
      local: {
        amount: fromCents(l.amountCents),
        discount: fromCents(l.discountCents),
        net: fromCents(l.netCents),
        vat: fromCents(l.vatCents),
        total: fromCents(l.totalCents),
      },
    })),
    journalLines: (v.journalLines ?? []).map((l) => ({
      account: lookup(names.account, l.accountId),
      party: lookup(names.party, l.partyId),
      debit: fromCents(l.debitCents),
      credit: fromCents(l.creditCents),
      memo: l.memo,
    })),
    cashBankAccount: lookup(names.account, v.cashBankAccountId),
    amount: fromCents(v.fxAmountCents ?? v.amountCents),
    localAmount: fromCents(v.amountCents),
    discountAllowed: fromCents(v.fxDiscountAllowedCents ?? v.discountAllowedCents),
    totals: {
      amount: fromCents(t.amountCents),
      discount: fromCents(t.discountCents),
      net: fromCents(t.netCents),
      vat: fromCents(t.vatCents),
      roundOff: fromCents(t.roundOffCents),
      total: fromCents(t.totalCents),
    },
    paid: fromCents(v.paidCents),
    paymentStatus: paymentStatus(v),
    copiedFrom: v.copiedFrom
      ? (lookup(names.voucher, v.copiedFrom) ?? { id: String(v.copiedFrom), number: null })
      : null,
    allocations: (v.allocations ?? []).map((a) => {
      const invoice = lookup(names.voucher, a.invoiceId);
      return {
        invoiceId: String(a.invoiceId),
        number: invoice?.number ?? null,
        date: invoice?.date ?? null,
        amount: fromCents(a.fxAmountCents ?? a.amountCents),
      };
    }),
    ledger: ledger.map((r) => ({
      account: lookup(names.account, r.accountId),
      party: lookup(names.party, r.partyId),
      debit: fromCents(r.debitCents),
      credit: fromCents(r.creditCents),
      fxCurrency: r.fxCurrency ?? null,
      fxAmount: r.fxAmountCents === null || r.fxAmountCents === undefined ? null : fromCents(r.fxAmountCents),
      fxRate: r.fxRate ?? null,
      isReversal: Boolean(r.isReversal),
    })),
    createdBy: lookup(names.user, v.createdBy),
    postedBy: lookup(names.user, v.postedBy),
    createdAt: v.createdAt,
    postedAt: v.postedAt,
    cancelReason: v.cancelReason,
  };
}

// ── Lifecycle helpers ───────────────────────────────────────────────────────────

const scope = (ctx) => ({ companyId: oid(ctx.companyId), branchId: oid(ctx.branchId) });

function need(ctx, permission) {
  if (!ctx.permissions.has(permission)) {
    throw new AppError('FORBIDDEN', 403, `Missing permission ${permission}`);
  }
}

/** When enabled, a maker must hand their draft to a different user with voucher.approve. */
async function assertMakerChecker(ctx, makerId) {
  const company = await Company.findById(ctx.companyId).select('settings.makerChecker').lean();
  if (!company?.settings?.makerChecker) return;
  need(ctx, 'voucher.approve');
  if (String(makerId) === String(ctx.userId)) {
    throw new AppError('SELF_APPROVAL', 403, 'You cannot approve or post a voucher you created');
  }
}

const invalidState = (message) => new AppError('INVALID_STATE', 409, message);
const versionConflict = () =>
  new AppError('VERSION_CONFLICT', 409, 'Someone else changed this voucher. Reload it and try again');

/** The voucher in the caller's company and branch; another branch's voucher is "not found". */
async function loadOwn(ctx, id) {
  const v = await Voucher.findOne({ _id: id, ...scope(ctx) }).lean();
  if (!v) throw notFound();
  return v;
}

/** The DTO, read through the session so it sees the transaction's own writes (for audit). */
async function loadDto(ctx, id, session = null) {
  const v = await Voucher.findOne({ _id: id, ...scope(ctx) })
    .session(session)
    .lean();
  if (!v) throw notFound();
  const ledger = await LedgerEntry.find({ voucherId: v._id })
    .sort({ seq: 1, _id: 1 })
    .session(session)
    .lean();
  return voucherDto(v, ledger, await namesFor([v], ledger));
}

function assertNotLocked(date, fy) {
  if (fy?.lockDate && date <= fy.lockDate) {
    throw new AppError('PERIOD_LOCKED', 422, `The period up to ${toDateString(fy.lockDate)} is locked`, {
      date: `This voucher is dated on or before the lock date ${toDateString(fy.lockDate)}`,
    });
  }
}

function assertComplete(body) {
  const issues = completenessIssues(body);
  if (issues.length) throw invalid(Object.fromEntries(issues), 'The voucher is not complete enough to post');
}

/** The stored fields a save may replace. Number, type, branch and status never come from here. */
const editable = (v) => ({
  fyId: v.fyId,
  date: v.date,
  partyId: v.partyId,
  currency: v.currency,
  exchangeRate: v.exchangeRate,
  narration: v.narration,
  reference: v.reference,
  lines: v.lines,
  journalLines: v.journalLines,
  cashBankAccountId: v.cashBankAccountId,
  amountCents: v.amountCents,
  discountAllowedCents: v.discountAllowedCents,
  fxAmountCents: v.fxAmountCents,
  fxDiscountAllowedCents: v.fxDiscountAllowedCents,
  allocations: v.allocations,
  totals: v.totals,
});

/** A stored voucher turned back into a request body, so posting a draft runs the same checks as create. */
function bodyFromVoucher(v) {
  const { mode } = VOUCHER_TYPES[v.type];
  const body = {
    type: v.type,
    date: toDateString(v.date),
    partyId: v.partyId ? String(v.partyId) : undefined,
    narration: v.narration,
    reference: v.reference,
    exchangeRate: v.exchangeRate,
  };
  if (mode === 'items') {
    body.lines = v.lines.map((l) => ({
      itemId: String(l.itemId),
      description: l.description,
      qty: l.qty,
      rate: fromCents(l.fxRateCents ?? l.rateCents),
      discountPct: l.discountPct,
    }));
  } else if (mode === 'cash') {
    body.cashBankAccountId = v.cashBankAccountId ? String(v.cashBankAccountId) : undefined;
    body.amount = fromCents(v.fxAmountCents ?? v.amountCents);
    if (v.type === 'RV') body.discountAllowed = fromCents(v.fxDiscountAllowedCents ?? v.discountAllowedCents);
    body.allocations = v.allocations.map((a) => ({
      invoiceId: String(a.invoiceId),
      amount: fromCents(a.fxAmountCents ?? a.amountCents),
    }));
  } else {
    body.journalLines = v.journalLines.map((l) => ({
      accountId: String(l.accountId),
      partyId: l.partyId ? String(l.partyId) : null,
      debit: fromCents(l.debitCents),
      credit: fromCents(l.creditCents),
      memo: l.memo,
    }));
  }
  return body;
}

function insertLedger(v, rows, { voucherId, number }, session) {
  return LedgerEntry.insertMany(
    rows.map((r) => ({
      ...r,
      companyId: v.companyId,
      branchId: v.branchId,
      fyId: v.fyId,
      voucherId,
      voucherType: v.type,
      voucherNo: number,
      date: v.date,
      narration: v.narration,
      ...(r.partyId &&
        v._isForeign && {
          fxCurrency: v.currency,
          fxAmountCents:
            v.type === 'RV' || v.type === 'PV'
              ? v.fxAmountCents + v.fxDiscountAllowedCents
              : (v.lines ?? []).reduce((total, line) => total + (line.fxTotalCents ?? line.totalCents), 0),
          fxRate: v.exchangeRate,
        }),
    })),
    { session },
  );
}

/**
 * Applies (sign +1) or takes back (sign -1) a receipt's / payment's link to an invoice (SPEC.md §11).
 * The guarded update makes two receipts racing for one invoice unable to overpay it.
 */
async function applyAllocations(ctx, v, sign, session) {
  if (!['RV', 'PV'].includes(v.type)) return;
  const invoiceType = v.type === 'RV' ? 'SI' : 'PI';

  for (const [i, a] of (v.allocations ?? []).entries()) {
    if (sign < 0) {
      await Voucher.updateOne({ _id: a.invoiceId }, { $inc: { paidCents: -a.amountCents } }, { session });
      continue;
    }
    const invoice = await Voucher.findOne({ _id: a.invoiceId, ...scope(ctx) })
      .session(session)
      .lean();
    const ok =
      invoice &&
      invoice.type === invoiceType &&
      invoice.status === 'posted' &&
      String(invoice.partyId) === String(v.partyId);
    if (!ok) {
      throw invalid({
        [`allocations.${i}.invoiceId`]: `Choose a posted ${VOUCHER_TYPES[invoiceType].name.toLowerCase()} of the same party`,
      });
    }
    const r = await Voucher.updateOne(
      {
        _id: a.invoiceId,
        status: 'posted',
        $expr: { $lte: [{ $add: ['$paidCents', a.amountCents] }, '$totals.totalCents'] },
      },
      { $inc: { paidCents: a.amountCents } },
      { session },
    );
    if (r.modifiedCount !== 1) {
      const left = formatCents(invoice.totals.totalCents - invoice.paidCents);
      throw new AppError('OVER_ALLOCATED', 422, `${invoice.number} has only ${left} left to pay`, {
        [`allocations.${i}.amount`]: `At most ${left}`,
      });
    }
  }
}

const label = (v) => v.number ?? `Draft ${VOUCHER_TYPES[v.type].name}`;

// ── Public API ──────────────────────────────────────────────────────────────────

export function getVoucher(ctx, id) {
  return loadDto(ctx, id);
}

export async function preview(ctx, body) {
  const { v, rows, warnings } = await prepare(ctx, body, { forPosting: true });
  const names = await namesFor([v], rows);
  const dto = voucherDto({ ...v, _id: null, number: undefined, status: 'preview', version: 0 }, rows, names);
  return {
    lines: dto.lines,
    journalLines: dto.journalLines,
    totals: dto.totals,
    ledger: dto.ledger,
    warnings,
  };
}

/** §10.1 POST /vouchers: a draft, or posted at once with post:true. */
export async function create(ctx, body) {
  if (body.post) {
    need(ctx, 'voucher.post');
    await assertMakerChecker(ctx, ctx.userId);
  }
  const { v, rows, fy, warnings } = await prepare(ctx, body, { forPosting: body.post });

  const id = await inTransaction(async (session) => {
    let doc = { ...v, createdBy: oid(ctx.userId), version: 1, status: 'draft', number: null };
    if (body.post) {
      const number = await takeNumber(
        { companyId: v.companyId, branchId: v.branchId, branchCode: ctx.branch.code, type: v.type, fy },
        session,
      );
      doc = { ...doc, status: 'posted', number, postedBy: oid(ctx.userId), postedAt: new Date() };
    }
    const [saved] = await Voucher.create([doc], { session });
    if (body.post) {
      await insertLedger(v, rows, { voucherId: saved._id, number: saved.number }, session);
      await applyAllocations(ctx, v, +1, session);
    }

    const entry = { ctx, entity: 'voucher', entityId: saved._id, entityLabel: label(saved) };
    await audit.log(
      { ...entry, action: 'voucher.create', after: await loadDto(ctx, saved._id, session) },
      session,
    );
    if (body.post) {
      await audit.log(
        {
          ...entry,
          action: 'voucher.post',
          before: { status: 'draft', number: null },
          after: { status: 'posted', number: saved.number },
        },
        session,
      );
    }
    return saved._id;
  });
  return { ...(await loadDto(ctx, id)), warnings };
}

/** §10.2 and §10.4 PUT /vouchers/:id: edit a draft, or a posted voucher with If-Match. */
export async function update(ctx, id, body, ifMatch) {
  const old = await loadOwn(ctx, id);
  if (old.status === 'cancelled') throw invalidState('A cancelled voucher cannot be edited');
  if (body.type !== old.type) throw invalid({ type: 'The type of a voucher cannot change' });

  if (old.status === 'draft') {
    need(ctx, 'voucher.create');
    if (String(old.createdBy) !== String(ctx.userId) && !ctx.permissions.has('voucher.edit')) {
      throw new AppError('FORBIDDEN', 403, 'You can only edit your own drafts');
    }
    if (ifMatch !== undefined && ifMatch !== old.version) throw versionConflict();
    const { v } = await prepare(ctx, body, { forPosting: false });

    await inTransaction(async (session) => {
      const before = await loadDto(ctx, id, session);
      const saved = await Voucher.findOneAndUpdate(
        { _id: id, ...scope(ctx), status: 'draft', version: old.version },
        { $set: { ...editable(v), updatedBy: oid(ctx.userId) }, $inc: { version: 1 } },
        { new: true, session },
      );
      if (!saved) throw versionConflict();
      const after = await loadDto(ctx, id, session);
      await audit.log(
        {
          ctx,
          action: 'voucher.update',
          entity: 'voucher',
          entityId: id,
          entityLabel: label(old),
          before,
          after,
        },
        session,
      );
    });
    return { ...(await loadDto(ctx, id)), warnings: [] };
  }

  // Posted (L2).
  need(ctx, 'voucher.edit');
  if (ifMatch === undefined) {
    throw new AppError('VERSION_REQUIRED', 428, 'Send the version you are editing in the If-Match header');
  }
  if (ifMatch !== old.version) throw versionConflict();

  const fy = await FinancialYear.findById(old.fyId).lean();
  assertNotLocked(old.date, fy); // the old date: you cannot move a voucher out of a locked period
  const newDate = fromDateString(body.date);
  if (newDate < fy.startDate || newDate > fy.endDate) {
    throw new AppError('FY_CHANGE_NOT_ALLOWED', 422, `A posted voucher stays in financial year ${fy.label}`, {
      date: `Must be between ${toDateString(fy.startDate)} and ${toDateString(fy.endDate)}`,
    });
  }
  assertComplete(body);
  const { v, rows, warnings } = await prepare(ctx, body, { forPosting: true, excludeVoucherId: old._id });
  if (String(v.fyId) !== String(old.fyId)) {
    throw new AppError(
      'FY_CHANGE_NOT_ALLOWED',
      422,
      'This voucher belongs to a financial year that is no longer active',
    );
  }
  if (old.paidCents > 0) {
    if (v.totals.totalCents < old.paidCents) {
      throw new AppError(
        'BELOW_ALLOCATED',
        422,
        `${formatCents(old.paidCents)} is already paid against this invoice; the total cannot go below it`,
        { lines: `The total must be at least ${formatCents(old.paidCents)}` },
      );
    }
    if (String(v.partyId) !== String(old.partyId)) {
      throw invalid({ partyId: 'Receipts are linked to this invoice; the party cannot change' });
    }
  }

  await inTransaction(async (session) => {
    const before = await loadDto(ctx, id, session);
    const filter = { _id: id, ...scope(ctx), status: 'posted', version: ifMatch };
    if (['SI', 'PI'].includes(old.type)) filter.paidCents = { $lte: v.totals.totalCents };
    const saved = await Voucher.findOneAndUpdate(
      filter,
      { $set: { ...editable(v), updatedBy: oid(ctx.userId) }, $inc: { version: 1 } },
      { new: true, session },
    );
    if (!saved) throw versionConflict();

    // Replace the rows: delete and insert in the same transaction, so the ledger is never doubled.
    await LedgerEntry.deleteMany({ voucherId: old._id }, { session });
    await insertLedger(v, rows, { voucherId: old._id, number: old.number }, session);
    await applyAllocations(ctx, old, -1, session);
    await applyAllocations(ctx, v, +1, session);

    const after = await loadDto(ctx, id, session);
    await audit.log(
      {
        ctx,
        action: 'voucher.update',
        entity: 'voucher',
        entityId: id,
        entityLabel: old.number,
        before,
        after,
      },
      session,
    );
  });
  return { ...(await loadDto(ctx, id)), warnings };
}

/** §10.3 POST /vouchers/:id/post */
export async function postDraft(ctx, id, ifMatch) {
  need(ctx, 'voucher.post');
  const old = await loadOwn(ctx, id);
  await assertMakerChecker(ctx, old.createdBy);
  if (old.status !== 'draft') throw invalidState('Only a draft can be posted');
  if (ifMatch !== undefined && ifMatch !== old.version) throw versionConflict();

  const body = bodyFromVoucher(old);
  assertComplete(body);
  const { v, rows, fy, warnings } = await prepare(ctx, body, { forPosting: true });

  await inTransaction(async (session) => {
    const before = await loadDto(ctx, id, session);
    const number = await takeNumber(
      { companyId: v.companyId, branchId: v.branchId, branchCode: ctx.branch.code, type: v.type, fy },
      session,
    );
    const saved = await Voucher.findOneAndUpdate(
      { _id: id, ...scope(ctx), status: 'draft', version: old.version },
      {
        $set: { ...editable(v), status: 'posted', number, postedBy: oid(ctx.userId), postedAt: new Date() },
        $inc: { version: 1 },
      },
      { new: true, session },
    );
    if (!saved) throw versionConflict(); // the transaction aborts, so the number is not used up
    await insertLedger(v, rows, { voucherId: saved._id, number }, session);
    await applyAllocations(ctx, v, +1, session);

    const after = await loadDto(ctx, id, session);
    await audit.log(
      { ctx, action: 'voucher.post', entity: 'voucher', entityId: id, entityLabel: number, before, after },
      session,
    );
  });
  return { ...(await loadDto(ctx, id)), warnings };
}

/** §10.5 POST /vouchers/:id/cancel: reversal rows, never deletes. */
export async function cancel(ctx, id, { reason }, ifMatch) {
  need(ctx, 'voucher.cancel');
  const old = await loadOwn(ctx, id);
  if (old.status !== 'posted') throw invalidState('Only a posted voucher can be cancelled');
  if (ifMatch !== undefined && ifMatch !== old.version) throw versionConflict();
  assertNotLocked(old.date, await FinancialYear.findById(old.fyId).lean());

  await inTransaction(async (session) => {
    if (['SI', 'PI'].includes(old.type)) {
      // Checked inside the transaction, so a receipt linked at the same moment is seen or conflicts.
      const linked = await Voucher.find({
        companyId: old.companyId,
        'allocations.invoiceId': old._id,
        status: 'posted',
      })
        .select('number')
        .session(session)
        .lean();
      if (linked.length) {
        const numbers = linked.map((r) => r.number).join(', ');
        throw new AppError(
          'HAS_LINKED_RECEIPT',
          409,
          `Linked to ${numbers}. Remove the link (edit or cancel ${linked.length > 1 ? 'them' : 'it'}) first`,
        );
      }
    }

    const before = await loadDto(ctx, id, session);
    const saved = await Voucher.findOneAndUpdate(
      { _id: id, ...scope(ctx), status: 'posted', version: old.version },
      {
        $set: {
          status: 'cancelled',
          cancelledBy: oid(ctx.userId),
          cancelledAt: new Date(),
          cancelReason: reason,
          updatedBy: oid(ctx.userId),
        },
        $inc: { version: 1 },
      },
      { new: true, session },
    );
    if (!saved) throw versionConflict();

    // One reversal per original row, same date, so the voucher nets to zero in every period.
    const original = await LedgerEntry.find({ voucherId: old._id, isReversal: false })
      .sort({ seq: 1 })
      .session(session)
      .lean();
    await LedgerEntry.insertMany(
      original.map((r, i) => ({
        companyId: r.companyId,
        branchId: r.branchId,
        fyId: r.fyId,
        voucherId: r.voucherId,
        voucherType: r.voucherType,
        voucherNo: r.voucherNo,
        date: r.date,
        accountId: r.accountId,
        partyId: r.partyId,
        debitCents: r.creditCents,
        creditCents: r.debitCents,
        narration: `Cancelled: ${reason}`,
        isReversal: true,
        reversalOf: r._id,
        seq: original.length + i + 1,
      })),
      { session },
    );
    await applyAllocations(ctx, old, -1, session);

    const after = await loadDto(ctx, id, session);
    await audit.log(
      {
        ctx,
        action: 'voucher.cancel',
        entity: 'voucher',
        entityId: id,
        entityLabel: old.number,
        before,
        after,
        reason,
      },
      session,
    );
  });
  return loadDto(ctx, id);
}

/** §10.6 DELETE /vouchers/:id: drafts only. */
export async function remove(ctx, id) {
  need(ctx, 'voucher.delete');
  const old = await loadOwn(ctx, id);
  if (old.status !== 'draft')
    throw invalidState('Only a draft can be deleted; cancel a posted voucher instead');
  if (String(old.createdBy) !== String(ctx.userId) && !ctx.permissions.has('voucher.edit')) {
    throw new AppError('FORBIDDEN', 403, 'You can only delete your own drafts');
  }

  await inTransaction(async (session) => {
    const before = await loadDto(ctx, id, session);
    const r = await Voucher.deleteOne({ _id: id, ...scope(ctx), status: 'draft' }, { session });
    if (r.deletedCount !== 1) throw versionConflict();
    await audit.log(
      {
        ctx,
        action: 'voucher.delete',
        entity: 'voucher',
        entityId: id,
        entityLabel: label(old),
        before,
        after: null,
      },
      session,
    );
  });
  return { id: String(id), deleted: true };
}

/** GET /vouchers/:id/history */
export async function history(ctx, id) {
  await loadOwn(ctx, id); // 404 for another branch
  return audit.historyFor(ctx, 'voucher', id);
}

/**
 * L3 (SPEC.md §10.7) POST /vouchers/:id/copy: a new draft with the same header and lines, dated
 * today, with no number and no allocations. Amounts are recomputed from today's masters.
 */
export async function copy(ctx, id) {
  need(ctx, 'voucher.create');
  const src = await loadOwn(ctx, id);
  const body = { ...bodyFromVoucher(src), date: toDateString(new Date()) };
  if (body.allocations) body.allocations = [];
  const { v } = await prepare(ctx, body, { forPosting: false });

  const newId = await inTransaction(async (session) => {
    const [saved] = await Voucher.create(
      [
        {
          ...v,
          createdBy: oid(ctx.userId),
          version: 1,
          status: 'draft',
          number: null,
          copiedFrom: src._id,
        },
      ],
      { session },
    );
    await audit.log(
      {
        ctx,
        action: 'voucher.copy',
        entity: 'voucher',
        entityId: saved._id,
        entityLabel: label(saved),
        reason: `Copied from ${label(src)}`,
        after: await loadDto(ctx, saved._id, session),
      },
      session,
    );
    return saved._id;
  });
  return loadDto(ctx, newId);
}

/**
 * L3 POST /vouchers/bulk-post { ids }: posts each draft with postDraft, so each one runs every
 * check and gets its number in its own transaction. One failure does not stop the others.
 */
export async function bulkPost(ctx, ids) {
  need(ctx, 'voucher.post');
  const results = [];
  for (const id of ids) {
    try {
      const v = await postDraft(ctx, id);
      results.push({ id, ok: true, number: v.number, warnings: v.warnings });
    } catch (err) {
      if (!(err instanceof AppError)) throw err; // a real fault: let the error handler log it
      results.push({ id, ok: false, error: { code: err.code, message: err.message, fields: err.fields } });
    }
  }
  const posted = results.filter((r) => r.ok).length;
  return { results, summary: { posted, failed: results.length - posted } };
}

/**
 * L3 GET /parties/:id/open-invoices: the party's posted invoices in this branch that still have
 * something to pay, oldest first. With excludeVoucherId (a receipt being edited), that receipt's
 * own allocations count as unpaid, so the form can show and keep them.
 */
export async function openInvoices(ctx, partyId, { excludeVoucherId } = {}) {
  const party = await Party.findOne({ _id: partyId, companyId: ctx.companyId }).select('type').lean();
  if (!party) throw new AppError('NOT_FOUND', 404, 'Party not found');
  const type = party.type === 'customer' ? 'SI' : 'PI';

  const own = new Map();
  if (excludeVoucherId) {
    const receipt = await Voucher.findOne({ _id: excludeVoucherId, ...scope(ctx) })
      .select('status allocations')
      .lean();
    // A draft's allocations were never applied, so there is nothing to add back.
    if (receipt?.status === 'posted') {
      for (const a of receipt.allocations) own.set(String(a.invoiceId), a.amountCents);
    }
  }

  const rows = await Voucher.find({
    ...scope(ctx),
    partyId: oid(partyId),
    type,
    status: 'posted',
    $or: [
      { $expr: { $lt: ['$paidCents', '$totals.totalCents'] } },
      { _id: { $in: [...own.keys()].map(oid) } },
    ],
  })
    .sort({ date: 1, number: 1 })
    .select('number date totals.totalCents paidCents currency')
    .lean();

  return {
    data: rows.map((r) => {
      const paidCents = r.paidCents - (own.get(String(r._id)) ?? 0);
      return {
        id: String(r._id),
        number: r.number,
        date: toDateString(r.date),
        currency: r.currency,
        total: fromCents(r.totals.totalCents),
        paid: fromCents(paidCents),
        outstanding: fromCents(r.totals.totalCents - paidCents),
      };
    }),
  };
}

export async function nextNumber(ctx, type) {
  const fy = await activeYear(ctx.companyId);
  const next = await peekNumber({
    companyId: ctx.companyId,
    branchId: ctx.branchId,
    branchCode: ctx.branch.code,
    type,
    fy,
  });
  return { next, tentative: true };
}

// Console sort options; _id breaks ties so pages never repeat or skip rows.
const SORTS = {
  date: { date: 1, _id: 1 },
  '-date': { date: -1, _id: -1 },
  number: { number: 1, _id: 1 },
  '-number': { number: -1, _id: -1 },
  amount: { 'totals.totalCents': 1, _id: 1 },
  '-amount': { 'totals.totalCents': -1, _id: -1 },
};

export async function list(
  ctx,
  { type, status, paymentStatus: payment, partyId, createdBy, from, to, q, sort = '-date', page, limit },
) {
  const filter = { ...scope(ctx) };
  if (type) filter.type = type;
  if (status) filter.status = status;
  if (payment) {
    // Only posted invoices have a payment status; any other type matches nothing.
    filter.type = !type ? { $in: ['SI', 'PI'] } : ['SI', 'PI'].includes(type) ? type : { $in: [] };
    filter.status = status && status !== 'posted' ? { $in: [] } : 'posted';
    filter.$expr = {
      unpaid: { $lte: ['$paidCents', 0] },
      partly_paid: { $and: [{ $gt: ['$paidCents', 0] }, { $lt: ['$paidCents', '$totals.totalCents'] }] },
      paid: { $and: [{ $gt: ['$paidCents', 0] }, { $gte: ['$paidCents', '$totals.totalCents'] }] },
    }[payment];
  }
  if (partyId) filter.partyId = oid(partyId);
  if (createdBy) filter.createdBy = oid(createdBy);
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = fromDateString(from);
    if (to) filter.date.$lte = fromDateString(to);
  }
  if (q) {
    const rx = containsRegex(q);
    const parties = await Party.find({ companyId: ctx.companyId, name: rx }).select('_id').lean();
    filter.$or = [
      { number: rx },
      { narration: rx },
      { reference: rx },
      { partyId: { $in: parties.map((p) => p._id) } },
    ];
  }

  const [rows, [summary]] = await Promise.all([
    Voucher.find(filter)
      .sort(SORTS[sort])
      .skip((page - 1) * limit)
      .limit(limit)
      .select('number date type partyId totals.totalCents paidCents status createdBy branchId')
      .lean(),
    Voucher.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          count: { $sum: 1 },
          // A cancelled voucher is listed and counted, but adds nothing to the total.
          total: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 0, '$totals.totalCents'] } },
        },
      },
    ]),
  ]);
  const names = await namesFor(rows);

  return {
    data: rows.map((v) => ({
      id: String(v._id),
      number: v.number,
      date: toDateString(v.date),
      type: v.type,
      party: lookup(names.party, v.partyId),
      amount: fromCents(v.totals?.totalCents),
      status: v.status,
      paymentStatus: paymentStatus(v),
      createdBy: lookup(names.user, v.createdBy),
    })),
    page,
    limit,
    total: summary?.count ?? 0,
    summary: { count: summary?.count ?? 0, total: fromCents(summary?.total ?? 0) },
  };
}
