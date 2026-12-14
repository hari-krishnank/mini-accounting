import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';
import { objectId, fields } from './common.js';

const password = z.string().min(8, 'At least 8 characters').max(200);

const branchRoles = z
  .array(z.object({ branchId: objectId, roleId: objectId }).strict())
  .max(50)
  .refine((list) => new Set(list.map((br) => br.branchId)).size === list.length, {
    message: 'Only one role per branch',
  });

export const userCreate = z
  .object({
    name: fields.name,
    email: z.string().trim().toLowerCase().email('Enter a valid email'),
    password,
    branchRoles: branchRoles.default([]),
  })
  .strict();

export const userUpdate = z
  .object({ name: fields.name, password, isActive: z.boolean(), branchRoles })
  .partial()
  .strict();

export const rolePermissions = z
  .object({
    permissions: z
      .array(z.enum(PERMISSIONS, { errorMap: () => ({ message: 'Unknown permission' }) }))
      .transform((list) => [...new Set(list)]),
  })
  .strict();
