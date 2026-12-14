// Users and roles (SPEC.md §8.2, §15.10).
import bcrypt from 'bcryptjs';
import { User, Role, Branch } from '../models/index.js';
import { PERMISSION_GROUPS } from '../constants/permissions.js';
import { AppError } from '../utils/AppError.js';
import { audited } from './audit.service.js';

const notFound = (what) => new AppError('NOT_FOUND', 404, `${what} not found`);

// ── Users ───────────────────────────────────────────────────────────────────────

async function lookups(companyId) {
  const [branches, roles] = await Promise.all([
    Branch.find({ companyId }).select('code name').lean(),
    Role.find({ companyId }).select('name').lean(),
  ]);
  return {
    branches: new Map(branches.map((b) => [String(b._id), b])),
    roles: new Map(roles.map((r) => [String(r._id), r])),
  };
}

function userDto(u, { branches, roles }) {
  return {
    id: String(u._id),
    name: u.name,
    email: u.email,
    isActive: u.isActive,
    branchRoles: u.branchRoles
      .map((br) => {
        const b = branches.get(String(br.branchId));
        const r = roles.get(String(br.roleId));
        return b && r
          ? { branch: { id: String(b._id), code: b.code }, role: { id: String(r._id), name: r.name } }
          : null;
      })
      .filter(Boolean),
  };
}

/** Every branchId and roleId must belong to this company. */
function assertBranchRoles(branchRoles, maps) {
  const fields = {};
  branchRoles.forEach((br, i) => {
    if (!maps.branches.has(br.branchId)) fields[`branchRoles.${i}.branchId`] = 'Unknown branch';
    if (!maps.roles.has(br.roleId)) fields[`branchRoles.${i}.roleId`] = 'Unknown role';
  });
  if (Object.keys(fields).length)
    throw new AppError('VALIDATION_ERROR', 422, 'Some fields are invalid', fields);
}

export async function listUsers(ctx) {
  const [users, maps] = await Promise.all([
    User.find({ companyId: ctx.companyId })
      .select('name email isActive branchRoles')
      .sort({ name: 1 })
      .lean(),
    lookups(ctx.companyId),
  ]);
  return { data: users.map((u) => userDto(u, maps)) };
}

export async function createUser(ctx, { password, ...body }) {
  const maps = await lookups(ctx.companyId);
  assertBranchRoles(body.branchRoles, maps);
  const passwordHash = await bcrypt.hash(password, 10);
  return audited(ctx, { action: 'user.create', entity: 'user' }, async (session) => {
    const [user] = await User.create([{ ...body, companyId: ctx.companyId, passwordHash }], { session });
    return { id: user._id, label: user.email, after: userDto(user, maps) };
  });
}

export async function updateUser(ctx, id, { password, ...body }) {
  if (id === ctx.userId && body.isActive === false) {
    throw new AppError('LOCKOUT', 422, 'You cannot deactivate your own account');
  }
  const maps = await lookups(ctx.companyId);
  if (body.branchRoles) assertBranchRoles(body.branchRoles, maps);

  const passwordHash = password ? await bcrypt.hash(password, 10) : null;
  return audited(ctx, { action: 'user.update', entity: 'user' }, async (session) => {
    const user = await User.findOne({ _id: id, companyId: ctx.companyId }).session(session);
    if (!user) throw notFound('User');
    const before = userDto(user, maps);
    user.set(body);
    if (passwordHash) user.passwordHash = passwordHash;
    await user.save({ session });
    // The log records that the password changed, never the hash.
    const after = { ...userDto(user, maps), ...(passwordHash && { passwordChanged: true }) };
    return { id: user._id, label: user.email, before, after, result: userDto(user, maps) };
  });
}

// ── Roles and permissions ──────────────────────────────────────────────────────

const roleDto = (r) => ({
  id: String(r._id),
  name: r.name,
  permissions: r.permissions,
  isSystem: r.isSystem,
});

export async function listRoles(ctx) {
  const roles = await Role.find({ companyId: ctx.companyId }).sort({ name: 1 }).lean();
  return roles.map(roleDto);
}

export function listPermissions() {
  return PERMISSION_GROUPS.map((g) => ({
    module: g.module,
    label: g.label,
    permissions: g.actions.map((a) => `${g.module}.${a}`),
  }));
}

export function setRolePermissions(ctx, id, body) {
  return audited(ctx, { action: 'role.update', entity: 'role' }, (session) =>
    saveRole(ctx, id, body, session),
  );
}

async function saveRole(ctx, id, { permissions }, session) {
  const role = await Role.findOne({ _id: id, companyId: ctx.companyId }).session(session);
  if (!role) throw notFound('Role');
  const before = roleDto(role);

  // Nobody may remove role management from the Admin role, or from the role they are using now:
  // otherwise no one could undo the change.
  const isOwnRole = role.name === ctx.role;
  if ((role.name === 'Admin' || isOwnRole) && !permissions.includes('admin.roles')) {
    throw new AppError('LOCKOUT', 422, `The ${role.name} role must keep admin.roles`);
  }

  role.permissions = permissions;
  await role.save({ session });
  return { id: role._id, label: role.name, before, after: roleDto(role) };
}
