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
  // L3: each id is posted in its own transaction; the response lists the result of each.
  r.post('/bulk-post', permit('voucher.post'), validate({ body: v.bulkPostBody }), h(c.bulkPost));
  r.get('/:id', permit('voucher.view'), validate({ params: idParams }), h(c.get));
  r.get('/:id/history', permit('audit.view'), validate({ params: idParams }), h(c.history));
  // Edit: a draft needs voucher.create (own) or voucher.edit; a posted voucher voucher.edit. The service decides.
  r.put('/:id', validate({ params: idParams, body: v.updateBody }), h(c.update));
  r.post('/:id/post', permit('voucher.post'), validate({ params: idParams }), h(c.post));
  r.post('/:id/copy', permit('voucher.create'), validate({ params: idParams }), h(c.copy)); // L3
  r.post(
    '/:id/cancel',
    permit('voucher.cancel'),
    validate({ params: idParams, body: v.cancelBody }),
    h(c.cancel),
  );
  r.delete('/:id', permit('voucher.delete'), validate({ params: idParams }), h(c.remove));

  return r;
}
