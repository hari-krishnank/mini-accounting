import * as svc from '../services/report.service.js';
import { sendTable } from '../services/export.service.js';

/** JSON by default; format=csv|xlsx sends the same report as a download. */
const report = (compute, table) => async (req, res) => {
  const q = req.valid.query;
  const result = await compute(req.ctx, q);
  if (q.format === 'json') return res.json(result);
  return sendTable(res, q.format, table(result));
};

export const statement = report(svc.statement, svc.tables.statement);
export const trialBalance = report(svc.trialBalance, svc.tables.trialBalance);
export const dayBook = report(svc.dayBook, svc.tables.dayBook);
export const profitLoss = report(svc.profitLoss, svc.tables.profitLoss);
export const balanceSheet = report(svc.balanceSheet, svc.tables.balanceSheet);
export const ageing = report(svc.ageing, svc.tables.ageing); // L3
export const vat = report(svc.vat, svc.tables.vat); // L3
