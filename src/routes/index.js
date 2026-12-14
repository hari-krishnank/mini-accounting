import { Router } from 'express';
import mongoose from 'mongoose';
import { authRoutes, meRoutes } from './auth.routes.js';
import { masterRoutes } from './master.routes.js';
import { adminRoutes } from './admin.routes.js';

export function apiRoutes(options = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
  });

  router.use('/auth', authRoutes(options));
  router.use('/me', meRoutes());
  router.use(masterRoutes());
  router.use(adminRoutes());

  return router;
}
