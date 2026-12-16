import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { tenant } from '../middleware/tenant.js';
import { permit } from '../middleware/permit.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler as h } from '../utils/asyncHandler.js';
import * as v from '../validators/report.validators.js';
import * as c from '../controllers/report.controller.js';

export function reportRoutes() {
  const r = Router();
  r.use(auth, tenant, permit('report.view')); // mounted at /reports; allBranches is checked by the service

  r.get('/statement', validate({ query: v.statementQuery }), h(c.statement));
  r.get('/trial-balance', validate({ query: v.trialBalanceQuery }), h(c.trialBalance));
  r.get('/day-book', validate({ query: v.dayBookQuery }), h(c.dayBook));
  r.get('/profit-loss', validate({ query: v.profitLossQuery }), h(c.profitLoss));
  r.get('/balance-sheet', validate({ query: v.balanceSheetQuery }), h(c.balanceSheet));
  r.get('/ageing', validate({ query: v.ageingQuery }), h(c.ageing)); // L3
  r.get('/vat', validate({ query: v.vatQuery }), h(c.vat)); // L3

  return r;
}
