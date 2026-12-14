// Company-wide masters (SPEC.md §5, §8.5): filtered by companyId only, shared by every branch.
import { Account, Party, Tax, Item, Branch, FinancialYear, Company } from '../models/index.js';
import { AppError } from '../utils/AppError.js';
import { paginate, containsRegex } from '../utils/pagination.js';
import { toDateString, fromDateString } from '../utils/dates.js';
import { toCents, fromCents } from './money.js';

const notFound = (what) => new AppError('NOT_FOUND', 404, `${what} not found`);
const invalid = (fields, message = 'Some fields are invalid') =>
  new AppError('VALIDATION_ERROR', 422, message, fields);

const activeFilter = (includeInactive) => (includeInactive ? {} : { isActive: true });

// ── DTOs ────────────────────────────────────────────────────────────────────────

export const accountDto = (a) => ({
  id: String(a._id),
  code: a.code,
  name: a.name,
  group: a.group,
  systemKey: a.systemKey ?? null,
  isSystem: a.isSystem,
  isActive: a.isActive,
});

export const partyDto = (p) => ({
  id: String(p._id),
  type: p.type,
  name: p.name,
  email: p.email ?? '',
  phone: p.phone ?? '',
  trn: p.trn ?? '',
  creditLimit: fromCents(p.creditLimitCents),
  currency: p.currency,
  isActive: p.isActive,
});

export const taxDto = (t) => ({ id: String(t._id), name: t.name, ratePct: t.ratePct, isActive: t.isActive });

const itemDto = (i, taxesById) => {
  const tax = taxesById.get(String(i.taxId));
  return {
    id: String(i._id),
    name: i.name,
    sku: i.sku ?? '',
    price: fromCents(i.priceCents),
    tax: tax ? { id: String(tax._id), name: tax.name, ratePct: tax.ratePct } : null,
    isActive: i.isActive,
  };
};

const fyDto = (fy) => ({
  id: String(fy._id),
  label: fy.label,
  startDate: toDateString(fy.startDate),
  endDate: toDateString(fy.endDate),
  lockDate: toDateString(fy.lockDate),
  isActive: fy.isActive,
});

// ── Accounts ────────────────────────────────────────────────────────────────────

export function listAccounts(ctx, { page, limit, q, group, includeInactive }) {
  const filter = { companyId: ctx.companyId, ...activeFilter(includeInactive) };
  if (group) filter.group = group;
  if (q) filter.$or = [{ code: containsRegex(q) }, { name: containsRegex(q) }];
  return paginate(Account, filter, { page, limit, sort: { code: 1 }, map: accountDto });
}

export async function createAccount(ctx, body) {
  const account = await Account.create({ ...body, companyId: ctx.companyId });
  return accountDto(account);
}

export async function updateAccount(ctx, id, body) {
  const account = await Account.findOne({ _id: id, companyId: ctx.companyId });
  if (!account) throw notFound('Account');

  if (account.isSystem) {
    // Posting rules find these accounts by systemKey; their meaning must not change.
    const blocked = {};
    if (body.code !== undefined && body.code !== account.code)
      blocked.code = 'System accounts keep their code';
    if (body.group !== undefined && body.group !== account.group)
      blocked.group = 'System accounts keep their group';
    if (body.isActive === false) blocked.isActive = 'System accounts cannot be deactivated';
    if (Object.keys(blocked).length) throw invalid(blocked, 'System accounts can only be renamed');
  }

  account.set(body);
  await account.save();
  return accountDto(account);
}

// ── Parties ─────────────────────────────────────────────────────────────────────

export function listParties(ctx, { page, limit, q, type, includeInactive }) {
  const filter = { companyId: ctx.companyId, ...activeFilter(includeInactive) };
  if (type) filter.type = type;
  if (q) filter.name = containsRegex(q);
  return paginate(Party, filter, { page, limit, sort: { name: 1 }, map: partyDto });
}

const partyFields = ({ creditLimit, ...rest }) => ({
  ...rest,
  ...(creditLimit !== undefined && { creditLimitCents: toCents(creditLimit) }),
});

export async function createParty(ctx, body) {
  const party = await Party.create({ ...partyFields(body), companyId: ctx.companyId });
  return partyDto(party);
}

export async function updateParty(ctx, id, body) {
  const party = await Party.findOneAndUpdate(
    { _id: id, companyId: ctx.companyId },
    { $set: partyFields(body) },
    { new: true, runValidators: true },
  ).lean();
  if (!party) throw notFound('Party');
  return partyDto(party);
}

// ── Taxes ───────────────────────────────────────────────────────────────────────

export function listTaxes(ctx, { page, limit, q, includeInactive }) {
  const filter = { companyId: ctx.companyId, ...activeFilter(includeInactive) };
  if (q) filter.name = containsRegex(q);
  return paginate(Tax, filter, { page, limit, sort: { name: 1 }, map: taxDto });
}

export async function createTax(ctx, body) {
  return taxDto(await Tax.create({ ...body, companyId: ctx.companyId }));
}

export async function updateTax(ctx, id, body) {
  const tax = await Tax.findOneAndUpdate(
    { _id: id, companyId: ctx.companyId },
    { $set: body },
    {
      new: true,
      runValidators: true,
    },
  ).lean();
  if (!tax) throw notFound('Tax');
  return taxDto(tax);
}

// ── Items ───────────────────────────────────────────────────────────────────────

async function taxesById(companyId, ids) {
  const taxes = await Tax.find({ companyId, _id: { $in: ids } })
    .select('name ratePct')
    .lean();
  return new Map(taxes.map((t) => [String(t._id), t]));
}

async function assertTax(companyId, taxId) {
  if (!(await Tax.exists({ _id: taxId, companyId, isActive: true }))) {
    throw invalid({ taxId: 'Tax not found' });
  }
}

const itemFields = ({ price, ...rest }) => ({
  ...rest,
  ...(price !== undefined && { priceCents: toCents(price) }),
});

export async function listItems(ctx, { page, limit, q, includeInactive }) {
  const filter = { companyId: ctx.companyId, ...activeFilter(includeInactive) };
  if (q) filter.$or = [{ name: containsRegex(q) }, { sku: containsRegex(q) }];
  const result = await paginate(Item, filter, { page, limit, sort: { name: 1 } });
  const taxes = await taxesById(
    ctx.companyId,
    result.data.map((i) => i.taxId),
  );
  return { ...result, data: result.data.map((i) => itemDto(i, taxes)) };
}

export async function createItem(ctx, body) {
  await assertTax(ctx.companyId, body.taxId);
  const item = await Item.create({ ...itemFields(body), companyId: ctx.companyId });
  return itemDto(item, await taxesById(ctx.companyId, [item.taxId]));
}

export async function updateItem(ctx, id, body) {
  if (body.taxId) await assertTax(ctx.companyId, body.taxId);
  const item = await Item.findOneAndUpdate(
    { _id: id, companyId: ctx.companyId },
    { $set: itemFields(body) },
    { new: true, runValidators: true },
  ).lean();
  if (!item) throw notFound('Item');
  return itemDto(item, await taxesById(ctx.companyId, [item.taxId]));
}

// ── Branches, financial years, settings ────────────────────────────────────────

export async function listBranches(ctx) {
  const branches = await Branch.find({ companyId: ctx.companyId, isActive: true })
    .select('code name')
    .sort({ code: 1 })
    .lean();
  return branches.map((b) => ({ id: String(b._id), code: b.code, name: b.name }));
}

export async function listFinancialYears(ctx) {
  const years = await FinancialYear.find({ companyId: ctx.companyId }).sort({ startDate: -1 }).lean();
  return years.map(fyDto);
}

export async function setLockDate(ctx, id, { lockDate }) {
  const fy = await FinancialYear.findOne({ _id: id, companyId: ctx.companyId });
  if (!fy) throw notFound('Financial year');
  const date = lockDate === null ? null : fromDateString(lockDate);
  if (date && (date < fy.startDate || date > fy.endDate)) {
    throw invalid({
      lockDate: `Must be between ${toDateString(fy.startDate)} and ${toDateString(fy.endDate)}`,
    });
  }
  fy.lockDate = date;
  await fy.save();
  return fyDto(fy);
}

const settingsDto = (s) => ({ totalRounding: s.totalRounding, creditLimitMode: s.creditLimitMode });

export async function getSettings(ctx) {
  const company = await Company.findById(ctx.companyId).select('settings').lean();
  return settingsDto(company.settings);
}

export async function updateSettings(ctx, body) {
  const set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`settings.${k}`, v]));
  const company = await Company.findByIdAndUpdate(
    ctx.companyId,
    { $set: set },
    { new: true, runValidators: true },
  )
    .select('settings')
    .lean();
  return settingsDto(company.settings);
}
