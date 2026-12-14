import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { tenant } from '../middleware/tenant.js';
import { permit } from '../middleware/permit.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler as h } from '../utils/asyncHandler.js';
import { idParams } from '../validators/common.js';
import * as v from '../validators/admin.validators.js';
import * as c from '../controllers/admin.controller.js';

export function adminRoutes() {
  const r = Router();
  // Only on this router's own paths, so unknown URLs still get a 404.
  r.use(['/users', '/roles', '/permissions'], auth, tenant);

  const users = permit('admin.users');
  r.get('/users', users, h(c.listUsers));
  r.post('/users', users, validate({ body: v.userCreate }), h(c.createUser));
  r.patch('/users/:id', users, validate({ params: idParams, body: v.userUpdate }), h(c.updateUser));

  const roles = permit('admin.roles');
  r.get('/roles', roles, h(c.listRoles));
  r.get('/permissions', roles, h(c.listPermissions));
  r.put(
    '/roles/:id/permissions',
    roles,
    validate({ params: idParams, body: v.rolePermissions }),
    h(c.setRolePermissions),
  );

  return r;
}
