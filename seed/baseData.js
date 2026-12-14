import bcrypt from 'bcryptjs';
import { Company, Branch, FinancialYear, Role, User } from '../src/models/index.js';
import { DEFAULT_ROLES } from '../src/constants/permissions.js';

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
 * Creates the base data into an EMPTY database: company, branches, financial year,
 * roles and demo users. Later phases add accounts, parties, items, taxes, counters and
 * sample vouchers here. Returns the created ids for tests.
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

  return { company, branches: branchByCode, fy, roles: roleByName, users: userByEmail };
}
