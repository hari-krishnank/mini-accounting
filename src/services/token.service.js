import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import ms from 'ms';
import { env } from '../config/env.js';

export const REFRESH_COOKIE = 'rt';

/** Short-lived access token. Holds only the user and company; roles are read fresh on every request. */
export function signAccessToken(user) {
  return jwt.sign({ sub: String(user._id), cid: String(user.companyId) }, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TTL,
  });
}

/** Throws jwt.TokenExpiredError / JsonWebTokenError on a bad token. */
export function verifyAccessToken(token) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
}

/** A random opaque refresh token; only its keyed hash is stored. */
export function newRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token) {
  return crypto.createHmac('sha256', env.JWT_REFRESH_SECRET).update(token).digest('hex');
}

export const refreshTtlMs = () => ms(env.REFRESH_TTL);

export function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    // Cross-site (Vercel → Render) needs SameSite=None, which needs Secure.
    sameSite: env.COOKIE_SECURE ? 'none' : 'lax',
    path: '/api/v1/auth',
    maxAge: refreshTtlMs(),
  };
}
