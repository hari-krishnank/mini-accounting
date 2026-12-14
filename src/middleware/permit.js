import { AppError } from '../utils/AppError.js';

/**
 * Requires every listed permission for the user's role in the current branch.
 * Runs after tenant(). Every route except /auth/*, /health and /me must use it.
 *
 *   router.post('/:id/post', auth, tenant, permit('voucher.post'), handler)
 */
export function permit(...required) {
  return (req, _res, next) => {
    const missing = required.find((p) => !req.ctx?.permissions.has(p));
    if (missing) return next(new AppError('FORBIDDEN', 403, `Missing permission ${missing}`));
    next();
  };
}
