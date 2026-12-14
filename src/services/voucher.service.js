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
import { toCents, fromCents, lineCalc, sumLines, roundTotal, formatCents } from './money.js';
import { buildRows, assertBalanced } from './posting.js';
import { takeNumber, peekNumber } from './numbering.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const invalid = (fields, message = 'Some fields are invalid') =>
  new AppError('VALIDATION_ERROR', 422, message, fields);
const notFound = () => new AppError('NOT_FOUND', 404, 'Voucher not found');

// ── Transaction helper ─────────────────────────────────────────────────────────

/**
 * Runs fn(session) in a transaction. withTransaction retries the whole callback on
 * transient errors (e.g. write conflicts on the counter when many saves run at once),
 * so fn must build everything it writes inside itself and have no outside side effects.
 */
async function inTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    );
    return result;
  } finally {
    await session.endSession();
  }
}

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

async function partyBalanceCents(companyId, partyId) {
  const [r] = await LedgerEntry.aggregate([
    { $match: { companyId: oid(companyId), partyId: oid(partyId) } },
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

async function buildItemLines(ctx, lines) {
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
    const calc = lineCalc({ qty: l.qty, rateCents, discountPct: l.discountPct, vatPct });
    return {
      itemId: item._id,
      description: l.description || item.name,
      qty: l.qty,
      rateCents,
      discountPct: l.discountPct,
      vatPct,
      ...calc,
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
async function prepare(ctx, body, { forPosting }) {
  const typeInfo = VOUCHER_TYPES[body.type];
  const [fy, acc, company] = await Promise.all([
    activeYear(ctx.companyId),
    systemAccounts(ctx.companyId),
    Company.findById(ctx.companyId).select('settings').lean(),
  ]);
  const date = fromDateString(body.date);
  if (forPosting) assertPostableDate(date, fy);

  const party = await resolveParty(ctx, body, typeInfo);
  const v = {
    companyId: oid(ctx.companyId),
    branchId: oid(ctx.branchId),
    fyId: fy._id,
    type: body.type,
    date,
    partyId: party?._id ?? null,
    narration: body.narration ?? '',
    reference: body.reference ?? '',
    lines: [],
    journalLines: [],
    cashBankAccountId: null,
    amountCents: 0,
    discountAllowedCents: 0,
    totals: { amountCents: 0, discountCents: 0, netCents: 0, vatCents: 0, roundOffCents: 0, totalCents: 0 },
  };

  if (typeInfo.mode === 'items') {
    v.lines = await buildItemLines(ctx, body.lines ?? []);
    const sum = sumLines(v.lines);
    const { roundedCents, roundOffCents } = roundTotal(sum.totalCents, company.settings.totalRounding);
    v.totals = { ...sum, roundOffCents, totalCents: roundedCents };
  } else if (typeInfo.mode === 'cash') {
    if (body.cashBankAccountId) {
      const ok = [String(acc.CASH), String(acc.BANK)].includes(body.cashBankAccountId);
      if (!ok) throw invalid({ cashBankAccountId: 'Choose Cash or Bank' });
      v.cashBankAccountId = oid(body.cashBankAccountId);
    }
    v.amountCents = body.amount ? toCents(body.amount) : 0;
    v.discountAllowedCents = body.discountAllowed ? toCents(body.discountAllowed) : 0;
    v.totals = {
      ...v.totals,
      amountCents: v.amountCents,
      discountCents: v.discountAllowedCents,
      totalCents: v.amountCents,
    };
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
      const after = (await partyBalanceCents(ctx.companyId, party._id)) + v.totals.totalCents;
      if (after > party.creditLimitCents) {
        const message = `This invoice takes ${party.name} to ${formatCents(after)}, over the credit limit of ${formatCents(party.creditLimitCents)}`;
        if (company.settings.creditLimitMode === 'block') {
          throw new AppError('CREDIT_LIMIT_EXCEEDED', 422, message, { partyId: message });
        }
        warnings.push(message);
      }
    }
  }
  return { v, rows, fy, warnings };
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
  const [accounts, parties, users, branches] = await Promise.all([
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
  ]);
  const map = (list, f) => new Map(list.map((d) => [String(d._id), f(d)]));
  return {
    account: map(accounts, (a) => ({ id: String(a._id), code: a.code, name: a.name })),
    party: map(parties, (p) => ({ id: String(p._id), name: p.name })),
    user: map(users, (u) => ({ id: String(u._id), name: u.name })),
    branch: map(branches, (b) => ({ id: String(b._id), code: b.code })),
  };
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
    narration: v.narration,
    reference: v.reference,
    lines: (v.lines ?? []).map((l) => ({
      itemId: String(l.itemId),
      description: l.description,
      qty: l.qty,
      rate: fromCents(l.rateCents),
      discountPct: l.discountPct,
      vatPct: l.vatPct,
      amount: fromCents(l.amountCents),
      discount: fromCents(l.discountCents),
      net: fromCents(l.netCents),
      vat: fromCents(l.vatCents),
      total: fromCents(l.totalCents),
    })),
    journalLines: (v.journalLines ?? []).map((l) => ({
      account: lookup(names.account, l.accountId),
      party: lookup(names.party, l.partyId),
      debit: fromCents(l.debitCents),
      credit: fromCents(l.creditCents),
      memo: l.memo,
    })),
    cashBankAccount: lookup(names.account, v.cashBankAccountId),
    amount: fromCents(v.amountCents),
    discountAllowed: fromCents(v.discountAllowedCents),
    totals: {
      amount: fromCents(t.amountCents),
      discount: fromCents(t.discountCents),
      net: fromCents(t.netCents),
      vat: fromCents(t.vatCents),
      roundOff: fromCents(t.roundOffCents),
      total: fromCents(t.totalCents),
    },
    paid: fromCents(v.paidCents),
    allocations: (v.allocations ?? []).map((a) => ({
      invoiceId: String(a.invoiceId),
      amount: fromCents(a.amountCents),
    })),
    ledger: ledger.map((r) => ({
      account: lookup(names.account, r.accountId),
      party: lookup(names.party, r.partyId),
      debit: fromCents(r.debitCents),
      credit: fromCents(r.creditCents),
      isReversal: Boolean(r.isReversal),
    })),
    createdBy: lookup(names.user, v.createdBy),
    postedBy: lookup(names.user, v.postedBy),
    createdAt: v.createdAt,
    postedAt: v.postedAt,
    cancelReason: v.cancelReason,
  };
}

// ── Public API ──────────────────────────────────────────────────────────────────

const scope = (ctx) => ({ companyId: oid(ctx.companyId), branchId: oid(ctx.branchId) });

export async function getVoucher(ctx, id) {
  const v = await Voucher.findOne({ _id: id, ...scope(ctx) }).lean();
  if (!v) throw notFound(); // another branch's voucher is "not found", never shown
  const ledger = await LedgerEntry.find({ voucherId: v._id }).sort({ createdAt: 1, seq: 1 }).lean();
  return voucherDto(v, ledger, await namesFor([v], ledger));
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

export async function create(ctx, body) {
  if (body.post && !ctx.permissions.has('voucher.post')) {
    throw new AppError('FORBIDDEN', 403, 'Missing permission voucher.post');
  }
  const { v, rows, fy, warnings } = await prepare(ctx, body, { forPosting: body.post });
  const base = { ...v, createdBy: oid(ctx.userId), version: 1 };

  let id;
  if (!body.post) {
    // A draft has no number and no ledger rows (SPEC.md §9.5).
    id = (await Voucher.create({ ...base, status: 'draft', number: null }))._id;
  } else {
    id = await inTransaction(async (session) => {
      const number = await takeNumber(
        { companyId: v.companyId, branchId: v.branchId, branchCode: ctx.branch.code, type: v.type, fy },
        session,
      );
      const [saved] = await Voucher.create(
        [{ ...base, status: 'posted', number, postedBy: oid(ctx.userId), postedAt: new Date() }],
        { session },
      );
      await LedgerEntry.insertMany(
        rows.map((r) => ({
          ...r,
          companyId: v.companyId,
          branchId: v.branchId,
          fyId: v.fyId,
          voucherId: saved._id,
          voucherType: v.type,
          voucherNo: number,
          date: v.date,
          narration: v.narration,
        })),
        { session },
      );
      return saved._id;
    });
  }
  return { ...(await getVoucher(ctx, id)), warnings };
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

export async function list(ctx, { type, status, partyId, createdBy, from, to, q, page, limit }) {
  const filter = { ...scope(ctx) };
  if (type) filter.type = type;
  if (status) filter.status = status;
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
      .sort({ date: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('number date type partyId totals.totalCents status createdBy branchId')
      .lean(),
    Voucher.aggregate([
      { $match: filter },
      { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$totals.totalCents' } } },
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
      createdBy: lookup(names.user, v.createdBy),
    })),
    page,
    limit,
    total: summary?.count ?? 0,
    summary: { count: summary?.count ?? 0, total: fromCents(summary?.total ?? 0) },
  };
}
