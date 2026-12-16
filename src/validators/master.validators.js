import { z } from 'zod';
import { ACCOUNT_GROUPS } from '../constants/systemAccounts.js';
import { objectId, money, percent, dateString, listQuery, fields } from './common.js';

const code = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,20}$/, 'Letters, digits and dashes only');

export const accountQuery = listQuery.extend({ group: z.enum(ACCOUNT_GROUPS).optional() }).strict();
export const accountCreate = z.object({ code, name: fields.name, group: z.enum(ACCOUNT_GROUPS) }).strict();
export const accountUpdate = z
  .object({ code, name: fields.name, group: z.enum(ACCOUNT_GROUPS), isActive: z.boolean() })
  .partial()
  .strict();

const partyFields = {
  name: fields.name,
  email: z.union([z.string().trim().email('Enter a valid email'), z.literal('')]),
  phone: z.string().trim().max(30),
  trn: z.string().trim().max(30),
  creditLimit: money,
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Use a three-letter currency code')
    .transform((v) => v.toUpperCase()),
};
export const partyQuery = listQuery.extend({ type: z.enum(['customer', 'supplier']).optional() }).strict();
export const partyCreate = z
  .object({ type: z.enum(['customer', 'supplier']), ...partyFields })
  .partial({ email: true, phone: true, trn: true, creditLimit: true, currency: true })
  .strict();
// The party type cannot change after creation: ledger rows depend on its control account.
export const partyUpdate = z
  .object({ ...partyFields, isActive: z.boolean() })
  .partial()
  .strict();

export const itemQuery = listQuery.strict();
export const itemCreate = z
  .object({ name: fields.name, sku: z.string().trim().max(40).optional(), price: money, taxId: objectId })
  .strict();
export const itemUpdate = z
  .object({
    name: fields.name,
    sku: z.string().trim().max(40),
    price: money,
    taxId: objectId,
    isActive: z.boolean(),
  })
  .partial()
  .strict();

export const taxQuery = listQuery.strict();
export const taxCreate = z.object({ name: fields.name, ratePct: percent }).strict();
export const taxUpdate = z
  .object({ name: fields.name, ratePct: percent, isActive: z.boolean() })
  .partial()
  .strict();

export const fyUpdate = z.object({ lockDate: dateString.nullable() }).strict();

export const settingsUpdate = z
  .object({
    totalRounding: z.enum(['none', '0.05', '1.00']),
    creditLimitMode: z.enum(['block', 'warn']),
    makerChecker: z.boolean(),
  })
  .partial()
  .strict();
