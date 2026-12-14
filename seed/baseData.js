import bcrypt from 'bcryptjs';
import {
  Company,
  Branch,
  FinancialYear,
  Role,
  User,
  Account,
  Tax,
  Item,
  Party,
  Counter,
} from '../src/models/index.js';
import { DEFAULT_ROLES } from '../src/constants/permissions.js';
import { SYSTEM_ACCOUNTS, EXTRA_ACCOUNTS } from '../src/constants/systemAccounts.js';
import { VOUCHER_TYPE_CODES } from '../src/constants/voucherTypes.js';
import { toCents } from '../src/services/money.js';

// Demo logins (SPEC.md §6). Also listed in the README.
export const DEMO_USERS = [
  {
    name: 'Admin',
    email: 'admin@demo.test',
    password: 'Admin@123',
    roles: { DXB: 'Admin', AUH: 'Admin', SHJ: 'Admin' },
  },
  {
    name: 'Accountant',
    email: 'accountant@demo.test',
    password: 'Account@123',
    roles: { DXB: 'Accountant', AUH: 'Viewer' },
  },
  { name: 'Clerk', email: 'clerk@demo.test', password: 'Clerk@123', roles: { DXB: 'Clerk' } },
  { name: 'Viewer', email: 'viewer@demo.test', password: 'Viewer@123', roles: { DXB: 'Viewer' } },
];

const BRANCHES = [
  { code: 'DXB', name: 'Dubai' },
  { code: 'AUH', name: 'Abu Dhabi' },
  { code: 'SHJ', name: 'Sharjah' },
];

// bcrypt is slow on purpose; hash each demo password once per process (tests seed many times).
const hashCache = new Map();
async function hashPassword(password) {
  if (!hashCache.has(password)) hashCache.set(password, await bcrypt.hash(password, 10));
  return hashCache.get(password);
}

/**
 * Creates the base data in an EMPTY database: company, branches, financial year, roles,
 * demo users, chart of accounts, taxes, items, parties and voucher counters.
 * P4 adds sample vouchers. Returns the created documents for tests.
 */
export async function seedBase() {
  const company = await Company.create({ name: 'Demo Trading LLC', code: 'DEMO', baseCurrency: 'AED' });
  const companyId = company._id;

  const branches = await Branch.insertMany(BRANCHES.map((b) => ({ ...b, companyId })));
  const branchByCode = Object.fromEntries(branches.map((b) => [b.code, b]));

  const fy = await FinancialYear.create({
    companyId,
    label: '2026',
    startDate: new Date(Date.UTC(2026, 0, 1)),
    endDate: new Date(Date.UTC(2026, 11, 31)),
    lockDate: null,
    isActive: true,
  });

  const roles = await Role.insertMany(
    Object.entries(DEFAULT_ROLES).map(([name, permissions]) => ({
      companyId,
      name,
      permissions,
      isSystem: true,
    })),
  );
  const roleByName = Object.fromEntries(roles.map((r) => [r.name, r]));

  const users = await User.insertMany(
    await Promise.all(
      DEMO_USERS.map(async (u) => ({
        companyId,
        name: u.name,
        email: u.email,
        passwordHash: await hashPassword(u.password),
        branchRoles: Object.entries(u.roles).map(([code, role]) => ({
          branchId: branchByCode[code]._id,
          roleId: roleByName[role]._id,
        })),
      })),
    ),
  );
  const userByEmail = Object.fromEntries(users.map((u) => [u.email, u]));

  // Chart of accounts: 13 system accounts + a few ordinary ones.
  const accounts = await Account.insertMany([
    ...SYSTEM_ACCOUNTS.map((a) => ({ ...a, companyId, isSystem: true })),
    ...EXTRA_ACCOUNTS.map((a) => ({ ...a, companyId })),
  ]);
  const accountByKey = Object.fromEntries(accounts.filter((a) => a.systemKey).map((a) => [a.systemKey, a]));

  const [vat5, zero] = await Tax.insertMany([
    { companyId, name: 'VAT 5%', ratePct: '5' },
    { companyId, name: 'Zero rated', ratePct: '0' },
  ]);

  const items = await Item.insertMany([
    { companyId, name: 'Item A', sku: 'A-001', priceCents: toCents('125.50'), taxId: vat5._id },
    { companyId, name: 'Item B', sku: 'B-001', priceCents: toCents('99.99'), taxId: vat5._id },
    { companyId, name: 'Item C', sku: 'C-001', priceCents: toCents('50.00'), taxId: zero._id },
  ]);

  const parties = await Party.insertMany([
    { companyId, type: 'customer', name: 'Al Noor Trading', creditLimitCents: toCents('50000.00') },
    { companyId, type: 'customer', name: 'Gulf Star LLC', creditLimitCents: 0 }, // USD when L3 FX is built
    { companyId, type: 'supplier', name: 'Emirates Supplies' },
    { companyId, type: 'supplier', name: 'Desert Metals' },
  ]);

  // One voucher-number counter per branch × type for the active year, starting at 0.
  await Counter.insertMany(
    branches.flatMap((b) =>
      VOUCHER_TYPE_CODES.map((type) => ({ companyId, branchId: b._id, type, fyId: fy._id, seq: 0 })),
    ),
  );

  return {
    company,
    branches: branchByCode,
    fy,
    roles: roleByName,
    users: userByEmail,
    accounts: accountByKey,
    taxes: { vat5, zero },
    items: Object.fromEntries(items.map((i) => [i.name, i])),
    parties: Object.fromEntries(parties.map((p) => [p.name, p])),
  };
}
