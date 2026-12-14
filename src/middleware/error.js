import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';
import { env } from '../config/env.js';

// One error shape for the whole API: { error: { code, message, fields } } (SPEC.md §14.1)
export function errorHandler(err, req, res, _next) {
  let status = 500;
  let body = { code: 'INTERNAL', message: 'Something went wrong', fields: {} };

  if (err instanceof AppError) {
    status = err.status;
    body = { code: err.code, message: err.message, fields: err.fields ?? {} };
  } else if (err instanceof ZodError) {
    status = 400;
    const fields = {};
    for (const issue of err.issues) {
      const path = issue.path.join('.') || '_';
      if (!fields[path]) fields[path] = issue.message;
    }
    body = { code: 'VALIDATION_ERROR', message: 'Some fields are invalid', fields };
  } else if (err?.code === 11000) {
    status = 409;
    const fields = Object.fromEntries(Object.keys(err.keyValue ?? {}).map((k) => [k, 'Already exists']));
    body = { code: 'DUPLICATE', message: 'A record with these values already exists', fields };
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    body = { code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON', fields: {} };
  }

  if (status >= 500) {
    req.log?.error({ err }, 'Unhandled error');
    if (env.NODE_ENV !== 'production') body.message = err?.message || body.message;
  }

  res.status(status).json({ error: body });
}
