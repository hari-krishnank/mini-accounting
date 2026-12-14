import request from 'supertest';
import { DEMO_USERS } from '../../seed/baseData.js';

export const PASSWORDS = Object.fromEntries(DEMO_USERS.map((u) => [u.email, u.password]));

/** The `rt=...` refresh cookie from a response, ready to send back in a Cookie header. */
export function refreshCookie(res) {
  const raw = [].concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('rt='));
  return raw ? raw.split(';')[0] : null;
}

/** Logs in a demo user. Returns { res, token, cookie, branches }. */
export async function login(app, email, password = PASSWORDS[email]) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  return { res, token: res.body.accessToken, cookie: refreshCookie(res), branches: res.body.branches };
}

/** A small wrapper that adds the Bearer token and the X-Branch-Id header to every call. */
export function as(app, token, branchId) {
  const withHeaders = (req) => {
    if (token) req.set('Authorization', `Bearer ${token}`);
    if (branchId) req.set('X-Branch-Id', String(branchId));
    return req;
  };
  return {
    get: (url) => withHeaders(request(app).get(url)),
    post: (url) => withHeaders(request(app).post(url)),
    put: (url) => withHeaders(request(app).put(url)),
    patch: (url) => withHeaders(request(app).patch(url)),
    delete: (url) => withHeaders(request(app).delete(url)),
  };
}
