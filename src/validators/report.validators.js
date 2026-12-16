import { z } from 'zod';
import { objectId, dateString } from './common.js';

const flag = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

const base = {
  allBranches: flag,
  format: z.enum(['json', 'csv', 'xlsx']).default('json'),
};

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(100),
};

const range = { from: dateString.optional(), to: dateString.optional() };

const fromBeforeTo = (q, ctx) => {
  if (q.from && q.to && q.from > q.to) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be on or after the from date' });
  }
};

export const statementQuery = z
  .object({ ...base, ...range, ...paging, accountId: objectId.optional(), partyId: objectId.optional() })
  .strict()
  .superRefine((q, ctx) => {
    if (Boolean(q.accountId) === Boolean(q.partyId)) {
      ctx.addIssue({ code: 'custom', path: ['accountId'], message: 'Choose an account or a party' });
    }
    fromBeforeTo(q, ctx);
  });

export const trialBalanceQuery = z.object({ ...base, asOf: dateString.optional() }).strict();
export const balanceSheetQuery = trialBalanceQuery;
export const dayBookQuery = z
  .object({ ...base, ...range, ...paging })
  .strict()
  .superRefine(fromBeforeTo);
export const profitLossQuery = z
  .object({ ...base, ...range })
  .strict()
  .superRefine(fromBeforeTo);

// L3 (SPEC.md §13.7) party ageing as of a date.
export const ageingQuery = z
  .object({
    ...base,
    type: z.enum(['customer', 'supplier']).default('customer'),
    asOf: dateString.optional(),
  })
  .strict();

// L3 (SPEC.md §13.8) VAT per month.
export const vatQuery = z
  .object({ ...base, ...range })
  .strict()
  .superRefine(fromBeforeTo);
