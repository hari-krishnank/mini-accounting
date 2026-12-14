import { Router } from 'express';
import mongoose from 'mongoose';
import { authRoutes, meRoutes } from './auth.routes.js';
import { auth } from '../middleware/auth.js';
import { tenant } from '../middleware/tenant.js';
import { permit } from '../middleware/permit.js';

export function apiRoutes(options = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
  });

  router.use('/auth', authRoutes(options));
  router.use('/me', meRoutes());

  // TEMPORARY (P1): proves the auth → tenant → permit chain. Removed in P2.
  const ping = (req, res) =>
    res.json({
      ok: true,
      ctx: { ...req.ctx, permissions: [...req.ctx.permissions] },
      body: req.body ?? {},
    });
  router.get('/_ping', auth, tenant, permit('voucher.view'), ping);
  router.post('/_ping', auth, tenant, permit('voucher.post'), ping);

  return router;
}
