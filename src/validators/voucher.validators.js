import { z } from 'zod';
import { VOUCHER_TYPES, VOUCHER_TYPE_CODES } from '../constants/voucherTypes.js';
import { objectId, money, percent, dateString } from './common.js';

const qty = z
  .string({ invalid_type_error: 'Send the quantity as a string, e.g. "10"' })
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimals')
  .refine((v) => /[1-9]/.test(v), 'Must be greater than 0');

// The VAT rate is not accepted from the client: it comes from the item's tax.
const line = z
  .object({
    itemId: objectId,
    description: z.string().trim().max(200).optional(),
    qty,
    rate: money,
    discountPct: percent.default('0'),
  })
  .strict();

const journalLine = z
  .object({
    accountId: objectId,
    partyId: objectId.nullable().optional(),
    debit: money.default('0'),
    credit: money.default('0'),
    memo: z.string().trim().max(200).optional(),
  })
  .strict()
  .superRefine((l, ctx) => {
    const hasDebit = /[1-9]/.test(l.debit);
    const hasCredit = /[1-9]/.test(l.credit);
    if (hasDebit === hasCredit) {
      ctx.addIssue({ code: 'custom', message: 'Enter either a debit or a credit' });
    }
  });

const allocation = z
  .object({
    invoiceId: objectId,
    amount: money.refine((v) => /[1-9]/.test(v), 'Must be greater than 0'),
  })
  .strict();

const exchangeRate = z
  .string({ invalid_type_error: 'Send the exchange rate as a decimal string' })
  .trim()
  .regex(/^\d{1,9}(\.\d{1,6})?$/, 'Enter an exchange rate with up to 6 decimals')
  .refine((v) => /[1-9]/.test(v), 'Exchange rate must be greater than 0');

const MODE_FIELDS = {
  items: ['lines'],
  cash: ['cashBankAccountId', 'amount', 'discountAllowed', 'allocations'],
  journal: ['journalLines'],
};

const fields = {
  type: z.enum(VOUCHER_TYPE_CODES),
  date: dateString,
  partyId: objectId.nullable().optional(),
  narration: z.string().trim().max(500).optional(),
  reference: z.string().trim().max(100).optional(),
  exchangeRate: exchangeRate.optional(),
  lines: z.array(line).max(200).optional(),
  journalLines: z.array(journalLine).max(200).optional(),
  cashBankAccountId: objectId.optional(),
  amount: money.optional(),
  discountAllowed: money.optional(),
  // L3: one receipt or payment can settle several invoices, each listed once (SPEC.md §11).
  allocations: z
    .array(allocation)
    .max(100, 'At most 100 invoices per voucher')
    .superRefine((list, ctx) => {
      const seen = new Set();
      list.forEach((a, i) => {
        if (seen.has(a.invoiceId)) {
          ctx.addIssue({ code: 'custom', path: [i, 'invoiceId'], message: 'This invoice is already listed' });
        }
        seen.add(a.invoiceId);
      });
    })
    .optional(),
};

/** Fields that belong to another kind of voucher. */
function shapeIssues(b) {
  const { mode, partyType, name } = VOUCHER_TYPES[b.type];
  const issues = [];
  for (const [m, list] of Object.entries(MODE_FIELDS)) {
    if (m === mode) continue;
    for (const f of list) if (b[f] !== undefined) issues.push([f, `Not used on a ${name}`]);
  }
  if (b.discountAllowed !== undefined && b.type !== 'RV')
    issues.push(['discountAllowed', 'Only receipts have a discount']);
  if (!partyType && b.partyId) issues.push(['partyId', 'Journals set the party per line']);
  return issues;
}

/**
 * What a voucher needs before it can be posted. A draft may skip these. Used by the create
 * schema (post: true) and by the service when posting a draft or editing a posted voucher.
 */
export function completenessIssues(b) {
  const { mode, partyType } = VOUCHER_TYPES[b.type];
  const issues = [];
  if (partyType && !b.partyId) issues.push(['partyId', `Choose a ${partyType}`]);
  if (mode === 'items' && !b.lines?.length) issues.push(['lines', 'Add at least one line']);
  if (mode === 'cash') {
    if (!b.cashBankAccountId) issues.push(['cashBankAccountId', 'Choose Cash or Bank']);
    if (!b.amount || !/[1-9]/.test(b.amount)) issues.push(['amount', 'Enter an amount']);
  }
  if (mode === 'journal' && (b.journalLines?.length ?? 0) < 2)
    issues.push(['journalLines', 'Add at least two lines']);
  return issues;
}

const addIssues = (ctx, issues) =>
  issues.forEach(([path, message]) => ctx.addIssue({ code: 'custom', path: [path], message }));

/** POST /vouchers and /vouchers/preview. */
export const voucherBody = z
  .object({ ...fields, post: z.boolean().default(false) })
  .strict()
  .superRefine((b, ctx) => {
    addIssues(ctx, shapeIssues(b));
    if (b.post) addIssues(ctx, completenessIssues(b));
  });

export const previewBody = voucherBody;

/** PUT /vouchers/:id. Completeness is checked by the service when the voucher is posted. */
export const updateBody = z
  .object(fields)
  .strict()
  .superRefine((b, ctx) => addIssues(ctx, shapeIssues(b)));

export const cancelBody = z
  .object({
    reason: z
      .string({ required_error: 'Give a reason' })
      .trim()
      .min(5, 'Give a reason of at least 5 characters')
      .max(500),
  })
  .strict();

export const listQuery = z
  .object({
    type: z.enum(VOUCHER_TYPE_CODES).optional(),
    status: z.enum(['draft', 'posted', 'cancelled']).optional(),
    paymentStatus: z.enum(['unpaid', 'partly_paid', 'paid']).optional(), // SI / PI only
    partyId: objectId.optional(),
    createdBy: objectId.optional(),
    from: dateString.optional(),
    to: dateString.optional(),
    q: z.string().trim().max(100).optional(),
    sort: z.enum(['date', '-date', 'number', '-number', 'amount', '-amount']).default('-date'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const nextNumberQuery = z.object({ type: z.enum(VOUCHER_TYPE_CODES) }).strict();

/** POST /vouchers/bulk-post: each draft is posted in its own transaction. */
export const bulkPostBody = z
  .object({
    ids: z
      .array(objectId)
      .min(1, 'Choose at least one voucher')
      .max(100, 'At most 100 vouchers at a time')
      .refine((ids) => new Set(ids).size === ids.length, 'A voucher is listed twice'),
  })
  .strict();

/** GET /parties/:id/open-invoices. excludeVoucherId: the receipt being edited. */
export const openInvoicesQuery = z.object({ excludeVoucherId: objectId.optional() }).strict();
