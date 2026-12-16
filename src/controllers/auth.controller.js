import * as authService from '../services/auth.service.js';
import { REFRESH_COOKIE, refreshCookieOptions } from '../services/token.service.js';

const meta = (req) => ({ ip: req.ip, userAgent: req.get('User-Agent') ?? '' });

export async function login(req, res) {
  const { refreshToken, ...body } = await authService.login(req.valid.body, meta(req));
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
  res.json(body);
}

export async function refresh(req, res) {
  try {
    const { refreshToken, accessToken } = await authService.refresh(req.cookies?.[REFRESH_COOKIE], meta(req));
    res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
    res.json({ accessToken });
  } catch (err) {
    const { maxAge: _m, ...opts } = refreshCookieOptions();
    res.clearCookie(REFRESH_COOKIE, opts);
    throw err;
  }
}

export async function logout(req, res) {
  await authService.logout(req.cookies?.[REFRESH_COOKIE], meta(req));
  const { maxAge: _m, ...opts } = refreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE, opts);
  res.status(204).end();
}

export async function me(req, res) {
  res.json(await authService.me(req.auth.userId, req.auth.companyId));
}
