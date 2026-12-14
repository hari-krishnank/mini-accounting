import * as svc from '../services/admin.service.js';

export const listUsers = async (req, res) => res.json(await svc.listUsers(req.ctx));
export const createUser = async (req, res) =>
  res.status(201).json(await svc.createUser(req.ctx, req.valid.body));
export const updateUser = async (req, res) =>
  res.json(await svc.updateUser(req.ctx, req.valid.params.id, req.valid.body));

export const listRoles = async (req, res) => res.json(await svc.listRoles(req.ctx));
export const listPermissions = async (_req, res) => res.json(svc.listPermissions());
export const setRolePermissions = async (req, res) =>
  res.json(await svc.setRolePermissions(req.ctx, req.valid.params.id, req.valid.body));
