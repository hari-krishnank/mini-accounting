import { Router } from 'express';
import mongoose from 'mongoose';
import { authRoutes, meRoutes } from './auth.routes.js';
import { masterRoutes } from './master.routes.js';
import { adminRoutes } from './admin.routes.js';
import { voucherRoutes } from './voucher.routes.js';
import { reportRoutes } from './report.routes.js';
import { auditRoutes } from './audit.routes.js';

export function apiRoutes(options = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
  });

  router.use('/auth', authRoutes(options));
  router.use('/me', meRoutes());
  router.use('/vouchers', voucherRoutes());
  router.use('/reports', reportRoutes());
  router.use('/audit', auditRoutes());
  router.use(masterRoutes());
  router.use(adminRoutes());

  return router;
}
