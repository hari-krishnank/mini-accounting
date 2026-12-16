import { z } from 'zod';
import { objectId, dateString } from './common.js';

/** GET /audit (L3): filters, server paging, and format=csv|xlsx for an export of every matching row. */
export const auditQuery = z
  .object({
    userId: objectId.optional(),
    action: z.string().trim().max(60).optional(),
    entity: z.string().trim().max(40).optional(),
    from: dateString.optional(),
    to: dateString.optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    format: z.enum(['json', 'csv', 'xlsx']).default('json'),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.from && q.to && q.from > q.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be on or after the from date' });
    }
  });
