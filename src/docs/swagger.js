// OpenAPI 3.0 description of the API, served by swagger-ui-express at /api/docs.
// Request schemas mirror src/validators/*.js; the examples are based on real responses from the demo data.
// tests/docs.test.js checks that every route in src/routes is documented here.
import { PERMISSIONS } from '../constants/permissions.js';
import { VOUCHER_TYPE_CODES } from '../constants/voucherTypes.js';
import { ACCOUNT_GROUPS } from '../constants/systemAccounts.js';

// ---------------------------------------------------------------- helpers

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const param = (name) => ({ $ref: `#/components/parameters/${name}` });
const res = (name) => ({ $ref: `#/components/responses/${name}` });

/** Bearer token + X-Branch-Id, both set once with the Authorize button. */
const branchScoped = [{ bearerAuth: [], branchHeader: [] }];
const bearerOnly = [{ bearerAuth: [] }];

const json = (schema, example) => ({
  content: { 'application/json': { schema, ...(example !== undefined && { example }) } },
});
const body = (schema, example) => ({ required: true, ...json(schema, example) });
const ok = (description, schema, example) => ({ description, ...json(schema, example) });

const q = (name, schema, description) => ({ name, in: 'query', required: false, schema, description });
const pageParams = (max, def) => [
  q('page', { type: 'integer', minimum: 1, default: 1 }, 'Page number, from 1'),
  q('limit', { type: 'integer', minimum: 1, maximum: max, default: def }, `Rows per page (max ${max})`),
];
const masterListParams = [
  ...pageParams(100, 50),
  q('q', { type: 'string', maxLength: 100 }, 'Search text'),
  q('includeInactive', { type: 'string', enum: ['true', 'false'] }, 'Include inactive records'),
];
const reportBase = [
  q(
    'allBranches',
    { type: 'string', enum: ['true', 'false'] },
    'Needs `report.allBranches` (Admin): every branch plus a combined total',
  ),
  q(
    'format',
    { type: 'string', enum: ['json', 'csv', 'xlsx'], default: 'json' },
    '`csv` or `xlsx` downloads the same report as a file',
  ),
];
const dateRange = [
  q('from', { type: 'string', format: 'date' }, 'Start date, YYYY-MM-DD'),
  q('to', { type: 'string', format: 'date' }, 'End date, YYYY-MM-DD'),
];
const asOf = q('asOf', { type: 'string', format: 'date' }, 'Balance date, YYYY-MM-DD (default: today)');

/** Errors any branch-scoped route can return. */
const scopedErrors = { 400: res('BadRequest'), 401: res('Unauthenticated'), 403: res('Forbidden') };

function op({
  tag,
  summary,
  description,
  permission,
  security = branchScoped,
  parameters,
  requestBody,
  responses,
}) {
  const text = [permission && `**Permission:** \`${permission}\``, description].filter(Boolean).join('\n\n');
  return {
    tags: [tag],
    summary,
    ...(text && { description: text }),
    security: security ?? [],
    ...(parameters && { parameters }),
    ...(requestBody && { requestBody }),
    responses: { ...responses, ...(security === branchScoped ? scopedErrors : {}) },
  };
}

/** A report response: JSON by default, or a CSV / Excel file with ?format=. */
const report = (description, schema, example) => ({
  description,
  content: {
    'application/json': { schema, ...(example && { example }) },
    'text/csv': { schema: { type: 'string', format: 'binary' } },
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
      schema: { type: 'string', format: 'binary' },
    },
  },
});

/** List / create / update for a company-wide master. */
function master({
  path,
  name,
  singular,
  item,
  createSchema,
  updateSchema,
  createExample,
  updateExample,
  extraQuery = [],
}) {
  const page = {
    type: 'object',
    properties: {
      data: { type: 'array', items: ref(item) },
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
    },
  };
  return {
    [`/${path}`]: {
      get: op({
        tag: 'Masters',
        summary: `List ${name}`,
        permission: 'master.view',
        description: 'Masters are company-wide: every branch sees the same list.',
        parameters: [...masterListParams, ...extraQuery],
        responses: { 200: ok('A page of records', page) },
      }),
      post: op({
        tag: 'Masters',
        summary: `Create ${singular}`,
        permission: 'master.manage',
        requestBody: body(ref(createSchema), createExample),
        responses: { 201: ok('Created', ref(item)), 409: res('Conflict') },
      }),
    },
    [`/${path}/{id}`]: {
      patch: op({
        tag: 'Masters',
        summary: `Update ${singular}`,
        permission: 'master.manage',
        description:
          'Send only the fields to change. Set `isActive: false` to retire a record instead of deleting it.',
        parameters: [param('Id')],
        requestBody: body(ref(updateSchema), updateExample),
        responses: { 200: ok('Updated', ref(item)), 404: res('NotFound'), 409: res('Conflict') },
      }),
    },
  };
}

// ---------------------------------------------------------------- examples (real responses from the seed)

const DXB = '6b2181f7f892d0b554bf7508';
const AL_NOOR = '6b2181f7f892d0b554bf7540';

const ledgerExample = [
  {
    account: { id: '6b2181f7f892d0b554bf7527', code: '1100', name: 'Customers' },
    party: { id: AL_NOOR, name: 'Al Noor Trading' },
    debit: '1566.83',
    credit: '0.00',
    isReversal: false,
  },
  {
    account: { id: '6b2181f7f892d0b554bf752c', code: '4000', name: 'Sales' },
    party: null,
    debit: '0.00',
    credit: '1492.22',
    isReversal: false,
  },
  {
    account: { id: '6b2181f7f892d0b554bf752a', code: '2100', name: 'VAT Output' },
    party: null,
    debit: '0.00',
    credit: '74.61',
    isReversal: false,
  },
];

const linesExample = [
  {
    itemId: '6b2181f7f892d0b554bf753b',
    description: 'Item A',
    qty: '10',
    rate: '125.50',
    discountPct: '5',
    vatPct: '5',
    amount: '1255.00',
    discount: '62.75',
    net: '1192.25',
    vat: '59.61',
    total: '1251.86',
  },
  {
    itemId: '6b2181f7f892d0b554bf753c',
    description: 'Item B',
    qty: '3',
    rate: '99.99',
    discountPct: '0',
    vatPct: '5',
    amount: '299.97',
    discount: '0.00',
    net: '299.97',
    vat: '15.00',
    total: '314.97',
  },
];

const totalsExample = {
  amount: '1554.97',
  discount: '62.75',
  net: '1492.22',
  vat: '74.61',
  roundOff: '0.00',
  total: '1566.83',
};

const workedExample = {
  type: 'SI',
  date: '2026-03-10',
  partyId: AL_NOOR,
  narration: 'Worked example',
  lines: [
    { itemId: '6b2181f7f892d0b554bf753b', qty: '10', rate: '125.50', discountPct: '5' },
    { itemId: '6b2181f7f892d0b554bf753c', qty: '3', rate: '99.99' },
  ],
  post: true,
};

const voucherExample = {
  id: '6b218206f892d0b554bf771f',
  type: 'SI',
  number: 'DXB-SI-2026-00004',
  status: 'posted',
  version: 1,
  date: '2026-03-10',
  branch: { id: DXB, code: 'DXB' },
  party: { id: AL_NOOR, name: 'Al Noor Trading' },
  narration: 'Worked example',
  reference: '',
  lines: linesExample,
  journalLines: [],
  cashBankAccount: null,
  amount: '0.00',
  discountAllowed: '0.00',
  totals: totalsExample,
  paid: '0.00',
  allocations: [],
  ledger: ledgerExample,
};

// ---------------------------------------------------------------- schemas

const money = ref('Money');
const id = ref('ObjectId');
const percent = ref('Percent');
const date = { type: 'string', format: 'date', example: '2026-03-10' };
const nullableId = { type: 'string', pattern: '^[a-f0-9]{24}$', nullable: true };
const idName = { type: 'object', properties: { id, name: { type: 'string' } } };
const idCode = { type: 'object', properties: { id, code: { type: 'string' } } };
const accountRef = {
  type: 'object',
  properties: { id, code: { type: 'string' }, name: { type: 'string' } },
};
const side = { type: 'string', enum: ['Dr', 'Cr', ''] };
const drCr = { type: 'object', properties: { debit: money, credit: money } };
const status = { type: 'string', enum: ['draft', 'posted', 'cancelled'] };
const voucherType = {
  type: 'string',
  enum: VOUCHER_TYPE_CODES,
  description:
    'SI Sales Invoice · PI Purchase Invoice · RV Receipt · PV Payment · JV Journal · CN Credit Note · DN Debit Note',
};

const voucherFields = {
  type: voucherType,
  date,
  partyId: { ...nullableId, description: 'Customer for SI/RV/CN, supplier for PI/PV/DN. Not used on JV.' },
  narration: { type: 'string', maxLength: 500 },
  reference: { type: 'string', maxLength: 100 },
  exchangeRate: {
    type: 'string',
    pattern: '^\\d{1,9}(\\.\\d{1,6})?$',
    example: '3.6725',
    description:
      'Required for a foreign party: local currency per one foreign unit. Currency is derived from the party.',
  },
  lines: { type: 'array', maxItems: 200, items: ref('ItemLineInput'), description: 'SI, PI, CN, DN' },
  journalLines: { type: 'array', maxItems: 200, items: ref('JournalLineInput'), description: 'JV' },
  cashBankAccountId: { ...id, description: 'RV, PV: the Cash or Bank account' },
  amount: { ...money, description: 'RV, PV' },
  discountAllowed: { ...money, description: 'RV only' },
  allocations: {
    type: 'array',
    maxItems: 1,
    items: ref('AllocationInput'),
    description: 'RV, PV: link to one invoice',
  },
};

const schemas = {
  ObjectId: { type: 'string', pattern: '^[a-f0-9]{24}$', example: AL_NOOR },
  Money: {
    type: 'string',
    pattern: '^\\d{1,13}(\\.\\d{1,2})?$',
    example: '125.50',
    description: 'Always a decimal string, never a JSON number.',
  },
  Percent: {
    type: 'string',
    pattern: '^\\d{1,3}(\\.\\d{1,2})?$',
    example: '5',
    description: '0–100, up to 2 decimals',
  },
  Quantity: {
    type: 'string',
    pattern: '^\\d{1,9}(\\.\\d{1,3})?$',
    example: '10',
    description: 'Greater than 0, up to 3 decimals',
  },

  Error: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message', 'fields'],
        properties: {
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          message: { type: 'string', example: 'Some fields are invalid' },
          fields: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description:
              'Field path → message, e.g. `lines.0.qty`. `{}` when the error is not about one field.',
          },
        },
      },
    },
  },

  // ---- auth
  LoginRequest: {
    type: 'object',
    required: ['email', 'password'],
    additionalProperties: false,
    properties: {
      email: { type: 'string', format: 'email', example: 'admin@demo.test' },
      password: { type: 'string', format: 'password', example: 'Admin@123' },
    },
  },
  UserSummary: {
    type: 'object',
    properties: { id, name: { type: 'string' }, email: { type: 'string' } },
  },
  LoginResponse: {
    type: 'object',
    properties: {
      accessToken: { type: 'string', description: 'JWT. Send it as `Authorization: Bearer <token>`.' },
      user: ref('UserSummary'),
      branches: {
        type: 'array',
        items: {
          type: 'object',
          properties: { id, code: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' } },
        },
      },
    },
  },
  Me: {
    type: 'object',
    properties: {
      user: ref('UserSummary'),
      branches: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id,
            code: { type: 'string' },
            name: { type: 'string' },
            role: { type: 'string' },
            permissions: { type: 'array', items: { type: 'string', enum: PERMISSIONS } },
          },
        },
      },
    },
  },

  // ---- masters
  Branch: {
    type: 'object',
    properties: { id, code: { type: 'string', example: 'DXB' }, name: { type: 'string', example: 'Dubai' } },
  },
  Account: {
    type: 'object',
    properties: {
      id,
      code: { type: 'string', example: '1000' },
      name: { type: 'string', example: 'Cash' },
      group: { type: 'string', enum: ACCOUNT_GROUPS },
      systemKey: { type: 'string', nullable: true, example: 'CASH' },
      isSystem: { type: 'boolean', description: 'System accounts are used by posting rules' },
      isActive: { type: 'boolean' },
    },
  },
  AccountCreate: {
    type: 'object',
    required: ['code', 'name', 'group'],
    additionalProperties: false,
    properties: {
      code: { type: 'string', pattern: '^[A-Za-z0-9-]{1,20}$', example: '5300' },
      name: { type: 'string', maxLength: 120, example: 'Office Supplies' },
      group: { type: 'string', enum: ACCOUNT_GROUPS, example: 'Expense' },
    },
  },
  AccountUpdate: {
    type: 'object',
    additionalProperties: false,
    properties: {
      code: { type: 'string', pattern: '^[A-Za-z0-9-]{1,20}$' },
      name: { type: 'string', maxLength: 120 },
      group: { type: 'string', enum: ACCOUNT_GROUPS },
      isActive: { type: 'boolean' },
    },
  },
  Party: {
    type: 'object',
    properties: {
      id,
      type: { type: 'string', enum: ['customer', 'supplier'] },
      name: { type: 'string', example: 'Al Noor Trading' },
      email: { type: 'string' },
      phone: { type: 'string' },
      trn: { type: 'string', description: 'Tax registration number' },
      creditLimit: money,
      currency: { type: 'string', example: 'AED' },
      isActive: { type: 'boolean' },
    },
  },
  PartyCreate: {
    type: 'object',
    required: ['type', 'name'],
    additionalProperties: false,
    properties: {
      type: { type: 'string', enum: ['customer', 'supplier'] },
      name: { type: 'string', maxLength: 120 },
      email: { type: 'string', description: 'A valid email or an empty string' },
      phone: { type: 'string', maxLength: 30 },
      trn: { type: 'string', maxLength: 30 },
      creditLimit: { ...money, description: '"0" means no limit' },
      currency: { type: 'string', pattern: '^[A-Za-z]{3}$', example: 'USD' },
    },
  },
  PartyUpdate: {
    type: 'object',
    additionalProperties: false,
    description: 'The party type cannot change after creation.',
    properties: {
      name: { type: 'string', maxLength: 120 },
      email: { type: 'string' },
      phone: { type: 'string', maxLength: 30 },
      trn: { type: 'string', maxLength: 30 },
      creditLimit: money,
      currency: { type: 'string', pattern: '^[A-Za-z]{3}$', example: 'USD' },
      isActive: { type: 'boolean' },
    },
  },
  Item: {
    type: 'object',
    properties: {
      id,
      name: { type: 'string', example: 'Item A' },
      sku: { type: 'string', example: 'A-001' },
      price: money,
      tax: {
        type: 'object',
        properties: { id, name: { type: 'string' }, ratePct: { type: 'string', example: '5' } },
      },
      isActive: { type: 'boolean' },
    },
  },
  ItemCreate: {
    type: 'object',
    required: ['name', 'price', 'taxId'],
    additionalProperties: false,
    properties: {
      name: { type: 'string', maxLength: 120 },
      sku: { type: 'string', maxLength: 40 },
      price: money,
      taxId: id,
    },
  },
  ItemUpdate: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', maxLength: 120 },
      sku: { type: 'string', maxLength: 40 },
      price: money,
      taxId: id,
      isActive: { type: 'boolean' },
    },
  },
  Tax: {
    type: 'object',
    properties: {
      id,
      name: { type: 'string', example: 'VAT 5%' },
      ratePct: { type: 'string', example: '5' },
      isActive: { type: 'boolean' },
    },
  },
  TaxCreate: {
    type: 'object',
    required: ['name', 'ratePct'],
    additionalProperties: false,
    properties: { name: { type: 'string', maxLength: 120 }, ratePct: percent },
  },
  TaxUpdate: {
    type: 'object',
    additionalProperties: false,
    properties: { name: { type: 'string', maxLength: 120 }, ratePct: percent, isActive: { type: 'boolean' } },
  },
  FinancialYear: {
    type: 'object',
    properties: {
      id,
      label: { type: 'string', example: '2026' },
      startDate: { ...date, example: '2026-01-01' },
      endDate: { ...date, example: '2026-12-31' },
      lockDate: { ...date, nullable: true, description: 'No posting or editing on or before this date' },
      isActive: { type: 'boolean' },
    },
  },
  Settings: {
    type: 'object',
    additionalProperties: false,
    properties: {
      totalRounding: {
        type: 'string',
        enum: ['none', '0.05', '1.00'],
        description: 'Rounding of voucher totals; the difference posts to Round Off',
      },
      creditLimitMode: {
        type: 'string',
        enum: ['block', 'warn'],
        description: 'What happens when a sale takes a customer over their credit limit',
      },
    },
  },

  // ---- admin
  BranchRole: {
    type: 'object',
    required: ['branchId', 'roleId'],
    additionalProperties: false,
    properties: { branchId: id, roleId: id },
  },
  User: {
    type: 'object',
    properties: {
      id,
      name: { type: 'string' },
      email: { type: 'string' },
      isActive: { type: 'boolean' },
      branchRoles: {
        type: 'array',
        items: { type: 'object', properties: { branch: idCode, role: idName } },
      },
    },
  },
  UserCreate: {
    type: 'object',
    required: ['name', 'email', 'password'],
    additionalProperties: false,
    properties: {
      name: { type: 'string', maxLength: 120 },
      email: { type: 'string', format: 'email' },
      password: { type: 'string', format: 'password', minLength: 8 },
      branchRoles: {
        type: 'array',
        items: ref('BranchRole'),
        description: 'One role per branch; a user can have a different role in each branch',
      },
    },
  },
  UserUpdate: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', maxLength: 120 },
      password: { type: 'string', format: 'password', minLength: 8 },
      isActive: { type: 'boolean' },
      branchRoles: { type: 'array', items: ref('BranchRole'), description: 'Replaces the whole list' },
    },
  },
  Role: {
    type: 'object',
    properties: {
      id,
      name: { type: 'string', example: 'Accountant' },
      permissions: { type: 'array', items: { type: 'string', enum: PERMISSIONS } },
      isSystem: { type: 'boolean' },
    },
  },
  RolePermissions: {
    type: 'object',
    required: ['permissions'],
    additionalProperties: false,
    properties: { permissions: { type: 'array', items: { type: 'string', enum: PERMISSIONS } } },
  },

  // ---- vouchers (input)
  ItemLineInput: {
    type: 'object',
    required: ['itemId', 'qty', 'rate'],
    additionalProperties: false,
    description: 'The VAT rate is not accepted from the client; it comes from the item’s tax.',
    properties: {
      itemId: id,
      description: { type: 'string', maxLength: 200 },
      qty: ref('Quantity'),
      rate: money,
      discountPct: { ...percent, description: 'Default "0"' },
    },
  },
  JournalLineInput: {
    type: 'object',
    required: ['accountId'],
    additionalProperties: false,
    description: 'Enter either a debit or a credit on each line, not both.',
    properties: {
      accountId: id,
      partyId: nullableId,
      debit: money,
      credit: money,
      memo: { type: 'string', maxLength: 200 },
    },
  },
  AllocationInput: {
    type: 'object',
    required: ['invoiceId', 'amount'],
    additionalProperties: false,
    properties: { invoiceId: id, amount: money },
  },
  VoucherInput: {
    type: 'object',
    required: ['type', 'date'],
    additionalProperties: false,
    description: [
      'Which fields to send depends on the type:',
      '- **SI, PI, CN, DN**: `partyId`, `lines`',
      '- **RV, PV**: `partyId`, `cashBankAccountId`, `amount`; RV may add `discountAllowed`; either may link one invoice in `allocations`',
      '- **JV**: `journalLines` (at least two; total debit = total credit)',
      '',
      'Fields from another type are rejected. A draft may be incomplete; `post: true` needs every required field.',
      'Never sent by the client: `number`, `status`, `version`, totals, company or branch.',
    ].join('\n'),
    properties: {
      ...voucherFields,
      post: {
        type: 'boolean',
        default: false,
        description:
          '`false` saves a draft with no number. `true` posts now: takes the number and writes the ledger (needs `voucher.post`).',
      },
    },
  },
  VoucherUpdate: {
    type: 'object',
    additionalProperties: false,
    description:
      'The same fields as VoucherInput, without `post`. Send the voucher as it should be after the edit.',
    properties: voucherFields,
  },
  CancelRequest: {
    type: 'object',
    required: ['reason'],
    additionalProperties: false,
    properties: {
      reason: { type: 'string', minLength: 5, maxLength: 500, example: 'Customer returned the order' },
    },
  },

  // ---- vouchers (output)
  Totals: {
    type: 'object',
    properties: { amount: money, discount: money, net: money, vat: money, roundOff: money, total: money },
  },
  ItemLine: {
    type: 'object',
    properties: {
      itemId: id,
      description: { type: 'string' },
      qty: { type: 'string' },
      rate: money,
      discountPct: { type: 'string' },
      vatPct: { type: 'string' },
      amount: money,
      discount: money,
      net: money,
      vat: money,
      total: money,
    },
  },
  LedgerRow: {
    type: 'object',
    properties: {
      account: accountRef,
      party: { ...idName, nullable: true },
      debit: money,
      credit: money,
      isReversal: { type: 'boolean', description: 'true for the rows added when the voucher was cancelled' },
    },
  },
  Preview: {
    type: 'object',
    properties: {
      lines: { type: 'array', items: ref('ItemLine') },
      journalLines: { type: 'array', items: { type: 'object' } },
      totals: ref('Totals'),
      ledger: { type: 'array', items: ref('LedgerRow') },
      warnings: { type: 'array', items: { type: 'string' }, description: 'e.g. a credit limit warning' },
    },
  },
  Voucher: {
    type: 'object',
    properties: {
      id,
      type: voucherType,
      number: {
        type: 'string',
        nullable: true,
        example: 'DXB-SI-2026-00004',
        description: 'null while a draft',
      },
      status,
      version: { type: 'integer', description: 'Goes up by 1 on every edit; send it back in If-Match' },
      date,
      branch: idCode,
      party: { ...idName, nullable: true },
      narration: { type: 'string' },
      reference: { type: 'string' },
      lines: { type: 'array', items: ref('ItemLine') },
      journalLines: { type: 'array', items: { type: 'object' } },
      cashBankAccount: { ...accountRef, nullable: true },
      amount: money,
      discountAllowed: money,
      totals: ref('Totals'),
      paid: { ...money, description: 'Amount received or paid against this invoice so far' },
      allocations: { type: 'array', items: { type: 'object' } },
      ledger: { type: 'array', items: ref('LedgerRow') },
    },
  },
  VoucherListItem: {
    type: 'object',
    properties: {
      id,
      number: { type: 'string', nullable: true },
      date,
      type: voucherType,
      party: { ...idName, nullable: true },
      amount: money,
      status,
      createdBy: idName,
    },
  },
  VoucherList: {
    type: 'object',
    properties: {
      data: { type: 'array', items: ref('VoucherListItem') },
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
      summary: {
        type: 'object',
        description: 'Calculated on the server over every matching voucher, not just this page',
        properties: { count: { type: 'integer' }, total: money },
      },
    },
  },
  AuditEntry: {
    type: 'object',
    properties: {
      id,
      action: { type: 'string', example: 'voucher.post' },
      at: { type: 'string', format: 'date-time' },
      user: idName,
      reason: { type: 'string', nullable: true },
      diff: {
        type: 'array',
        items: { type: 'object', properties: { path: { type: 'string' }, old: {}, new: {} } },
      },
      before: { type: 'object', nullable: true },
      after: { type: 'object', nullable: true },
    },
  },

  // ---- reports
  TrialBalance: {
    type: 'object',
    properties: {
      asOf: date,
      rows: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            account: { type: 'object', properties: { ...accountRef.properties, group: { type: 'string' } } },
            debit: money,
            credit: money,
          },
        },
      },
      totals: drCr,
      balanced: { type: 'boolean', description: 'true when total debit = total credit' },
      allBranches: { type: 'boolean' },
    },
  },
  Statement: {
    type: 'object',
    properties: {
      subject: { type: 'object', description: 'The account or party the statement is for' },
      from: date,
      to: date,
      opening: money,
      openingSide: side,
      rows: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            date,
            voucherId: id,
            voucherNo: { type: 'string' },
            voucherType: { type: 'string' },
            narration: { type: 'string' },
            account: accountRef,
            party: { ...idName, nullable: true },
            debit: money,
            credit: money,
            balance: money,
            balanceSide: side,
            isReversal: { type: 'boolean' },
          },
        },
      },
      totals: drCr,
      closing: money,
      closingSide: side,
      page: { type: 'integer' },
      limit: { type: 'integer' },
      total: { type: 'integer' },
      allBranches: { type: 'boolean' },
    },
  },
  Report: { type: 'object', description: 'Report body; see the example' },
};

// ---------------------------------------------------------------- reusable error responses (real messages)

const errorResponse = (description, examples) => ({
  description,
  content: {
    'application/json': {
      schema: ref('Error'),
      examples: Object.fromEntries(
        examples.map(([code, message, fields = {}]) => [
          code,
          { value: { error: { code, message, fields } } },
        ]),
      ),
    },
  },
});

const responses = {
  BadRequest: errorResponse('Invalid input', [
    [
      'VALIDATION_ERROR',
      'Some fields are invalid',
      {
        date: 'Not a real date',
        'lines.0.qty': 'Must be greater than 0',
        'lines.0.rate': 'Send the amount as a string, e.g. "125.50"',
      },
    ],
    ['BRANCH_REQUIRED', 'Select a branch (X-Branch-Id header)'],
  ]),
  Unauthenticated: errorResponse('No valid access token', [
    ['UNAUTHENTICATED', 'Please log in'],
    ['TOKEN_EXPIRED', 'Session expired'],
  ]),
  Forbidden: errorResponse('No role in this branch, or the role lacks the permission', [
    ['FORBIDDEN', 'Missing permission voucher.post'],
    ['BRANCH_FORBIDDEN', 'You have no access to this branch'],
  ]),
  NotFound: errorResponse('Not found, or it belongs to another branch', [['NOT_FOUND', 'Voucher not found']]),
  Conflict: errorResponse('The record is not in a state that allows this', [
    ['INVALID_STATE', 'Only a draft can be deleted; cancel a posted voucher instead'],
    ['VERSION_CONFLICT', 'Someone else changed this voucher. Reload it and try again'],
    ['HAS_LINKED_RECEIPT', 'Linked to DXB-RV-2026-00001. Remove the link (edit or cancel it) first'],
  ]),
  BusinessRule: errorResponse('An accounting rule was broken', [
    ['UNBALANCED', 'Debit 1566.83 ≠ Credit 1566.82', { totals: 'Debit 1566.83 ≠ Credit 1566.82' }],
    ['PERIOD_LOCKED', 'The period up to 2026-01-31 is locked'],
    ['DATE_OUTSIDE_FY', 'The date must be inside the financial year 2026'],
    [
      'CREDIT_LIMIT_EXCEEDED',
      'This invoice takes Al Noor Trading to 51,566.83, over the credit limit of 50,000.00',
    ],
    ['OVER_ALLOCATED', 'DXB-SI-2026-00004 has only 566.83 left to pay'],
    [
      'VALIDATION_ERROR',
      'Some fields are invalid',
      { partyId: 'Choose a customer', lines: 'Add at least one line' },
    ],
  ]),
  VersionRequired: errorResponse('If-Match header missing on a posted voucher', [
    ['VERSION_REQUIRED', 'Send the version you are editing in the If-Match header'],
  ]),
};

// ---------------------------------------------------------------- the document

const ifMatch = {
  name: 'If-Match',
  in: 'header',
  required: false,
  schema: { type: 'string', example: '1' },
  description:
    'The voucher `version` you loaded. Required on a posted voucher: missing → 428, out of date → 409.',
};

const description = `
REST API for the Mini Accounting & Voucher System. A company with several branches records sales, purchases,
receipts, payments and journals; every posted voucher writes balanced double-entry ledger rows.

### Try it in 4 steps
1. Open **Auth → POST /auth/login**, click **Try it out → Execute** (the demo admin is filled in), then copy
   \`accessToken\` and the DXB branch \`id\` from the response.
2. Click **Authorize**: paste the token into **bearerAuth** and the branch id into **branchHeader**.
3. **Ids differ in every database**, so the ids in the example bodies are only samples. Get real ones from
   **GET /items** (Item A, Item B), **GET /parties** (Al Noor Trading) and **GET /accounts** (Cash, Bank).
4. **Vouchers → POST /vouchers/preview**: paste those ids into the example body. Item A × 10 at 125.50 with 5%
   discount plus Item B × 3 at 99.99 gives the worked example from the brief: net 1,492.22, VAT 74.61,
   total 1,566.83.

### Demo logins
| Email | Password | Role |
|---|---|---|
| admin@demo.test | Admin@123 | Admin in DXB, AUH, SHJ |
| accountant@demo.test | Account@123 | Accountant in DXB, Viewer in AUH |
| clerk@demo.test | Clerk@123 | Clerk in DXB |
| viewer@demo.test | Viewer@123 | Viewer in DXB |

### Rules
- **Money** is sent and returned as decimal strings (\`"125.50"\`), never JSON numbers.
- **Branches:** branch-scoped routes need \`X-Branch-Id\`, and the user must have a role in that branch. A record
  from another branch returns 404. Masters (accounts, parties, items, taxes) are shared by every branch.
- **Numbers** such as \`DXB-SI-2026-00001\` are given by the server only when a voucher is posted; drafts have
  \`number: null\`. One counter per company, branch, type and financial year.
- **Errors** always look like \`{ "error": { "code", "message", "fields" } }\`.
- **Login rate limit:** 10 attempts per 15 minutes per IP.
`.trim();

export const openApiDoc = {
  openapi: '3.0.3',
  info: { title: 'Mini Accounting & Voucher System API', version: '1.0.0', description },
  servers: [{ url: '/api/v1', description: 'This server' }],
  tags: [
    { name: 'System', description: 'Health check' },
    {
      name: 'Auth',
      description: 'Login, token refresh and logout. The refresh token is an httpOnly cookie.',
    },
    {
      name: 'Masters',
      description: 'Company-wide masters: branches, accounts, parties, items, taxes, financial years',
    },
    {
      name: 'Vouchers',
      description: 'Voucher console, preview, create, edit, post, cancel, delete and history',
    },
    {
      name: 'Reports',
      description: 'Totals are calculated on the server. Add `format=csv` or `format=xlsx` to download.',
    },
    { name: 'Admin', description: 'Users, roles and permissions, lock date and settings' },
    { name: 'Audit', description: 'The audit report. Audit rows are read only: no API changes them.' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'The `accessToken` from POST /auth/login',
      },
      branchHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Branch-Id',
        description: 'A branch `id` from the login response',
      },
    },
    parameters: {
      Id: { name: 'id', in: 'path', required: true, schema: ref('ObjectId') },
    },
    schemas,
    responses,
  },
  paths: {
    // ---------------------------------------------------------- system
    '/health': {
      get: op({
        tag: 'System',
        summary: 'Health check',
        security: null,
        responses: {
          200: ok(
            'API and database status',
            { type: 'object', properties: { ok: { type: 'boolean' }, db: { type: 'string' } } },
            { ok: true, db: 'connected' },
          ),
        },
      }),
    },

    // ---------------------------------------------------------- auth
    '/auth/login': {
      post: op({
        tag: 'Auth',
        summary: 'Log in',
        description:
          'Returns an access token and the user’s branches, and sets the `refreshToken` httpOnly cookie (path `/api/v1/auth`).',
        security: null,
        requestBody: body(ref('LoginRequest'), { email: 'admin@demo.test', password: 'Admin@123' }),
        responses: {
          200: ok('Logged in', ref('LoginResponse'), {
            accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…',
            user: { id: '6b2181f7f892d0b554bf7520', name: 'Admin', email: 'admin@demo.test' },
            branches: [
              { id: DXB, code: 'DXB', name: 'Dubai', role: 'Admin' },
              { id: '6b2181f7f892d0b554bf7509', code: 'AUH', name: 'Abu Dhabi', role: 'Admin' },
              { id: '6b2181f7f892d0b554bf750a', code: 'SHJ', name: 'Sharjah', role: 'Admin' },
            ],
          }),
          400: res('BadRequest'),
          401: errorResponse('Wrong email or password', [
            ['INVALID_CREDENTIALS', 'Email or password is incorrect'],
          ]),
          429: errorResponse('Too many attempts', [
            ['RATE_LIMITED', 'Too many login attempts. Try again in 15 minutes.'],
          ]),
        },
      }),
    },
    '/auth/refresh': {
      post: op({
        tag: 'Auth',
        summary: 'Get a new access token',
        description:
          'Uses the refresh cookie and rotates it. Reusing an old refresh token is treated as theft and ends the session.',
        security: null,
        responses: {
          200: ok('New access token', { type: 'object', properties: { accessToken: { type: 'string' } } }),
          401: errorResponse('Missing, expired or reused refresh token', [
            ['REFRESH_INVALID', 'Session expired, please log in again'],
          ]),
        },
      }),
    },
    '/auth/logout': {
      post: op({
        tag: 'Auth',
        summary: 'Log out',
        description: 'Revokes the refresh token and clears the cookie.',
        security: null,
        responses: { 204: { description: 'Logged out' } },
      }),
    },
    '/me': {
      get: op({
        tag: 'Auth',
        summary: 'Current user, branches and permissions',
        description:
          'The client builds its menu and buttons from these permissions; the server checks them again on every route.',
        security: bearerOnly,
        responses: { 200: ok('The logged-in user', ref('Me')), 401: res('Unauthenticated') },
      }),
    },

    // ---------------------------------------------------------- masters
    '/branches': {
      get: op({
        tag: 'Masters',
        summary: 'List branches',
        permission: 'master.view',
        responses: { 200: ok('Every branch of the company', { type: 'array', items: ref('Branch') }) },
      }),
    },
    ...master({
      path: 'accounts',
      name: 'accounts',
      singular: 'an account',
      item: 'Account',
      createSchema: 'AccountCreate',
      updateSchema: 'AccountUpdate',
      createExample: { code: '5300', name: 'Office Supplies', group: 'Expense' },
      updateExample: { name: 'Office Supplies & Stationery' },
      extraQuery: [q('group', { type: 'string', enum: ACCOUNT_GROUPS }, 'Filter by group')],
    }),
    ...master({
      path: 'parties',
      name: 'parties',
      singular: 'a party',
      item: 'Party',
      createSchema: 'PartyCreate',
      updateSchema: 'PartyUpdate',
      createExample: {
        type: 'customer',
        name: 'Desert Rose LLC',
        email: 'accounts@desertrose.test',
        creditLimit: '25000.00',
      },
      updateExample: { creditLimit: '30000.00', phone: '+971 4 123 4567' },
      extraQuery: [q('type', { type: 'string', enum: ['customer', 'supplier'] }, 'Customers or suppliers')],
    }),
    '/parties/{id}/open-invoices': {
      get: op({
        tag: 'Masters',
        summary: 'Open invoices of a party (L3)',
        permission: 'voucher.view',
        description:
          'Posted invoices of this party in the current branch (SI for a customer, PI for a supplier) with something left to pay, oldest first. For the receipt / payment allocation table. With `excludeVoucherId` (the receipt being edited) that receipt’s own allocations count as unpaid.',
        parameters: [param('Id'), q('excludeVoucherId', id, 'The receipt or payment being edited')],
        responses: {
          200: ok(
            'Open invoices',
            { type: 'object' },
            {
              data: [
                {
                  id: '6b218206f892d0b554bf771f',
                  number: 'DXB-SI-2026-00001',
                  date: '2026-03-15',
                  currency: 'AED',
                  total: '1566.83',
                  paid: '1000.00',
                  outstanding: '566.83',
                },
              ],
            },
          ),
          404: res('NotFound'),
        },
      }),
    },
    ...master({
      path: 'items',
      name: 'items',
      singular: 'an item',
      item: 'Item',
      createSchema: 'ItemCreate',
      updateSchema: 'ItemUpdate',
      createExample: { name: 'Item D', sku: 'D-001', price: '75.00', taxId: '6b2181f7f892d0b554bf7538' },
      updateExample: { price: '80.00' },
    }),
    ...master({
      path: 'taxes',
      name: 'taxes',
      singular: 'a tax',
      item: 'Tax',
      createSchema: 'TaxCreate',
      updateSchema: 'TaxUpdate',
      createExample: { name: 'VAT 10%', ratePct: '10' },
      updateExample: { isActive: false },
    }),
    '/financial-years': {
      get: op({
        tag: 'Masters',
        summary: 'List financial years',
        permission: 'master.view',
        responses: {
          200: ok('Financial years and their lock dates', { type: 'array', items: ref('FinancialYear') }),
        },
      }),
    },
    '/financial-years/{id}': {
      patch: op({
        tag: 'Admin',
        summary: 'Set the period lock date',
        permission: 'admin.period',
        description:
          'No voucher dated on or before the lock date can be posted, edited or cancelled. Send `null` to remove the lock.',
        parameters: [param('Id')],
        requestBody: body(
          {
            type: 'object',
            required: ['lockDate'],
            additionalProperties: false,
            properties: { lockDate: { type: 'string', format: 'date', nullable: true } },
          },
          { lockDate: '2026-01-31' },
        ),
        responses: { 200: ok('Updated', ref('FinancialYear')), 404: res('NotFound') },
      }),
    },
    '/settings': {
      get: op({
        tag: 'Admin',
        summary: 'Company settings',
        permission: 'admin.settings',
        responses: {
          200: ok('Settings', ref('Settings'), { totalRounding: 'none', creditLimitMode: 'block' }),
        },
      }),
      patch: op({
        tag: 'Admin',
        summary: 'Update company settings',
        permission: 'admin.settings',
        requestBody: body(ref('Settings'), { creditLimitMode: 'warn' }),
        responses: { 200: ok('Updated', ref('Settings')) },
      }),
    },

    // ---------------------------------------------------------- admin
    '/users': {
      get: op({
        tag: 'Admin',
        summary: 'List users',
        permission: 'admin.users',
        responses: {
          200: ok('Users with their role in each branch', {
            type: 'object',
            properties: { data: { type: 'array', items: ref('User') } },
          }),
        },
      }),
      post: op({
        tag: 'Admin',
        summary: 'Create a user',
        permission: 'admin.users',
        requestBody: body(ref('UserCreate'), {
          name: 'Sara',
          email: 'sara@demo.test',
          password: 'Sara@1234',
          branchRoles: [{ branchId: DXB, roleId: '6b2181f7f892d0b554bf7517' }],
        }),
        responses: { 201: ok('Created', ref('User')), 409: res('Conflict') },
      }),
    },
    '/users/{id}': {
      patch: op({
        tag: 'Admin',
        summary: 'Update a user',
        permission: 'admin.users',
        description:
          'Change the name, password, active flag or branch roles. `branchRoles` replaces the whole list.',
        parameters: [param('Id')],
        requestBody: body(ref('UserUpdate'), { isActive: false }),
        responses: {
          200: ok('Updated', ref('User')),
          404: res('NotFound'),
          422: errorResponse('Would lock the admin out', [
            ['LOCKOUT', 'You cannot deactivate your own account'],
          ]),
        },
      }),
    },
    '/roles': {
      get: op({
        tag: 'Admin',
        summary: 'List roles',
        permission: 'admin.roles',
        responses: { 200: ok('Roles with their permissions', { type: 'array', items: ref('Role') }) },
      }),
    },
    '/permissions': {
      get: op({
        tag: 'Admin',
        summary: 'All permissions, grouped by module',
        permission: 'admin.roles',
        description: 'The rows and columns of the permission tick grid.',
        responses: {
          200: ok(
            'Permission groups',
            {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  module: { type: 'string' },
                  label: { type: 'string' },
                  permissions: { type: 'array', items: { type: 'string' } },
                },
              },
            },
            [
              {
                module: 'voucher',
                label: 'Vouchers',
                permissions: [
                  'voucher.view',
                  'voucher.create',
                  'voucher.post',
                  'voucher.edit',
                  'voucher.cancel',
                  'voucher.delete',
                ],
              },
            ],
          ),
        },
      }),
    },
    '/roles/{id}/permissions': {
      put: op({
        tag: 'Admin',
        summary: 'Save a role’s permissions (tick grid)',
        permission: 'admin.roles',
        description: 'Replaces the role’s permission list. It applies from each user’s next request.',
        parameters: [param('Id')],
        requestBody: body(ref('RolePermissions'), {
          permissions: ['master.view', 'voucher.view', 'report.view'],
        }),
        responses: {
          200: ok('Saved', ref('Role')),
          404: res('NotFound'),
          422: errorResponse('Would lock the admin out', [
            ['LOCKOUT', 'The Admin role must keep admin.roles'],
          ]),
        },
      }),
    },

    // ---------------------------------------------------------- vouchers
    '/vouchers': {
      get: op({
        tag: 'Vouchers',
        summary: 'Voucher console',
        permission: 'voucher.view',
        description:
          'Every voucher of the current branch, with filters, search and server-side pagination. `summary` covers every match, not just this page.',
        parameters: [
          q('type', voucherType, 'Voucher type'),
          q('status', status, 'Status'),
          q('partyId', ref('ObjectId'), 'Party'),
          q('createdBy', ref('ObjectId'), 'User who created it'),
          ...dateRange,
          q('q', { type: 'string', maxLength: 100 }, 'Search text'),
          q(
            'sort',
            {
              type: 'string',
              enum: ['date', '-date', 'number', '-number', 'amount', '-amount'],
              default: '-date',
            },
            'A leading `-` sorts in descending order',
          ),
          ...pageParams(100, 20),
        ],
        responses: {
          200: ok('A page of vouchers', ref('VoucherList'), {
            data: [
              {
                id: '6b218206f892d0b554bf771f',
                number: 'DXB-SI-2026-00004',
                date: '2026-03-10',
                type: 'SI',
                party: { id: AL_NOOR, name: 'Al Noor Trading' },
                amount: '1566.83',
                status: 'posted',
                createdBy: { id: '6b2181f7f892d0b554bf7520', name: 'Admin' },
              },
            ],
            page: 1,
            limit: 20,
            total: 12,
            summary: { count: 12, total: '124610.70' },
          }),
        },
      }),
      post: op({
        tag: 'Vouchers',
        summary: 'Create a voucher (draft, or post now)',
        permission: 'voucher.create, plus voucher.post when post is true',
        description: [
          '`post: false` saves a draft with `number: null`.',
          '`post: true` checks the lock date and permissions, builds the ledger rows and checks debit = credit. Then, in **one transaction**, it takes the next number and writes the voucher, its ledger rows and the audit row. If anything fails, nothing is saved and no number is used.',
        ].join('\n\n'),
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: ref('VoucherInput'),
              examples: {
                salesInvoice: { summary: 'Sales invoice: the worked example (posts)', value: workedExample },
                receipt: {
                  summary: 'Receipt of 1,000.00 linked to an invoice (posts)',
                  value: {
                    type: 'RV',
                    date: '2026-03-12',
                    partyId: AL_NOOR,
                    cashBankAccountId: '6b2181f7f892d0b554bf7525',
                    amount: '1000.00',
                    allocations: [{ invoiceId: '6b218206f892d0b554bf771f', amount: '1000.00' }],
                    post: true,
                  },
                },
                journal: {
                  summary: 'Journal: rent paid from the bank (posts)',
                  value: {
                    type: 'JV',
                    date: '2026-03-15',
                    narration: 'March rent',
                    journalLines: [
                      { accountId: '6b2181f7f892d0b554bf7533', debit: '4500.00' },
                      { accountId: '6b2181f7f892d0b554bf7526', credit: '4500.00' },
                    ],
                    post: true,
                  },
                },
                draft: {
                  summary: 'Draft sales invoice (no number yet)',
                  value: { ...workedExample, post: false },
                },
              },
            },
          },
        },
        responses: { 201: ok('Created', ref('Voucher'), voucherExample), 422: res('BusinessRule') },
      }),
    },
    '/vouchers/preview': {
      post: op({
        tag: 'Vouchers',
        summary: 'Preview totals and ledger rows',
        permission: 'voucher.create',
        description: 'Calculates the lines, totals and Dr/Cr rows without saving anything or using a number.',
        requestBody: body(ref('VoucherInput'), { ...workedExample, post: false }),
        responses: {
          200: ok('The calculated voucher', ref('Preview'), {
            lines: linesExample,
            journalLines: [],
            totals: totalsExample,
            ledger: ledgerExample,
            warnings: [],
          }),
          422: res('BusinessRule'),
        },
      }),
    },
    '/vouchers/next-number': {
      get: op({
        tag: 'Vouchers',
        summary: 'Peek at the next number',
        permission: 'voucher.create',
        description:
          'The number the next posted voucher of this type will probably get. It does **not** reserve or use a number.',
        parameters: [{ ...q('type', voucherType, 'Voucher type'), required: true }],
        responses: {
          200: ok(
            'Tentative number',
            { type: 'object', properties: { next: { type: 'string' }, tentative: { type: 'boolean' } } },
            { next: 'DXB-SI-2026-00004', tentative: true },
          ),
        },
      }),
    },
    '/vouchers/{id}': {
      get: op({
        tag: 'Vouchers',
        summary: 'One voucher with its ledger rows',
        permission: 'voucher.view',
        parameters: [param('Id')],
        responses: { 200: ok('The voucher', ref('Voucher'), voucherExample), 404: res('NotFound') },
      }),
      put: op({
        tag: 'Vouchers',
        summary: 'Edit a voucher',
        permission: 'voucher.edit (a clerk may edit their own drafts with voucher.create)',
        description: [
          '**Draft:** saved as sent; still no number.',
          '**Posted:** needs `If-Match` with the current version, and a date after the lock date. In one transaction the old ledger rows are replaced, the number stays the same and `version` goes up by 1. The audit row keeps the before and after.',
        ].join('\n\n'),
        parameters: [param('Id'), ifMatch],
        requestBody: body(ref('VoucherUpdate'), {
          type: 'SI',
          date: '2026-03-10',
          partyId: AL_NOOR,
          narration: 'Worked example (quantity corrected)',
          lines: [{ itemId: '6b2181f7f892d0b554bf753b', qty: '12', rate: '125.50', discountPct: '5' }],
        }),
        responses: {
          200: ok('Updated', ref('Voucher')),
          404: res('NotFound'),
          409: res('Conflict'),
          422: res('BusinessRule'),
          428: res('VersionRequired'),
        },
      }),
      delete: op({
        tag: 'Vouchers',
        summary: 'Delete a draft',
        permission: 'voucher.delete',
        description:
          'Only drafts can be deleted; cancel a posted voucher instead. A clerk can delete only their own drafts.',
        parameters: [param('Id')],
        responses: {
          200: ok(
            'Deleted',
            { type: 'object', properties: { id, deleted: { type: 'boolean' } } },
            { id: '6b218220f892d0b554bf7772', deleted: true },
          ),
          404: res('NotFound'),
          409: res('Conflict'),
        },
      }),
    },
    '/vouchers/{id}/post': {
      post: op({
        tag: 'Vouchers',
        summary: 'Post a draft',
        permission: 'voucher.post',
        description: 'Takes the next number and writes the ledger rows and the audit row in one transaction.',
        parameters: [param('Id'), ifMatch],
        responses: {
          200: ok('Posted', ref('Voucher')),
          404: res('NotFound'),
          409: res('Conflict'),
          422: res('BusinessRule'),
        },
      }),
    },
    '/vouchers/{id}/copy': {
      post: op({
        tag: 'Vouchers',
        summary: 'Copy as a new draft (L3)',
        permission: 'voucher.create',
        description:
          'A new **draft** with the same header and lines, dated today, with no number and no allocations. `copiedFrom` points at the original. Audited as `voucher.copy`.',
        parameters: [param('Id')],
        responses: {
          201: ok('The new draft', ref('Voucher')),
          404: res('NotFound'),
          422: res('BusinessRule'),
        },
      }),
    },
    '/vouchers/bulk-post': {
      post: op({
        tag: 'Vouchers',
        summary: 'Post several drafts (L3)',
        permission: 'voucher.post',
        description:
          'Posts each draft in **its own transaction**, with every check of POST /vouchers/{id}/post. One failure does not stop the others; a failed draft takes no number.',
        requestBody: body(
          {
            type: 'object',
            required: ['ids'],
            properties: { ids: { type: 'array', minItems: 1, maxItems: 100, items: id } },
          },
          { ids: ['6b218206f892d0b554bf771f', '6b218206f892d0b554bf7720'] },
        ),
        responses: {
          200: ok(
            'One result per id',
            { type: 'object' },
            {
              results: [
                { id: '6b218206f892d0b554bf771f', ok: true, number: 'DXB-SI-2026-00005', warnings: [] },
                {
                  id: '6b218206f892d0b554bf7720',
                  ok: false,
                  error: {
                    code: 'VALIDATION_ERROR',
                    message: 'The voucher is not complete enough to post',
                    fields: { lines: 'Add at least one line' },
                  },
                },
              ],
              summary: { posted: 1, failed: 1 },
            },
          ),
        },
      }),
    },
    '/vouchers/{id}/cancel': {
      post: op({
        tag: 'Vouchers',
        summary: 'Cancel a posted voucher',
        permission: 'voucher.cancel',
        description:
          'Adds reversal rows (`isReversal: true`) so the voucher nets to zero, keeps its number, and needs a reason. An invoice with a linked receipt returns 409 `HAS_LINKED_RECEIPT` until the receipt is unlinked.',
        parameters: [param('Id'), ifMatch],
        requestBody: body(ref('CancelRequest'), { reason: 'Customer returned the order' }),
        responses: {
          200: ok('Cancelled', ref('Voucher')),
          404: res('NotFound'),
          409: res('Conflict'),
          422: res('BusinessRule'),
          428: res('VersionRequired'),
        },
      }),
    },
    '/vouchers/{id}/history': {
      get: op({
        tag: 'Vouchers',
        summary: 'Audit history of a voucher',
        permission: 'audit.view',
        description:
          'Newest first. Each entry has who, when, the action, the values before and after, and a field-by-field diff. Audit rows can never be changed or deleted.',
        parameters: [param('Id')],
        responses: {
          200: ok(
            'History',
            { type: 'object', properties: { data: { type: 'array', items: ref('AuditEntry') } } },
            {
              data: [
                {
                  id: '6b218206f892d0b554bf772d',
                  action: 'voucher.post',
                  at: '2026-12-15T18:08:06.474Z',
                  user: { id: '6b2181f7f892d0b554bf7520', name: 'Admin' },
                  reason: null,
                  diff: [
                    { path: 'status', old: 'draft', new: 'posted' },
                    { path: 'number', old: null, new: 'DXB-SI-2026-00004' },
                  ],
                  before: { status: 'draft', number: null },
                  after: { status: 'posted', number: 'DXB-SI-2026-00004' },
                },
              ],
            },
          ),
          404: res('NotFound'),
        },
      }),
    },

    // ---------------------------------------------------------- reports
    '/reports/statement': {
      get: op({
        tag: 'Reports',
        summary: 'Account or party statement',
        permission: 'report.view',
        description:
          'Opening balance, rows with a running balance, totals and closing balance (opening + rows = closing). Send **either** `accountId` or `partyId`.',
        parameters: [
          q('accountId', ref('ObjectId'), 'Account (or send partyId)'),
          q('partyId', ref('ObjectId'), 'Party (or send accountId)'),
          ...dateRange,
          ...pageParams(500, 100),
          ...reportBase,
        ],
        responses: {
          200: report('Statement', ref('Statement'), {
            subject: { type: 'party', id: AL_NOOR, name: 'Al Noor Trading', partyType: 'customer' },
            from: '2026-01-01',
            to: '2026-12-15',
            opening: '0.00',
            openingSide: '',
            rows: [
              {
                date: '2026-03-10',
                voucherId: '6b218206f892d0b554bf771f',
                voucherNo: 'DXB-SI-2026-00004',
                voucherType: 'SI',
                narration: 'Worked example',
                account: { id: '6b2181f7f892d0b554bf7527', code: '1100', name: 'Customers' },
                party: { id: AL_NOOR, name: 'Al Noor Trading' },
                debit: '1566.83',
                credit: '0.00',
                balance: '1566.83',
                balanceSide: 'Dr',
                isReversal: false,
              },
            ],
            totals: { debit: '1566.83', credit: '1000.00' },
            closing: '566.83',
            closingSide: 'Dr',
            page: 1,
            limit: 100,
            total: 2,
            allBranches: false,
          }),
        },
      }),
    },
    '/reports/trial-balance': {
      get: op({
        tag: 'Reports',
        summary: 'Trial balance',
        permission: 'report.view',
        description:
          'The debit or credit balance of every account. `balanced` is true when total debit = total credit.',
        parameters: [asOf, ...reportBase],
        responses: {
          200: report('Trial balance', ref('TrialBalance'), {
            asOf: '2026-12-15',
            rows: [
              {
                account: { id: '6b2181f7f892d0b554bf7526', code: '1010', name: 'Bank', group: 'Asset' },
                debit: '91500.00',
                credit: '0.00',
              },
              {
                account: { id: '6b2181f7f892d0b554bf7527', code: '1100', name: 'Customers', group: 'Asset' },
                debit: '3553.62',
                credit: '0.00',
              },
            ],
            totals: { debit: '108253.61', credit: '108253.61' },
            balanced: true,
            allBranches: false,
          }),
        },
      }),
    },
    '/reports/day-book': {
      get: op({
        tag: 'Reports',
        summary: 'Day book',
        permission: 'report.view',
        description: 'Ledger rows grouped by voucher, in date order.',
        parameters: [...dateRange, ...pageParams(500, 100), ...reportBase],
        responses: { 200: report('Day book', ref('Report')) },
      }),
    },
    '/reports/profit-loss': {
      get: op({
        tag: 'Reports',
        summary: 'Profit & loss',
        permission: 'report.view',
        description: 'Net sales, net purchases, gross profit, other income and expenses, and net profit.',
        parameters: [...dateRange, ...reportBase],
        responses: {
          200: report('Profit & loss', ref('Report'), {
            from: '2026-01-01',
            to: '2026-12-15',
            sales: { sales: '2992.17', salesReturns: '99.99', netSales: '2892.18' },
            purchases: { purchases: '8200.00', purchaseReturns: '200.00', netPurchases: '8000.00' },
            grossProfit: '-5107.82',
            otherIncome: { accounts: [], total: '0.00' },
            otherExpenses: {
              accounts: [{ id: '6b2181f7f892d0b554bf7533', code: '5200', name: 'Rent', amount: '4500.00' }],
              total: '4500.00',
            },
            netProfit: '-9607.82',
            allBranches: false,
          }),
        },
      }),
    },
    '/reports/balance-sheet': {
      get: op({
        tag: 'Reports',
        summary: 'Balance sheet',
        permission: 'report.view',
        description:
          'Assets, liabilities and equity, including the current year’s profit. `balanced` and `difference` show whether assets = liabilities + equity.',
        parameters: [asOf, ...reportBase],
        responses: { 200: report('Balance sheet', ref('Report')) },
      }),
    },
    '/reports/ageing': {
      get: op({
        tag: 'Reports',
        summary: 'Party ageing (L3)',
        permission: 'report.view',
        description:
          'Open invoices by age as of a date: 0–30, 31–60, 61–90 and 90+ days. Only allocations dated on or before `asOf` count as paid. `unallocated` = buckets − ledger balance (credit notes, unlinked receipts, journals), so `balance` always equals the party statement.',
        parameters: [
          q(
            'type',
            { type: 'string', enum: ['customer', 'supplier'], default: 'customer' },
            'Customers (SI / RV) or suppliers (PI / PV)',
          ),
          asOf,
          ...reportBase,
        ],
        responses: {
          200: report('Party ageing', ref('Report'), {
            type: 'customer',
            asOf: '2026-06-30',
            rows: [
              {
                party: { id: AL_NOOR, name: 'Al Noor Trading' },
                days0to30: '1566.83',
                days31to60: '50.00',
                days61to90: '566.83',
                over90: '1566.83',
                unallocated: '304.99',
                balance: '3445.50',
              },
            ],
            totals: {
              days0to30: '1566.83',
              days31to60: '50.00',
              days61to90: '566.83',
              over90: '1566.83',
              unallocated: '304.99',
              balance: '3445.50',
            },
            allBranches: false,
          }),
        },
      }),
    },
    '/reports/vat': {
      get: op({
        tag: 'Reports',
        summary: 'VAT report (L3)',
        permission: 'report.view',
        description:
          'Per month: taxable sales (SI − CN), output VAT (VAT Output Cr − Dr), taxable purchases (PI − DN), input VAT (VAT Input Dr − Cr) and net payable = output − input.',
        parameters: [...dateRange, ...reportBase],
        responses: {
          200: report('VAT report', ref('Report'), {
            from: '2026-03-01',
            to: '2026-04-30',
            months: [
              {
                month: '2026-03',
                taxableSales: '1442.23',
                outputVat: '69.61',
                taxablePurchases: '5000.00',
                inputVat: '250.00',
                netPayable: '-180.39',
              },
            ],
            totals: {
              taxableSales: '1442.23',
              outputVat: '69.61',
              taxablePurchases: '5000.00',
              inputVat: '250.00',
              netPayable: '-180.39',
            },
            allBranches: false,
          }),
        },
      }),
    },

    // ---------------------------------------------------------- audit
    '/audit': {
      get: op({
        tag: 'Audit',
        summary: 'Audit report (L3)',
        permission: 'audit.view',
        description:
          'Rows of the current branch plus company-wide rows (masters, admin, logins, failed logins and logouts), newest first, with server paging. `format=csv|xlsx` downloads every matching row (up to 10,000).',
        parameters: [
          q('userId', id, 'Only this user'),
          q('action', { type: 'string' }, 'e.g. voucher.cancel, auth.login_failed'),
          q('entity', { type: 'string' }, 'e.g. voucher, party, auth'),
          ...dateRange,
          q('q', { type: 'string', maxLength: 100 }, 'Search the record, reason, user, action or IP'),
          ...pageParams(100, 50),
          q(
            'format',
            { type: 'string', enum: ['json', 'csv', 'xlsx'], default: 'json' },
            '`csv` or `xlsx` downloads the report',
          ),
        ],
        responses: {
          200: report(
            'Audit rows',
            { type: 'object' },
            {
              data: [
                {
                  id: '6b218206f892d0b554bf772d',
                  at: '2026-12-15T18:08:06.474Z',
                  action: 'auth.login_failed',
                  entity: 'auth',
                  entityId: '6b2181f7f892d0b554bf7520',
                  entityLabel: 'viewer@demo.test',
                  user: { id: '6b2181f7f892d0b554bf7520', name: 'Viewer' },
                  branch: null,
                  ip: '203.0.113.7',
                  userAgent: 'Mozilla/5.0',
                  reason: 'Wrong password',
                  diff: [],
                },
              ],
              page: 1,
              limit: 50,
              total: 1,
              truncated: false,
            },
          ),
        },
      }),
    },
  },
};

/** swagger-ui-express options: keep the token and branch after a reload, and open with everything collapsed. */
export const swaggerUiOptions = {
  customSiteTitle: 'Mini Accounting API',
  swaggerOptions: {
    persistAuthorization: true,
    displayRequestDuration: true,
    docExpansion: 'list',
    defaultModelsExpandDepth: 0,
    tryItOutEnabled: true,
  },
};
