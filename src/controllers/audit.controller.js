import * as svc from '../services/audit.service.js';
import { sendTable } from '../services/export.service.js';

/** JSON by default; format=csv|xlsx downloads every matching row. */
export async function report(req, res) {
  const q = req.valid.query;
  const result = await svc.report(req.ctx, q);
  if (q.format === 'json') return res.json(result);
  return sendTable(res, q.format, svc.reportTable(result));
}
