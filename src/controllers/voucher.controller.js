import * as svc from '../services/voucher.service.js';

export const list = async (req, res) => res.json(await svc.list(req.ctx, req.valid.query));
export const nextNumber = async (req, res) => res.json(await svc.nextNumber(req.ctx, req.valid.query.type));
export const preview = async (req, res) => res.json(await svc.preview(req.ctx, req.valid.body));
export const create = async (req, res) => res.status(201).json(await svc.create(req.ctx, req.valid.body));
export const get = async (req, res) => res.json(await svc.getVoucher(req.ctx, req.valid.params.id));
