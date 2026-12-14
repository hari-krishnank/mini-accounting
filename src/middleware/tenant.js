import mongoose from 'mongoose';
import { User, Branch, Role } from '../models/index.js';
import { AppError } from '../utils/AppError.js';

// Fields a client may never set: they come from the token, the header or the server (SPEC.md §8.3).
const SERVER_OWNED = ['companyId', 'branchId', 'number', 'version', 'status'];

/**
 * Runs after auth(). Works out who is acting, in which company and branch, with which permissions.
 * - companyId: from the token.
 * - branchId: from the X-Branch-Id header, and only if the user has a role in that branch.
 * Sets req.ctx and removes server-owned fields from the body.
 */
export async function tenant(req, _res, next) {
  try {
    const { userId, companyId } = req.auth;
    const branchId = req.get('X-Branch-Id');
    if (!branchId) throw new AppError('BRANCH_REQUIRED', 400, 'Select a branch (X-Branch-Id header)');

    const user = await User.findOne({ _id: userId, companyId, isActive: true })
      .select('name branchRoles')
      .lean();
    if (!user) throw new AppError('UNAUTHENTICATED', 401, 'Please log in');

    const forbidden = new AppError('BRANCH_FORBIDDEN', 403, 'You have no access to this branch');
    if (!mongoose.isValidObjectId(branchId)) throw forbidden;

    const branchRole = user.branchRoles.find((br) => String(br.branchId) === branchId);
    if (!branchRole) throw forbidden;

    const [branch, role] = await Promise.all([
      Branch.findOne({ _id: branchId, companyId, isActive: true }).select('code name').lean(),
      Role.findOne({ _id: branchRole.roleId, companyId }).select('name permissions').lean(),
    ]);
    if (!branch || !role) throw forbidden;

    req.ctx = {
      userId: String(user._id),
      userName: user.name,
      companyId: String(companyId),
      branchId: String(branch._id),
      branch: { id: String(branch._id), code: branch.code, name: branch.name },
      role: role.name,
      permissions: new Set(role.permissions),
      ip: req.ip,
      userAgent: req.get('User-Agent') ?? '',
    };

    if (req.body && typeof req.body === 'object') {
      for (const key of SERVER_OWNED) delete req.body[key];
    }
    next();
  } catch (err) {
    next(err);
  }
}
