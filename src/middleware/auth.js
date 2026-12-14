import jwt from 'jsonwebtoken';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../services/token.service.js';

/** Requires a valid Bearer access token. Sets req.auth = { userId, companyId }. */
export function auth(req, _res, next) {
  const header = req.get('Authorization') ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return next(new AppError('UNAUTHENTICATED', 401, 'Please log in'));
  }
  try {
    const payload = verifyAccessToken(token);
    req.auth = { userId: payload.sub, companyId: payload.cid };
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return next(new AppError('TOKEN_EXPIRED', 401, 'Session expired'));
    }
    next(new AppError('UNAUTHENTICATED', 401, 'Please log in'));
  }
}
