import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { tenant } from '../middleware/tenant.js';
import { permit } from '../middleware/permit.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler as h } from '../utils/asyncHandler.js';
import { auditQuery } from '../validators/audit.validators.js';
import * as c from '../controllers/audit.controller.js';

// L3 audit report. Read only: there is deliberately no route that changes or deletes an audit row.
export function auditRoutes() {
  const r = Router();
  r.use(auth, tenant, permit('audit.view')); // mounted at /audit
  r.get('/', validate({ query: auditQuery }), h(c.report));
  return r;
}
