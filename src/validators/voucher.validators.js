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

const MODE_FIELDS = {
  items: ['lines'],
  cash: ['cashBankAccountId', 'amount', 'discountAllowed'],
  journal: ['journalLines'],
};

/** One body for every type; which fields are allowed and required depends on the type. */
export const voucherBody = z
  .object({
    type: z.enum(VOUCHER_TYPE_CODES),
    date: dateString,
    partyId: objectId.nullable().optional(),
    narration: z.string().trim().max(500).optional(),
    reference: z.string().trim().max(100).optional(),
    lines: z.array(line).max(200).optional(),
    journalLines: z.array(journalLine).max(200).optional(),
    cashBankAccountId: objectId.optional(),
    amount: money.optional(),
    discountAllowed: money.optional(),
    post: z.boolean().default(false),
  })
  .strict()
  .superRefine((b, ctx) => {
    const { mode, partyType } = VOUCHER_TYPES[b.type];
    const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });

    // Fields that belong to another kind of voucher.
    for (const [m, fields] of Object.entries(MODE_FIELDS)) {
      if (m === mode) continue;
      for (const f of fields) if (b[f] !== undefined) issue(f, `Not used on a ${VOUCHER_TYPES[b.type].name}`);
    }
    if (b.discountAllowed !== undefined && b.type !== 'RV')
      issue('discountAllowed', 'Only receipts have a discount');
    if (!partyType && b.partyId) issue('partyId', 'Journals set the party per line');

    // A draft may be incomplete; a posted voucher may not.
    if (!b.post) return;
    if (partyType && !b.partyId) issue('partyId', `Choose a ${partyType}`);
    if (mode === 'items' && !b.lines?.length) issue('lines', 'Add at least one line');
    if (mode === 'cash') {
      if (!b.cashBankAccountId) issue('cashBankAccountId', 'Choose Cash or Bank');
      if (!b.amount || !/[1-9]/.test(b.amount)) issue('amount', 'Enter an amount');
    }
    if (mode === 'journal' && (b.journalLines?.length ?? 0) < 2)
      issue('journalLines', 'Add at least two lines');
  });

export const previewBody = voucherBody;

export const listQuery = z
  .object({
    type: z.enum(VOUCHER_TYPE_CODES).optional(),
    status: z.enum(['draft', 'posted', 'cancelled']).optional(),
    partyId: objectId.optional(),
    createdBy: objectId.optional(),
    from: dateString.optional(),
    to: dateString.optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export const nextNumberQuery = z.object({ type: z.enum(VOUCHER_TYPE_CODES) }).strict();
