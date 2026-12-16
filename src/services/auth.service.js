import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { User, RefreshToken, Branch, Role, Company, FinancialYear } from '../models/index.js';
import { AppError } from '../utils/AppError.js';
import { toDateString } from '../utils/dates.js';
import { logger } from '../utils/logger.js';
import { signAccessToken, newRefreshToken, hashRefreshToken, refreshTtlMs } from './token.service.js';
import * as audit from './audit.service.js';

const invalidCredentials = () => new AppError('INVALID_CREDENTIALS', 401, 'Email or password is incorrect');
const refreshInvalid = () => new AppError('REFRESH_INVALID', 401, 'Session expired, please log in again');

// Compared against when the email is unknown, so both failures take the same time.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

async function issueRefreshToken(userId, family, meta) {
  const token = newRefreshToken();
  const tokenHash = hashRefreshToken(token);
  await RefreshToken.create({
    userId,
    tokenHash,
    family,
    expiresAt: new Date(Date.now() + refreshTtlMs()),
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return { token, tokenHash };
}

/** The user's branches with the role and permissions they have in each. */
export async function branchesFor(user) {
  const branchIds = user.branchRoles.map((br) => br.branchId);
  const roleIds = user.branchRoles.map((br) => br.roleId);
  const [branches, roles] = await Promise.all([
    Branch.find({ _id: { $in: branchIds }, companyId: user.companyId, isActive: true })
      .select('code name')
      .lean(),
    Role.find({ _id: { $in: roleIds }, companyId: user.companyId })
      .select('name permissions')
      .lean(),
  ]);
  const roleById = new Map(roles.map((r) => [String(r._id), r]));
  const branchById = new Map(branches.map((b) => [String(b._id), b]));

  return user.branchRoles
    .map((br) => {
      const branch = branchById.get(String(br.branchId));
      const role = roleById.get(String(br.roleId));
      if (!branch || !role) return null;
      return {
        id: String(branch._id),
        code: branch.code,
        name: branch.name,
        role: role.name,
        permissions: role.permissions,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.code.localeCompare(b.code));
}

const publicUser = (u) => ({ id: String(u._id), name: u.name, email: u.email });

/**
 * L3: logins, failed logins and logouts go to the audit log as company-wide rows (branchId null).
 * An unknown email belongs to no company, so it only goes to the server log.
 */
function logAuth(user, action, meta, reason = null) {
  return audit.log({
    ctx: {
      companyId: user.companyId,
      branchId: null,
      userId: user._id,
      userName: user.name,
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
    action,
    entity: 'auth',
    entityId: user._id,
    entityLabel: user.email,
    reason,
  });
}

export async function login({ email, password }, meta) {
  // Inactive users are found too, so their attempt is logged; they are still refused.
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || !user.isActive) {
    if (user) await logAuth(user, 'auth.login_failed', meta, ok ? 'User is inactive' : 'Wrong password');
    else logger.warn({ ip: meta.ip }, 'login failed: unknown email');
    throw invalidCredentials(); // the same answer in every case
  }

  const { token: refreshToken } = await issueRefreshToken(user._id, crypto.randomUUID(), meta);
  await logAuth(user, 'auth.login', meta);
  const branches = await branchesFor(user);

  return {
    accessToken: signAccessToken(user),
    refreshToken,
    user: publicUser(user),
    branches: branches.map(({ permissions: _p, ...b }) => b),
  };
}

/**
 * Rotates a refresh token: the presented one is revoked and a new one is issued in the
 * same family. Presenting an already-revoked token means it was copied, so the whole
 * family is revoked and the user must log in again.
 */
export async function refresh(presented, meta) {
  if (!presented) throw refreshInvalid();
  const tokenHash = hashRefreshToken(presented);
  const row = await RefreshToken.findOne({ tokenHash }).lean();
  if (!row) throw refreshInvalid();

  const revokeFamily = () =>
    RefreshToken.updateMany({ family: row.family, revokedAt: null }, { $set: { revokedAt: new Date() } });

  if (row.revokedAt) {
    await revokeFamily();
    throw refreshInvalid();
  }
  if (row.expiresAt <= new Date()) throw refreshInvalid();

  const user = await User.findOne({ _id: row.userId, isActive: true }).lean();
  if (!user) {
    await revokeFamily();
    throw refreshInvalid();
  }

  const next = newRefreshToken();
  const nextHash = hashRefreshToken(next);
  // Atomic: only one request can rotate a given token.
  const rotated = await RefreshToken.findOneAndUpdate(
    { _id: row._id, revokedAt: null },
    { $set: { revokedAt: new Date(), replacedBy: nextHash } },
  );
  if (!rotated) {
    await revokeFamily();
    throw refreshInvalid();
  }
  await RefreshToken.create({
    userId: user._id,
    tokenHash: nextHash,
    family: row.family,
    expiresAt: new Date(Date.now() + refreshTtlMs()),
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return { accessToken: signAccessToken(user), refreshToken: next };
}

export async function logout(presented, meta = {}) {
  if (!presented) return;
  const row = await RefreshToken.findOneAndUpdate(
    { tokenHash: hashRefreshToken(presented), revokedAt: null },
    { $set: { revokedAt: new Date() } },
  ).lean();
  if (!row) return;
  const user = await User.findById(row.userId).select('companyId name email').lean();
  if (user) await logAuth(user, 'auth.logout', meta);
}

export async function me(userId, companyId) {
  const user = await User.findOne({ _id: userId, companyId, isActive: true }).lean();
  if (!user) throw new AppError('UNAUTHENTICATED', 401, 'Please log in');

  const [branches, company, fy] = await Promise.all([
    branchesFor(user),
    Company.findById(companyId).select('name code baseCurrency settings').lean(),
    FinancialYear.findOne({ companyId, isActive: true }).select('label startDate endDate lockDate').lean(),
  ]);

  return {
    user: publicUser(user),
    branches,
    company: company && {
      name: company.name,
      code: company.code,
      baseCurrency: company.baseCurrency,
      settings: company.settings,
    },
    activeFy: fy && {
      id: String(fy._id),
      label: fy.label,
      startDate: toDateString(fy.startDate),
      endDate: toDateString(fy.endDate),
      lockDate: toDateString(fy.lockDate),
    },
  };
}
