// Company-wide masters (SPEC.md §5, §8.5): filtered by companyId only, shared by every branch.
import { Account, Party, Tax, Item, Branch, FinancialYear, Company } from '../models/index.js';
import { AppError } from '../utils/AppError.js';
import { paginate, containsRegex } from '../utils/pagination.js';
import { toDateString, fromDateString } from '../utils/dates.js';
import { toCents, fromCents } from './money.js';
import { audited } from './audit.service.js';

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

const create = { action: 'master.create' };
const update = { action: 'master.update' };

export function createAccount(ctx, body) {
  return audited(ctx, { ...create, entity: 'account' }, async (session) => {
    const [account] = await Account.create([{ ...body, companyId: ctx.companyId }], { session });
    return { id: account._id, label: `${account.code} ${account.name}`, after: accountDto(account) };
  });
}

export function updateAccount(ctx, id, body) {
  return audited(ctx, { ...update, entity: 'account' }, (session) => saveAccount(ctx, id, body, session));
}

async function saveAccount(ctx, id, body, session) {
  const account = await Account.findOne({ _id: id, companyId: ctx.companyId }).session(session);
  if (!account) throw notFound('Account');
  const before = accountDto(account);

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
  await account.save({ session });
  return { id: account._id, label: `${account.code} ${account.name}`, before, after: accountDto(account) };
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

export function createParty(ctx, body) {
  return audited(ctx, { ...create, entity: 'party' }, async (session) => {
    const [party] = await Party.create([{ ...partyFields(body), companyId: ctx.companyId }], { session });
    return { id: party._id, label: party.name, after: partyDto(party) };
  });
}

export function updateParty(ctx, id, body) {
  return audited(ctx, { ...update, entity: 'party' }, async (session) => {
    const filter = { _id: id, companyId: ctx.companyId };
    const old = await Party.findOne(filter).session(session).lean();
    if (!old) throw notFound('Party');
    const party = await Party.findOneAndUpdate(
      filter,
      { $set: partyFields(body) },
      { new: true, runValidators: true, session },
    ).lean();
    return { id: party._id, label: party.name, before: partyDto(old), after: partyDto(party) };
  });
}

// ── Taxes ───────────────────────────────────────────────────────────────────────

export function listTaxes(ctx, { page, limit, q, includeInactive }) {
  const filter = { companyId: ctx.companyId, ...activeFilter(includeInactive) };
  if (q) filter.name = containsRegex(q);
  return paginate(Tax, filter, { page, limit, sort: { name: 1 }, map: taxDto });
}

export function createTax(ctx, body) {
  return audited(ctx, { ...create, entity: 'tax' }, async (session) => {
    const [tax] = await Tax.create([{ ...body, companyId: ctx.companyId }], { session });
    return { id: tax._id, label: tax.name, after: taxDto(tax) };
  });
}

export function updateTax(ctx, id, body) {
  return audited(ctx, { ...update, entity: 'tax' }, async (session) => {
    const filter = { _id: id, companyId: ctx.companyId };
    const old = await Tax.findOne(filter).session(session).lean();
    if (!old) throw notFound('Tax');
    const tax = await Tax.findOneAndUpdate(
      filter,
      { $set: body },
      { new: true, runValidators: true, session },
    ).lean();
    return { id: tax._id, label: tax.name, before: taxDto(old), after: taxDto(tax) };
  });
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
  const taxes = await taxesById(ctx.companyId, [body.taxId]);
  return audited(ctx, { ...create, entity: 'item' }, async (session) => {
    const [item] = await Item.create([{ ...itemFields(body), companyId: ctx.companyId }], { session });
    return { id: item._id, label: item.name, after: itemDto(item, taxes) };
  });
}

export async function updateItem(ctx, id, body) {
  if (body.taxId) await assertTax(ctx.companyId, body.taxId);
  return audited(ctx, { ...update, entity: 'item' }, async (session) => {
    const filter = { _id: id, companyId: ctx.companyId };
    const old = await Item.findOne(filter).session(session).lean();
    if (!old) throw notFound('Item');
    const item = await Item.findOneAndUpdate(
      filter,
      { $set: itemFields(body) },
      { new: true, runValidators: true, session },
    ).lean();
    const taxes = await taxesById(ctx.companyId, [old.taxId, item.taxId]);
    return { id: item._id, label: item.name, before: itemDto(old, taxes), after: itemDto(item, taxes) };
  });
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

export function setLockDate(ctx, id, body) {
  return audited(ctx, { action: 'period.update', entity: 'financialYear' }, (session) =>
    saveLockDate(ctx, id, body, session),
  );
}

async function saveLockDate(ctx, id, { lockDate }, session) {
  const fy = await FinancialYear.findOne({ _id: id, companyId: ctx.companyId }).session(session);
  if (!fy) throw notFound('Financial year');
  const before = fyDto(fy);
  const date = lockDate === null ? null : fromDateString(lockDate);
  if (date && (date < fy.startDate || date > fy.endDate)) {
    throw invalid({
      lockDate: `Must be between ${toDateString(fy.startDate)} and ${toDateString(fy.endDate)}`,
    });
  }
  fy.lockDate = date;
  await fy.save({ session });
  return { id: fy._id, label: fy.label, before, after: fyDto(fy) };
}

const settingsDto = (s) => ({
  totalRounding: s.totalRounding,
  creditLimitMode: s.creditLimitMode,
  makerChecker: Boolean(s.makerChecker),
});

export async function getSettings(ctx) {
  const company = await Company.findById(ctx.companyId).select('settings').lean();
  return settingsDto(company.settings);
}

export function updateSettings(ctx, body) {
  return audited(ctx, { action: 'settings.update', entity: 'settings' }, async (session) => {
    const set = Object.fromEntries(Object.entries(body).map(([k, v]) => [`settings.${k}`, v]));
    const old = await Company.findById(ctx.companyId).select('settings').session(session).lean();
    const company = await Company.findByIdAndUpdate(
      ctx.companyId,
      { $set: set },
      { new: true, runValidators: true, session },
    )
      .select('settings')
      .lean();
    return {
      id: ctx.companyId,
      label: 'Company settings',
      before: settingsDto(old.settings),
      after: settingsDto(company.settings),
    };
  });
}
