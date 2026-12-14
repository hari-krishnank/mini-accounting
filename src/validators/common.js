import { z } from 'zod';
import mongoose from 'mongoose';

export const objectId = z.string().refine((v) => mongoose.isValidObjectId(v) && /^[a-f\d]{24}$/i.test(v), {
  message: 'Invalid id',
});

export const idParams = z.object({ id: objectId }).strict();

/** Money as a decimal string with up to 2 places: "125.50", "0", "1000000". Never a JSON number. */
export const money = z
  .string({ invalid_type_error: 'Send the amount as a string, e.g. "125.50"' })
  .trim()
  .regex(/^\d{1,13}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals, e.g. 125.50');

/** A percentage as a decimal string, 0–100 with up to 2 places. */
export const percent = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage like 5 or 2.5')
  .refine((v) => Number(v) <= 100, 'Must be 100 or less');

/** 'YYYY-MM-DD' that is a real calendar date. */
export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); // rejects 2026-13-01, 2026-02-30
  }, 'Not a real date');

export const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(100).optional(),
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

const name = z.string().trim().min(1, 'Required').max(120);
export const fields = { name };
