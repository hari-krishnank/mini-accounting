// OpenAPI description served at /api/docs. Completed in the backend wrap-up phase.
const bearer = [{ bearerAuth: [] }];
const branch = { $ref: '#/components/parameters/Branch' };
const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };

const op = (tag, summary, permission, extra = {}) => ({
  tags: [tag],
  summary,
  description: permission ? `Permission: \`${permission}\`` : undefined,
  security: permission ? bearer : undefined,
  parameters: permission ? [branch, ...(extra.parameters ?? [])] : extra.parameters,
  ...(extra.body && {
    requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
  }),
  responses: { 200: { description: 'OK' }, default: { $ref: '#/components/responses/Error' } },
});

const crud = (path, tag, name) => ({
  [`/${path}`]: {
    get: op(tag, `List ${name}`, 'master.view'),
    post: op(tag, `Create a ${name.replace(/s$/, '')}`, 'master.manage', { body: true }),
  },
  [`/${path}/{id}`]: {
    patch: op(tag, `Update a ${name.replace(/s$/, '')}`, 'master.manage', { parameters: [id], body: true }),
  },
});

export const openApiDoc = {
  openapi: '3.0.3',
  info: {
    title: 'Mini Accounting & Voucher System API',
    version: '0.2.0',
    description:
      'Errors always look like `{ "error": { "code", "message", "fields" } }`. Money is sent and returned as decimal strings, e.g. `"125.50"`. Branch-scoped routes need the `X-Branch-Id` header; the user must have a role in that branch.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    parameters: {
      Branch: { name: 'X-Branch-Id', in: 'header', required: true, schema: { type: 'string' } },
    },
    responses: {
      Error: {
        description: 'Error',
        content: {
          'application/json': {
            example: { error: { code: 'VALIDATION_ERROR', message: 'Some fields are invalid', fields: {} } },
          },
        },
      },
    },
  },
  paths: {
    '/health': { get: op('System', 'Health check') },
    '/auth/login': { post: op('Auth', 'Log in; sets the refresh cookie', null, { body: true }) },
    '/auth/refresh': { post: op('Auth', 'New access token from the refresh cookie (rotates it)') },
    '/auth/logout': { post: op('Auth', 'Revoke the refresh cookie') },
    '/me': { get: { ...op('Auth', 'Current user, branches, roles and permissions'), security: bearer } },
    '/branches': { get: op('Masters', 'List branches', 'master.view') },
    ...crud('accounts', 'Masters', 'accounts'),
    ...crud('parties', 'Masters', 'parties'),
    ...crud('items', 'Masters', 'items'),
    ...crud('taxes', 'Masters', 'taxes'),
    '/financial-years': { get: op('Masters', 'List financial years', 'master.view') },
    '/financial-years/{id}': {
      patch: op('Admin', 'Set the period lock date', 'admin.period', { parameters: [id], body: true }),
    },
    '/settings': {
      get: op('Admin', 'Company settings', 'admin.settings'),
      patch: op('Admin', 'Update company settings', 'admin.settings', { body: true }),
    },
    '/users': {
      get: op('Admin', 'List users', 'admin.users'),
      post: op('Admin', 'Create a user', 'admin.users', { body: true }),
    },
    '/users/{id}': { patch: op('Admin', 'Update a user', 'admin.users', { parameters: [id], body: true }) },
    '/roles': { get: op('Admin', 'List roles', 'admin.roles') },
    '/permissions': { get: op('Admin', 'All permissions, grouped by module', 'admin.roles') },
    '/roles/{id}/permissions': {
      put: op('Admin', 'Save a role’s permissions (tick grid)', 'admin.roles', {
        parameters: [id],
        body: true,
      }),
    },
    '/vouchers': {
      get: op(
        'Vouchers',
        'Voucher console: filters type, status, partyId, from, to, q; with summary',
        'voucher.view',
      ),
      post: op(
        'Vouchers',
        'Create a draft, or post now with post:true (also needs voucher.post)',
        'voucher.create',
        {
          body: true,
        },
      ),
    },
    '/vouchers/preview': {
      post: op('Vouchers', 'Totals and ledger rows without saving or taking a number', 'voucher.create', {
        body: true,
      }),
    },
    '/vouchers/next-number': {
      get: op('Vouchers', 'Tentative next number for ?type= (does not reserve it)', 'voucher.create'),
    },
    '/vouchers/{id}': {
      get: op('Vouchers', 'One voucher with its ledger rows', 'voucher.view', { parameters: [id] }),
      put: op(
        'Vouchers',
        'Edit. Draft: own draft or voucher.edit. Posted: voucher.edit and If-Match: <version> (428 without, 409 if stale); ledger rows are replaced in one transaction',
        'voucher.edit',
        { parameters: [id], body: true },
      ),
      delete: op('Vouchers', 'Delete a draft (posted → 409; a clerk only their own)', 'voucher.delete', {
        parameters: [id],
      }),
    },
    '/vouchers/{id}/post': {
      post: op('Vouchers', 'Post a draft: takes the number, writes the ledger', 'voucher.post', {
        parameters: [id],
      }),
    },
    '/vouchers/{id}/cancel': {
      post: op(
        'Vouchers',
        'Cancel with { reason } (5–500 chars): adds reversal rows, keeps the number; 409 HAS_LINKED_RECEIPT for a linked invoice',
        'voucher.cancel',
        { parameters: [id], body: true },
      ),
    },
    '/reports/statement': {
      get: op(
        'Reports',
        'Account or party statement: ?accountId|partyId&from&to&page&limit. Opening, rows with running balance (Dr/Cr), totals, closing',
        'report.view',
      ),
    },
    '/reports/trial-balance': {
      get: op('Reports', 'Trial balance ?asOf; balanced: true when Σdebit = Σcredit', 'report.view'),
    },
    '/reports/day-book': {
      get: op('Reports', 'Ledger rows grouped by voucher ?from&to&page&limit', 'report.view'),
    },
    '/reports/profit-loss': {
      get: op(
        'Reports',
        'Net sales, net purchases, gross profit, other income/expenses, net profit ?from&to',
        'report.view',
      ),
    },
    '/reports/balance-sheet': {
      get: op(
        'Reports',
        'Assets, liabilities, equity incl. current-year profit ?asOf; balanced and difference',
        'report.view',
      ),
    },
    '/vouchers/{id}/history': {
      get: op('Vouchers', 'Audit history, newest first, with field diffs', 'audit.view', {
        parameters: [id],
      }),
    },
  },
};
