import * as svc from '../services/voucher.service.js';
import { AppError } from '../utils/AppError.js';

/** If-Match: 3, "3" or W/"3" → 3; absent → undefined. */
function ifMatch(req) {
  const raw = req.get('If-Match');
  if (raw === undefined || raw === '') return undefined;
  const value = raw.trim().replace(/^W\//, '').replace(/"/g, '');
  if (!/^\d+$/.test(value)) {
    throw new AppError('VALIDATION_ERROR', 400, 'If-Match must be the voucher version, e.g. 3', {
      'If-Match': 'Must be a whole number',
    });
  }
  return Number(value);
}

export const list = async (req, res) => res.json(await svc.list(req.ctx, req.valid.query));
export const nextNumber = async (req, res) => res.json(await svc.nextNumber(req.ctx, req.valid.query.type));
export const preview = async (req, res) => res.json(await svc.preview(req.ctx, req.valid.body));
export const create = async (req, res) => res.status(201).json(await svc.create(req.ctx, req.valid.body));
export const get = async (req, res) => res.json(await svc.getVoucher(req.ctx, req.valid.params.id));
export const update = async (req, res) =>
  res.json(await svc.update(req.ctx, req.valid.params.id, req.valid.body, ifMatch(req)));
export const post = async (req, res) =>
  res.json(await svc.postDraft(req.ctx, req.valid.params.id, ifMatch(req)));
export const cancel = async (req, res) =>
  res.json(await svc.cancel(req.ctx, req.valid.params.id, req.valid.body, ifMatch(req)));
export const remove = async (req, res) => res.json(await svc.remove(req.ctx, req.valid.params.id));
export const history = async (req, res) => res.json(await svc.history(req.ctx, req.valid.params.id));
export const copy = async (req, res) => res.status(201).json(await svc.copy(req.ctx, req.valid.params.id));
export const bulkPost = async (req, res) => res.json(await svc.bulkPost(req.ctx, req.valid.body.ids));
export const openInvoices = async (req, res) =>
  res.json(await svc.openInvoices(req.ctx, req.valid.params.id, req.valid.query));
