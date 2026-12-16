// Reports (SPEC.md §13). Read only LedgerEntry rows (reversals included, so a cancelled voucher
// nets to zero), and every total comes from the aggregation pipeline, never from a page of rows.
import mongoose from 'mongoose';
import { LedgerEntry, Account, Party, Branch, FinancialYear, Voucher } from '../models/index.js';
import { CONTROL_ACCOUNT_KEY } from '../constants/systemAccounts.js';
import { AppError } from '../utils/AppError.js';
import { toDateString, fromDateString } from '../utils/dates.js';
import { fromCents } from './money.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const DR_MINUS_CR = { $subtract: ['$debitCents', '$creditCents'] };
const side = (c) => (c > 0 ? 'Dr' : c < 0 ? 'Cr' : '');
const abs = (c) => fromCents(Math.abs(c));
const negate = (c) => 0 - c; // 0 - 0 is +0, so no "-0.00"
const todayString = () => toDateString(new Date());

const lookupAccount = {
  $lookup: {
    from: 'accounts',
    localField: '_id',
    foreignField: '_id',
    as: 'account',
    pipeline: [{ $project: { code: 1, name: 1, group: 1, systemKey: 1 } }],
  },
};
const accountRef = (a) => ({ id: String(a._id), code: a.code, name: a.name });

// ── Scope: one branch, or all branches for report.allBranches ──────────────────

async function resolveScope(ctx, { allBranches }) {
  if (allBranches && !ctx.permissions.has('report.allBranches')) {
    throw new AppError('FORBIDDEN', 403, 'Missing permission report.allBranches');
  }
  const companyId = oid(ctx.companyId);
  const fy = await FinancialYear.findOne({ companyId, isActive: true }).lean();
  const branches = allBranches
    ? await Branch.find({ companyId, isActive: true }).select('code name').sort({ code: 1 }).lean()
    : [];
  return {
    all: Boolean(allBranches),
    fy,
    branches,
    match: allBranches ? { companyId } : { companyId, branchId: oid(ctx.branchId) },
  };
}

/** The all-branches view: the same computation per branch, summarised. The main body is the combined total. */
async function addBranches(scope, report, computeFor, summarize) {
  if (!scope.all) return { ...report, allBranches: false };
  const byBranch = await Promise.all(
    scope.branches.map(async (b) => ({
      branch: { id: String(b._id), code: b.code, name: b.name },
      ...summarize(await computeFor({ ...scope.match, branchId: b._id })),
    })),
  );
  return { ...report, allBranches: true, byBranch };
}

// ── 13.1 Statement ──────────────────────────────────────────────────────────────

async function subjectFor(ctx, { accountId, partyId }) {
  const companyId = oid(ctx.companyId);
  if (accountId) {
    const a = await Account.findOne({ _id: accountId, companyId }).lean();
    if (!a) throw new AppError('NOT_FOUND', 404, 'Account not found');
    return { type: 'account', id: String(a._id), code: a.code, name: a.name, group: a.group };
  }
  const p = await Party.findOne({ _id: partyId, companyId }).lean();
  if (!p) throw new AppError('NOT_FOUND', 404, 'Party not found');
  return { type: 'party', id: String(p._id), name: p.name, partyType: p.type };
}

const STATEMENT_SORT = { date: 1, voucherNo: 1, seq: 1, _id: 1 };

async function statementFor(match, from, to, { page, limit, paged }) {
  const [openingAgg] = await LedgerEntry.aggregate([
    { $match: { ...match, date: { $lt: from } } },
    { $group: { _id: null, balance: { $sum: DR_MINUS_CR } } },
  ]);
  const opening = openingAgg?.balance ?? 0;

  const [r] = await LedgerEntry.aggregate([
    { $match: { ...match, date: { $gte: from, $lte: to } } },
    // Running balance over the whole range BEFORE paging, so page 2 continues from page 1.
    {
      $setWindowFields: {
        sortBy: STATEMENT_SORT,
        output: { running: { $sum: DR_MINUS_CR, window: { documents: ['unbounded', 'current'] } } },
      },
    },
    { $sort: STATEMENT_SORT },
    {
      $facet: {
        rows: [
          ...(paged ? [{ $skip: (page - 1) * limit }, { $limit: limit }] : []),
          {
            $lookup: {
              from: 'accounts',
              localField: 'accountId',
              foreignField: '_id',
              as: 'account',
              pipeline: [{ $project: { code: 1, name: 1 } }],
            },
          },
          {
            $lookup: {
              from: 'parties',
              localField: 'partyId',
              foreignField: '_id',
              as: 'party',
              pipeline: [{ $project: { name: 1 } }],
            },
          },
        ],
        totals: [
          {
            $group: {
              _id: null,
              debit: { $sum: '$debitCents' },
              credit: { $sum: '$creditCents' },
              movement: { $sum: DR_MINUS_CR },
              count: { $sum: 1 },
            },
          },
        ],
      },
    },
  ]);
  const t = r.totals[0] ?? { debit: 0, credit: 0, movement: 0, count: 0 };
  const closing = opening + t.movement;

  return {
    opening: abs(opening),
    openingSide: side(opening),
    rows: r.rows.map((x) => {
      const balance = opening + x.running;
      return {
        date: toDateString(x.date),
        voucherId: String(x.voucherId),
        voucherNo: x.voucherNo,
        voucherType: x.voucherType,
        narration: x.narration,
        account: x.account[0] ? accountRef(x.account[0]) : null,
        party: x.party[0] ? { id: String(x.party[0]._id), name: x.party[0].name } : null,
        debit: fromCents(x.debitCents),
        credit: fromCents(x.creditCents),
        balance: abs(balance),
        balanceSide: side(balance),
        isReversal: Boolean(x.isReversal),
      };
    }),
    totals: { debit: fromCents(t.debit), credit: fromCents(t.credit) },
    closing: abs(closing),
    closingSide: side(closing),
    page: paged ? page : 1,
    limit: paged ? limit : t.count,
    total: t.count,
  };
}

export async function statement(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const subject = await subjectFor(ctx, q);
  const fromStr = q.from ?? toDateString(scope.fy.startDate);
  const toStr = q.to ?? todayString();
  const from = fromDateString(fromStr);
  const to = fromDateString(toStr);
  const key = q.accountId ? { accountId: oid(q.accountId) } : { partyId: oid(q.partyId) };
  const paged = q.format === 'json';

  const report = await statementFor({ ...scope.match, ...key }, from, to, {
    page: q.page,
    limit: q.limit,
    paged,
  });
  return addBranches(
    scope,
    { subject, from: fromStr, to: toStr, ...report },
    (match) => statementFor({ ...match, ...key }, from, to, { page: 1, limit: 1, paged: true }),
    (s) => ({
      opening: s.opening,
      openingSide: s.openingSide,
      totals: s.totals,
      closing: s.closing,
      closingSide: s.closingSide,
    }),
  );
}

// ── 13.2 Trial balance ─────────────────────────────────────────────────────────

async function trialBalanceFor(match, asOf) {
  const [r] = await LedgerEntry.aggregate([
    { $match: { ...match, date: { $lte: asOf } } },
    { $group: { _id: '$accountId', d: { $sum: '$debitCents' }, c: { $sum: '$creditCents' } } },
    {
      $project: {
        debit: { $max: [{ $subtract: ['$d', '$c'] }, 0] },
        credit: { $max: [{ $subtract: ['$c', '$d'] }, 0] },
      },
    },
    { $match: { $or: [{ debit: { $gt: 0 } }, { credit: { $gt: 0 } }] } },
    lookupAccount,
    { $unwind: '$account' },
    { $sort: { 'account.code': 1 } },
    {
      $facet: {
        rows: [],
        totals: [{ $group: { _id: null, debit: { $sum: '$debit' }, credit: { $sum: '$credit' } } }],
      },
    },
  ]);
  const t = r.totals[0] ?? { debit: 0, credit: 0 };
  return {
    rows: r.rows.map((x) => ({
      account: { ...accountRef(x.account), group: x.account.group },
      debit: fromCents(x.debit),
      credit: fromCents(x.credit),
    })),
    totals: { debit: fromCents(t.debit), credit: fromCents(t.credit) },
    balanced: t.debit === t.credit,
  };
}

export async function trialBalance(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const asOfStr = q.asOf ?? todayString();
  const asOf = fromDateString(asOfStr);
  const report = await trialBalanceFor(scope.match, asOf);
  return addBranches(
    scope,
    { asOf: asOfStr, ...report },
    (match) => trialBalanceFor(match, asOf),
    (tb) => ({ totals: tb.totals, balanced: tb.balanced }),
  );
}

// ── 13.3 Day book ───────────────────────────────────────────────────────────────

async function dayBookFor(match, from, to, { page, limit, paged }) {
  const [r] = await LedgerEntry.aggregate([
    { $match: { ...match, date: { $gte: from, $lte: to } } },
    { $sort: STATEMENT_SORT },
    {
      $group: {
        _id: '$voucherId',
        date: { $first: '$date' },
        voucherNo: { $first: '$voucherNo' },
        voucherType: { $first: '$voucherType' },
        branchId: { $first: '$branchId' },
        narration: { $first: '$narration' },
        rows: {
          $push: {
            accountId: '$accountId',
            partyId: '$partyId',
            debitCents: '$debitCents',
            creditCents: '$creditCents',
            isReversal: '$isReversal',
          },
        },
        debit: { $sum: '$debitCents' },
        credit: { $sum: '$creditCents' },
      },
    },
    { $sort: { date: 1, voucherNo: 1, _id: 1 } },
    {
      $facet: {
        vouchers: paged ? [{ $skip: (page - 1) * limit }, { $limit: limit }] : [],
        totals: [
          {
            $group: { _id: null, debit: { $sum: '$debit' }, credit: { $sum: '$credit' }, count: { $sum: 1 } },
          },
        ],
      },
    },
  ]);

  // Names for the rows on this page (labels only; no amounts are computed here).
  const rows = r.vouchers.flatMap((v) => v.rows);
  const [accounts, parties, branches] = await Promise.all([
    Account.find({ _id: { $in: rows.map((x) => x.accountId) } })
      .select('code name')
      .lean(),
    Party.find({ _id: { $in: rows.map((x) => x.partyId).filter(Boolean) } })
      .select('name')
      .lean(),
    Branch.find({ _id: { $in: r.vouchers.map((v) => v.branchId) } })
      .select('code')
      .lean(),
  ]);
  const byId = (list) => new Map(list.map((d) => [String(d._id), d]));
  const acc = byId(accounts);
  const par = byId(parties);
  const br = byId(branches);
  const t = r.totals[0] ?? { debit: 0, credit: 0, count: 0 };

  return {
    vouchers: r.vouchers.map((v) => ({
      voucherId: String(v._id),
      date: toDateString(v.date),
      voucherNo: v.voucherNo,
      voucherType: v.voucherType,
      branch: br.has(String(v.branchId)) ? { code: br.get(String(v.branchId)).code } : null,
      narration: v.narration,
      rows: v.rows.map((x) => ({
        account: acc.has(String(x.accountId)) ? accountRef(acc.get(String(x.accountId))) : null,
        party:
          x.partyId && par.has(String(x.partyId))
            ? { id: String(x.partyId), name: par.get(String(x.partyId)).name }
            : null,
        debit: fromCents(x.debitCents),
        credit: fromCents(x.creditCents),
        isReversal: Boolean(x.isReversal),
      })),
      debit: fromCents(v.debit),
      credit: fromCents(v.credit),
    })),
    totals: { debit: fromCents(t.debit), credit: fromCents(t.credit) },
    page: paged ? page : 1,
    limit: paged ? limit : t.count,
    total: t.count,
  };
}

export async function dayBook(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const fromStr = q.from ?? toDateString(scope.fy.startDate);
  const toStr = q.to ?? todayString();
  const from = fromDateString(fromStr);
  const to = fromDateString(toStr);
  const paged = q.format === 'json';
  const report = await dayBookFor(scope.match, from, to, { page: q.page, limit: q.limit, paged });
  return addBranches(
    scope,
    { from: fromStr, to: toStr, ...report },
    (match) => dayBookFor(match, from, to, { page: 1, limit: 1, paged: true }),
    (d) => ({ totals: d.totals, vouchers: d.total }),
  );
}

// ── 13.4 Profit & loss ─────────────────────────────────────────────────────────

// Which P&L line an Income/Expense account belongs to, and the block it is netted in.
const PL_LINE = {
  $switch: {
    branches: [
      { case: { $eq: ['$account.systemKey', 'SALES'] }, then: 'sales' },
      { case: { $eq: ['$account.systemKey', 'SALES_RETURNS'] }, then: 'salesReturns' },
      { case: { $eq: ['$account.systemKey', 'PURCHASES'] }, then: 'purchases' },
      { case: { $eq: ['$account.systemKey', 'PURCHASE_RETURNS'] }, then: 'purchaseReturns' },
      { case: { $eq: ['$account.group', 'Income'] }, then: 'otherIncome' },
    ],
    default: 'otherExpenses',
  },
};
const PL_BLOCK = {
  $switch: {
    branches: [
      { case: { $in: ['$line', ['sales', 'salesReturns']] }, then: 'netSales' },
      { case: { $in: ['$line', ['purchases', 'purchaseReturns']] }, then: 'netPurchases' },
    ],
    default: '$line',
  },
};
// The amount as printed on the line: positive in the normal case (returns shown as positive deductions).
const PL_AMOUNT = {
  $cond: [
    { $in: ['$line', ['sales', 'purchaseReturns', 'otherIncome']] },
    { $subtract: ['$c', '$d'] },
    { $subtract: ['$d', '$c'] },
  ],
};

async function profitLossFor(match, from, to) {
  const [r] = await LedgerEntry.aggregate([
    { $match: { ...match, date: { $gte: from, $lte: to } } },
    { $group: { _id: '$accountId', d: { $sum: '$debitCents' }, c: { $sum: '$creditCents' } } },
    lookupAccount,
    { $unwind: '$account' },
    { $match: { 'account.group': { $in: ['Income', 'Expense'] } } },
    { $addFields: { line: PL_LINE } },
    { $addFields: { block: PL_BLOCK, amount: PL_AMOUNT, profit: { $subtract: ['$c', '$d'] } } },
    { $sort: { 'account.code': 1 } },
    {
      $facet: {
        accounts: [{ $match: { line: { $in: ['otherIncome', 'otherExpenses'] }, amount: { $ne: 0 } } }],
        lines: [{ $group: { _id: '$line', amount: { $sum: '$amount' } } }],
        blocks: [{ $group: { _id: '$block', profit: { $sum: '$profit' } } }],
        gross: [
          { $match: { block: { $in: ['netSales', 'netPurchases'] } } },
          { $group: { _id: null, profit: { $sum: '$profit' } } },
        ],
        net: [{ $group: { _id: null, profit: { $sum: '$profit' } } }],
      },
    },
  ]);
  const line = Object.fromEntries(r.lines.map((x) => [x._id, x.amount]));
  const block = Object.fromEntries(r.blocks.map((x) => [x._id, x.profit]));
  const amt = (k) => fromCents(line[k] ?? 0);
  const accountsOf = (l) =>
    r.accounts
      .filter((x) => x.line === l)
      .map((x) => ({ ...accountRef(x.account), amount: fromCents(x.amount) }));

  return {
    sales: {
      sales: amt('sales'),
      salesReturns: amt('salesReturns'),
      netSales: fromCents(block.netSales ?? 0),
    },
    purchases: {
      purchases: amt('purchases'),
      purchaseReturns: amt('purchaseReturns'),
      netPurchases: fromCents(negate(block.netPurchases ?? 0)),
    },
    grossProfit: fromCents(r.gross[0]?.profit ?? 0),
    otherIncome: { accounts: accountsOf('otherIncome'), total: amt('otherIncome') },
    otherExpenses: { accounts: accountsOf('otherExpenses'), total: amt('otherExpenses') },
    netProfit: fromCents(r.net[0]?.profit ?? 0),
  };
}

export async function profitLoss(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const fromStr = q.from ?? toDateString(scope.fy.startDate);
  const toStr = q.to ?? todayString();
  const from = fromDateString(fromStr);
  const to = fromDateString(toStr);
  const report = await profitLossFor(scope.match, from, to);
  return addBranches(
    scope,
    { from: fromStr, to: toStr, ...report },
    (match) => profitLossFor(match, from, to),
    (pl) => ({ netSales: pl.sales.netSales, grossProfit: pl.grossProfit, netProfit: pl.netProfit }),
  );
}

// ── 13.5 Balance sheet ─────────────────────────────────────────────────────────

async function balanceSheetFor(match, asOf, yearStart) {
  const before = (field) => ({ $sum: { $cond: [{ $lt: ['$date', yearStart] }, field, 0] } });
  const [r] = await LedgerEntry.aggregate([
    { $match: { ...match, date: { $lte: asOf } } },
    {
      $group: {
        _id: '$accountId',
        d: { $sum: '$debitCents' },
        c: { $sum: '$creditCents' },
        dPrior: before('$debitCents'),
        cPrior: before('$creditCents'),
      },
    },
    lookupAccount,
    { $unwind: '$account' },
    {
      $addFields: {
        section: {
          $switch: {
            branches: [
              { case: { $eq: ['$account.group', 'Asset'] }, then: 'assets' },
              { case: { $eq: ['$account.group', 'Liability'] }, then: 'liabilities' },
              { case: { $eq: ['$account.group', 'Equity'] }, then: 'equity' },
            ],
            default: 'profit', // Income and Expense: carried into equity as profit
          },
        },
      },
    },
    {
      $addFields: {
        amount: {
          $cond: [{ $eq: ['$section', 'assets'] }, { $subtract: ['$d', '$c'] }, { $subtract: ['$c', '$d'] }],
        },
      },
    },
    { $sort: { 'account.code': 1 } },
    {
      $facet: {
        accounts: [{ $match: { section: { $ne: 'profit' }, amount: { $ne: 0 } } }],
        sections: [{ $group: { _id: '$section', amount: { $sum: '$amount' } } }],
        profit: [
          { $match: { section: 'profit' } },
          {
            $group: {
              _id: null,
              retained: { $sum: { $subtract: ['$cPrior', '$dPrior'] } },
              current: {
                $sum: { $subtract: [{ $subtract: ['$c', '$cPrior'] }, { $subtract: ['$d', '$dPrior'] }] },
              },
            },
          },
        ],
        check: [
          {
            $group: {
              _id: null,
              liabilitiesAndEquity: {
                $sum: { $cond: [{ $eq: ['$section', 'assets'] }, 0, { $subtract: ['$c', '$d'] }] },
              },
              equityTotal: {
                $sum: {
                  $cond: [{ $in: ['$section', ['equity', 'profit']] }, { $subtract: ['$c', '$d'] }, 0],
                },
              },
              difference: { $sum: { $subtract: ['$d', '$c'] } }, // assets − (liabilities + equity + profit)
            },
          },
        ],
      },
    },
  ]);
  const sec = Object.fromEntries(r.sections.map((x) => [x._id, x.amount]));
  const p = r.profit[0] ?? { retained: 0, current: 0 };
  const chk = r.check[0] ?? { liabilitiesAndEquity: 0, equityTotal: 0, difference: 0 };
  const accountsOf = (s) =>
    r.accounts
      .filter((x) => x.section === s)
      .map((x) => ({ ...accountRef(x.account), amount: fromCents(x.amount) }));

  return {
    assets: { accounts: accountsOf('assets'), total: fromCents(sec.assets ?? 0) },
    liabilities: { accounts: accountsOf('liabilities'), total: fromCents(sec.liabilities ?? 0) },
    equity: {
      accounts: accountsOf('equity'),
      retainedEarnings: fromCents(p.retained),
      currentYearProfit: fromCents(p.current),
      total: fromCents(chk.equityTotal),
    },
    totalLiabilitiesAndEquity: fromCents(chk.liabilitiesAndEquity),
    difference: fromCents(chk.difference),
    balanced: chk.difference === 0,
  };
}

export async function balanceSheet(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const asOfStr = q.asOf ?? todayString();
  const asOf = fromDateString(asOfStr);
  // Current-year profit runs from the start of the financial year that contains asOf.
  const fy =
    (await FinancialYear.findOne({
      companyId: oid(ctx.companyId),
      startDate: { $lte: asOf },
      endDate: { $gte: asOf },
    }).lean()) ?? scope.fy;
  const report = await balanceSheetFor(scope.match, asOf, fy.startDate);
  return addBranches(
    scope,
    { asOf: asOfStr, yearStart: toDateString(fy.startDate), ...report },
    (match) => balanceSheetFor(match, asOf, fy.startDate),
    (bs) => ({
      assets: bs.assets.total,
      totalLiabilitiesAndEquity: bs.totalLiabilitiesAndEquity,
      balanced: bs.balanced,
    }),
  );
}

// ── 13.7 Party ageing (L3) ──────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const AGE_BUCKETS = ['days0to30', 'days31to60', 'days61to90', 'over90'];
const AGEING_TYPES = {
  customer: { invoice: 'SI', settlement: 'RV', sign: 1 }, // a customer owes us: Dr − Cr
  supplier: { invoice: 'PI', settlement: 'PV', sign: -1 }, // we owe a supplier: Cr − Dr
};

async function systemAccountId(companyId, systemKey) {
  const a = await Account.findOne({ companyId, systemKey }).select('_id').lean();
  return a._id;
}

/**
 * Open invoices as of asOf, by age. "Paid" counts only allocations on receipts dated on or before
 * asOf, so an old as-of date shows the invoice as it was then. The balance is the party's ledger
 * on the control account; unallocated = Σbuckets − balance (credit notes, receipts not linked to
 * an invoice, journals), so the report always ties to the party statement.
 */
async function ageingFor(match, type, asOf, controlId) {
  const t = AGEING_TYPES[type];
  const [buckets, balances] = await Promise.all([
    Voucher.aggregate([
      { $match: { ...match, type: t.invoice, status: 'posted', date: { $lte: asOf } } },
      {
        $lookup: {
          from: 'vouchers',
          localField: '_id',
          foreignField: 'allocations.invoiceId',
          let: { invoiceId: '$_id' },
          pipeline: [
            { $match: { type: t.settlement, status: 'posted', date: { $lte: asOf } } },
            {
              $project: {
                cents: {
                  $sum: {
                    $map: {
                      input: {
                        $filter: {
                          input: '$allocations',
                          cond: { $eq: ['$$this.invoiceId', '$$invoiceId'] },
                        },
                      },
                      in: '$$this.amountCents',
                    },
                  },
                },
              },
            },
          ],
          as: 'settled',
        },
      },
      {
        $project: {
          partyId: 1,
          outstanding: { $subtract: ['$totals.totalCents', { $sum: '$settled.cents' }] },
          days: { $floor: { $divide: [{ $subtract: [asOf, '$date'] }, DAY_MS] } },
        },
      },
      { $match: { outstanding: { $gt: 0 } } },
      {
        $group: {
          _id: '$partyId',
          days0to30: { $sum: { $cond: [{ $lte: ['$days', 30] }, '$outstanding', 0] } },
          days31to60: {
            $sum: { $cond: [{ $and: [{ $gt: ['$days', 30] }, { $lte: ['$days', 60] }] }, '$outstanding', 0] },
          },
          days61to90: {
            $sum: { $cond: [{ $and: [{ $gt: ['$days', 60] }, { $lte: ['$days', 90] }] }, '$outstanding', 0] },
          },
          over90: { $sum: { $cond: [{ $gt: ['$days', 90] }, '$outstanding', 0] } },
        },
      },
    ]),
    LedgerEntry.aggregate([
      { $match: { ...match, accountId: controlId, partyId: { $ne: null }, date: { $lte: asOf } } },
      { $group: { _id: '$partyId', balance: { $sum: { $multiply: [DR_MINUS_CR, t.sign] } } } },
    ]),
  ]);

  const byParty = new Map();
  const entry = (id) => {
    const key = String(id);
    if (!byParty.has(key)) {
      byParty.set(key, { partyId: id, days0to30: 0, days31to60: 0, days61to90: 0, over90: 0, balance: 0 });
    }
    return byParty.get(key);
  };
  for (const b of buckets) Object.assign(entry(b._id), Object.fromEntries(AGE_BUCKETS.map((k) => [k, b[k]])));
  for (const b of balances) entry(b._id).balance = b.balance;

  const list = [...byParty.values()]
    .map((p) => ({ ...p, unallocated: AGE_BUCKETS.reduce((sum, k) => sum + p[k], 0) - p.balance }))
    .filter((p) => p.balance !== 0 || AGE_BUCKETS.some((k) => p[k] !== 0));
  const parties = await Party.find({ _id: { $in: list.map((p) => p.partyId) } })
    .select('name')
    .lean();
  const nameById = new Map(parties.map((p) => [String(p._id), p.name]));

  const KEYS = [...AGE_BUCKETS, 'unallocated', 'balance'];
  const money = (p) => Object.fromEntries(KEYS.map((k) => [k, fromCents(p[k])]));
  // Integer cents per party from the pipelines above, added up across parties.
  const totals = Object.fromEntries(KEYS.map((k) => [k, list.reduce((sum, p) => sum + p[k], 0)]));
  return {
    rows: list
      .map((p) => ({
        party: { id: String(p.partyId), name: nameById.get(String(p.partyId)) ?? '' },
        ...money(p),
      }))
      .sort((a, b) => a.party.name.localeCompare(b.party.name)),
    totals: money(totals),
  };
}

export async function ageing(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const asOfStr = q.asOf ?? todayString();
  const asOf = fromDateString(asOfStr);
  const controlId = await systemAccountId(scope.match.companyId, CONTROL_ACCOUNT_KEY[q.type]);
  const report = await ageingFor(scope.match, q.type, asOf, controlId);
  return addBranches(
    scope,
    { type: q.type, asOf: asOfStr, ...report },
    (match) => ageingFor(match, q.type, asOf, controlId),
    (a) => ({ totals: a.totals }),
  );
}

// ── 13.8 VAT report (L3) ────────────────────────────────────────────────────────

const VAT_KEYS = ['taxableSales', 'outputVat', 'taxablePurchases', 'inputVat', 'netPayable'];
const MONTH = { $dateToString: { format: '%Y-%m', date: '$date' } };

/**
 * Output VAT = Cr − Dr on VAT Output; input VAT = Dr − Cr on VAT Input (from the ledger, so credit
 * and debit notes and journals reduce them). Taxable sales = Σnet SI − CN and taxable purchases =
 * Σnet PI − DN (from posted vouchers; a cancelled one has status cancelled and nets to zero in the ledger).
 */
async function vatFor(match, from, to, outputId, inputId) {
  const date = { $gte: from, $lte: to };
  const [vat, nets] = await Promise.all([
    LedgerEntry.aggregate([
      { $match: { ...match, accountId: { $in: [outputId, inputId] }, date } },
      {
        $group: {
          _id: MONTH,
          outputVat: {
            $sum: {
              $cond: [{ $eq: ['$accountId', outputId] }, { $subtract: ['$creditCents', '$debitCents'] }, 0],
            },
          },
          inputVat: { $sum: { $cond: [{ $eq: ['$accountId', inputId] }, DR_MINUS_CR, 0] } },
        },
      },
    ]),
    Voucher.aggregate([
      { $match: { ...match, type: { $in: ['SI', 'CN', 'PI', 'DN'] }, status: 'posted', date } },
      {
        $group: {
          _id: MONTH,
          taxableSales: {
            $sum: {
              $switch: {
                branches: [
                  { case: { $eq: ['$type', 'SI'] }, then: '$totals.netCents' },
                  { case: { $eq: ['$type', 'CN'] }, then: { $multiply: ['$totals.netCents', -1] } },
                ],
                default: 0,
              },
            },
          },
          taxablePurchases: {
            $sum: {
              $switch: {
                branches: [
                  { case: { $eq: ['$type', 'PI'] }, then: '$totals.netCents' },
                  { case: { $eq: ['$type', 'DN'] }, then: { $multiply: ['$totals.netCents', -1] } },
                ],
                default: 0,
              },
            },
          },
        },
      },
    ]),
  ]);

  const byMonth = new Map();
  const month = (m) => {
    if (!byMonth.has(m))
      byMonth.set(m, { month: m, taxableSales: 0, outputVat: 0, taxablePurchases: 0, inputVat: 0 });
    return byMonth.get(m);
  };
  for (const r of vat) Object.assign(month(r._id), { outputVat: r.outputVat, inputVat: r.inputVat });
  for (const r of nets)
    Object.assign(month(r._id), { taxableSales: r.taxableSales, taxablePurchases: r.taxablePurchases });

  const list = [...byMonth.values()]
    .map((m) => ({ ...m, netPayable: m.outputVat - m.inputVat }))
    .sort((a, b) => a.month.localeCompare(b.month));
  const money = (m) => Object.fromEntries(VAT_KEYS.map((k) => [k, fromCents(m[k])]));
  // Integer cents per month from the pipelines above, added up across months.
  const totals = Object.fromEntries(VAT_KEYS.map((k) => [k, list.reduce((sum, m) => sum + m[k], 0)]));
  return { months: list.map((m) => ({ month: m.month, ...money(m) })), totals: money(totals) };
}

export async function vat(ctx, q) {
  const scope = await resolveScope(ctx, q);
  const fromStr = q.from ?? toDateString(scope.fy.startDate);
  const toStr = q.to ?? todayString();
  const from = fromDateString(fromStr);
  const to = fromDateString(toStr);
  const [outputId, inputId] = await Promise.all([
    systemAccountId(scope.match.companyId, 'VAT_OUTPUT'),
    systemAccountId(scope.match.companyId, 'VAT_INPUT'),
  ]);
  const report = await vatFor(scope.match, from, to, outputId, inputId);
  return addBranches(
    scope,
    { from: fromStr, to: toStr, ...report },
    (match) => vatFor(match, from, to, outputId, inputId),
    (r) => ({ totals: r.totals }),
  );
}

// ── Tables for CSV / XLSX export (the combined view) ───────────────────────────

const money = (header) => ({ header, type: 'money', width: 15 });
const text = (header, width = 14) => ({ header, type: 'text', width });

export const tables = {
  statement: (s) => {
    const name = s.subject.type === 'account' ? `${s.subject.code} ${s.subject.name}` : s.subject.name;
    return {
      filename: `statement-${s.from}-to-${s.to}`,
      title: `Statement: ${name}, ${s.from} to ${s.to}`,
      columns: [
        text('Date', 12),
        text('Voucher', 20),
        text('Type', 6),
        text('Narration', 36),
        money('Debit'),
        money('Credit'),
        money('Balance'),
        text('Dr/Cr', 6),
      ],
      rows: [
        [s.from, '', '', 'Opening balance', '', '', s.opening, s.openingSide],
        ...s.rows.map((r) => [
          r.date,
          r.voucherNo,
          r.voucherType,
          r.narration,
          r.debit,
          r.credit,
          r.balance,
          r.balanceSide,
        ]),
        ['', '', '', 'Total', s.totals.debit, s.totals.credit, '', ''],
        [s.to, '', '', 'Closing balance', '', '', s.closing, s.closingSide],
      ],
    };
  },
  trialBalance: (tb) => ({
    filename: `trial-balance-${tb.asOf}`,
    title: `Trial balance as of ${tb.asOf}`,
    columns: [text('Code', 8), text('Account', 30), money('Debit'), money('Credit')],
    rows: [
      ...tb.rows.map((r) => [r.account.code, r.account.name, r.debit, r.credit]),
      ['', 'Total', tb.totals.debit, tb.totals.credit],
    ],
  }),
  dayBook: (d) => ({
    filename: `day-book-${d.from}-to-${d.to}`,
    title: `Day book, ${d.from} to ${d.to}`,
    columns: [
      text('Date', 12),
      text('Voucher', 20),
      text('Type', 6),
      text('Code', 8),
      text('Account', 24),
      text('Party', 22),
      money('Debit'),
      money('Credit'),
      text('Narration', 36),
    ],
    rows: [
      ...d.vouchers.flatMap((v) =>
        v.rows.map((r) => [
          v.date,
          v.voucherNo,
          v.voucherType,
          r.account?.code ?? '',
          r.account?.name ?? '',
          r.party?.name ?? '',
          r.debit,
          r.credit,
          v.narration,
        ]),
      ),
      ['', '', '', '', 'Total', '', d.totals.debit, d.totals.credit, ''],
    ],
  }),
  profitLoss: (pl) => ({
    filename: `profit-loss-${pl.from}-to-${pl.to}`,
    title: `Profit & loss, ${pl.from} to ${pl.to}`,
    columns: [text('Section', 18), text('Code', 8), text('Line', 30), money('Amount')],
    rows: [
      ['Sales', '', 'Sales', pl.sales.sales],
      ['Sales', '', 'Less sales returns', pl.sales.salesReturns],
      ['Sales', '', 'Net sales', pl.sales.netSales],
      ['Purchases', '', 'Purchases', pl.purchases.purchases],
      ['Purchases', '', 'Less purchase returns', pl.purchases.purchaseReturns],
      ['Purchases', '', 'Net purchases', pl.purchases.netPurchases],
      ['', '', 'Gross profit', pl.grossProfit],
      ...pl.otherIncome.accounts.map((a) => ['Other income', a.code, a.name, a.amount]),
      ['Other income', '', 'Total other income', pl.otherIncome.total],
      ...pl.otherExpenses.accounts.map((a) => ['Other expenses', a.code, a.name, a.amount]),
      ['Other expenses', '', 'Total other expenses', pl.otherExpenses.total],
      ['', '', 'Net profit', pl.netProfit],
    ],
  }),
  balanceSheet: (bs) => ({
    filename: `balance-sheet-${bs.asOf}`,
    title: `Balance sheet as of ${bs.asOf}`,
    columns: [text('Section', 14), text('Code', 8), text('Account', 30), money('Amount')],
    rows: [
      ...bs.assets.accounts.map((a) => ['Assets', a.code, a.name, a.amount]),
      ['Assets', '', 'Total assets', bs.assets.total],
      ...bs.liabilities.accounts.map((a) => ['Liabilities', a.code, a.name, a.amount]),
      ['Liabilities', '', 'Total liabilities', bs.liabilities.total],
      ...bs.equity.accounts.map((a) => ['Equity', a.code, a.name, a.amount]),
      ['Equity', '', 'Retained earnings', bs.equity.retainedEarnings],
      ['Equity', '', 'Current-year profit', bs.equity.currentYearProfit],
      ['Equity', '', 'Total equity', bs.equity.total],
      ['', '', 'Total liabilities and equity', bs.totalLiabilitiesAndEquity],
      ['', '', 'Difference (must be 0)', bs.difference],
    ],
  }),
  ageing: (a) => ({
    filename: `ageing-${a.type}s-${a.asOf}`,
    title: `${a.type === 'customer' ? 'Customer' : 'Supplier'} ageing as of ${a.asOf}`,
    columns: [
      text('Party', 30),
      money('0-30 days'),
      money('31-60 days'),
      money('61-90 days'),
      money('90+ days'),
      money('Unallocated credits'),
      money('Balance'),
    ],
    rows: [
      ...a.rows.map((r) => [
        r.party.name,
        r.days0to30,
        r.days31to60,
        r.days61to90,
        r.over90,
        r.unallocated,
        r.balance,
      ]),
      [
        'Total',
        a.totals.days0to30,
        a.totals.days31to60,
        a.totals.days61to90,
        a.totals.over90,
        a.totals.unallocated,
        a.totals.balance,
      ],
    ],
  }),
  vat: (v) => ({
    filename: `vat-${v.from}-to-${v.to}`,
    title: `VAT report, ${v.from} to ${v.to}`,
    columns: [
      text('Month', 10),
      money('Taxable sales'),
      money('Output VAT'),
      money('Taxable purchases'),
      money('Input VAT'),
      money('Net payable'),
    ],
    rows: [
      ...v.months.map((m) => [
        m.month,
        m.taxableSales,
        m.outputVat,
        m.taxablePurchases,
        m.inputVat,
        m.netPayable,
      ]),
      [
        'Total',
        v.totals.taxableSales,
        v.totals.outputVat,
        v.totals.taxablePurchases,
        v.totals.inputVat,
        v.totals.netPayable,
      ],
    ],
  }),
};
