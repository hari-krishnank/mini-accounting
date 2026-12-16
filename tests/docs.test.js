import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { openApiDoc } from '../src/docs/swagger.js';
import { authRoutes, meRoutes } from '../src/routes/auth.routes.js';
import { masterRoutes } from '../src/routes/master.routes.js';
import { adminRoutes } from '../src/routes/admin.routes.js';
import { voucherRoutes } from '../src/routes/voucher.routes.js';
import { reportRoutes } from '../src/routes/report.routes.js';
import { auditRoutes } from '../src/routes/audit.routes.js';

// Same mount points as src/routes/index.js.
const MOUNTS = [
  ['/auth', authRoutes()],
  ['/me', meRoutes()],
  ['/vouchers', voucherRoutes()],
  ['/reports', reportRoutes()],
  ['/audit', auditRoutes()],
  ['', masterRoutes()],
  ['', adminRoutes()],
];

/** Every "METHOD /path" the API serves, in OpenAPI form (/vouchers/{id}). */
function apiRoutes() {
  const routes = ['GET /health'];
  for (const [prefix, router] of MOUNTS) {
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const path =
        `${prefix}${layer.route.path === '/' ? '' : layer.route.path}`.replace(/:(\w+)/g, '{$1}') || '/';
      for (const method of Object.keys(layer.route.methods)) routes.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return routes.sort();
}

function documentedRoutes() {
  return Object.entries(openApiDoc.paths)
    .flatMap(([path, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${path}`))
    .sort();
}

/** Every "$ref" string anywhere in the document. */
function refs(node, found = []) {
  if (Array.isArray(node)) node.forEach((n) => refs(n, found));
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref') found.push(value);
      else refs(value, found);
    }
  }
  return found;
}

describe('API documentation (Swagger)', () => {
  it('documents every route the API serves, and nothing that does not exist', () => {
    expect(documentedRoutes()).toEqual(apiRoutes());
  });

  it('every $ref points to a defined component', () => {
    const missing = refs(openApiDoc).filter((r) => {
      const [, section, name] = r.match(/^#\/components\/(\w+)\/(\w+)$/) ?? [];
      return !section || !openApiDoc.components[section]?.[name];
    });
    expect(missing).toEqual([]);
  });

  it('serves the Swagger UI at /api/docs', async () => {
    const res = await request(createApp()).get('/api/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });
});
