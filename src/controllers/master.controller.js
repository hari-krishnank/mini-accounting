import * as svc from '../services/master.service.js';

// Controllers only read the validated request, call a service and send the result.
const list = (fn) => async (req, res) => res.json(await fn(req.ctx, req.valid.query));
const create = (fn) => async (req, res) => res.status(201).json(await fn(req.ctx, req.valid.body));
const update = (fn) => async (req, res) => res.json(await fn(req.ctx, req.valid.params.id, req.valid.body));

export const listAccounts = list(svc.listAccounts);
export const createAccount = create(svc.createAccount);
export const updateAccount = update(svc.updateAccount);

export const listParties = list(svc.listParties);
export const createParty = create(svc.createParty);
export const updateParty = update(svc.updateParty);

export const listItems = list(svc.listItems);
export const createItem = create(svc.createItem);
export const updateItem = update(svc.updateItem);

export const listTaxes = list(svc.listTaxes);
export const createTax = create(svc.createTax);
export const updateTax = update(svc.updateTax);

export const listBranches = async (req, res) => res.json(await svc.listBranches(req.ctx));
export const listFinancialYears = async (req, res) => res.json(await svc.listFinancialYears(req.ctx));
export const setLockDate = update(svc.setLockDate);
export const getSettings = async (req, res) => res.json(await svc.getSettings(req.ctx));
export const updateSettings = async (req, res) => res.json(await svc.updateSettings(req.ctx, req.valid.body));
