import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { validate } from '../middleware/validate.js';
import { auth } from '../middleware/auth.js';
import { loginBody } from '../validators/auth.validators.js';
import * as ctrl from '../controllers/auth.controller.js';

export function authRoutes({ loginRateLimit = 10 } = {}) {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: loginRateLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError('RATE_LIMITED', 429, 'Too many login attempts. Try again in 15 minutes.')),
  });

  router.post('/login', loginLimiter, validate({ body: loginBody }), asyncHandler(ctrl.login));
  router.post('/refresh', asyncHandler(ctrl.refresh));
  router.post('/logout', asyncHandler(ctrl.logout));

  return router;
}

export function meRoutes() {
  const router = Router();
  router.get('/', auth, asyncHandler(ctrl.me));
  return router;
}
