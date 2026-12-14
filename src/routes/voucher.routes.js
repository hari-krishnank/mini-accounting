import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { tenant } from '../middleware/tenant.js';
import { permit } from '../middleware/permit.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler as h } from '../utils/asyncHandler.js';
import { idParams } from '../validators/common.js';
import * as v from '../validators/voucher.validators.js';
import * as c from '../controllers/voucher.controller.js';

export function voucherRoutes() {
  const r = Router();
  r.use(auth, tenant); // mounted at /vouchers, so this covers only voucher URLs

  r.get('/', permit('voucher.view'), validate({ query: v.listQuery }), h(c.list));
  r.get('/next-number', permit('voucher.create'), validate({ query: v.nextNumberQuery }), h(c.nextNumber));
  r.post('/preview', permit('voucher.create'), validate({ body: v.previewBody }), h(c.preview));
  // Posting at create time also needs voucher.post; the service checks it when body.post is true.
  r.post('/', permit('voucher.create'), validate({ body: v.voucherBody }), h(c.create));
  r.get('/:id', permit('voucher.view'), validate({ params: idParams }), h(c.get));

  return r;
}
