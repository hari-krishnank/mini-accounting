/**
 * Validates request parts with zod schemas and replaces them with the parsed values.
 * Use .strict() object schemas so unknown keys are rejected.
 * A ZodError goes to the error handler → 400 VALIDATION_ERROR with per-field messages.
 *
 *   router.post('/x', validate({ body: schema }), handler)
 */
export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    try {
      req.valid = {};
      if (params) req.valid.params = req.params = params.parse(req.params);
      if (query) req.valid.query = query.parse(req.query);
      if (body) req.valid.body = req.body = body.parse(req.body ?? {});
      next();
    } catch (err) {
      next(err);
    }
  };
}
