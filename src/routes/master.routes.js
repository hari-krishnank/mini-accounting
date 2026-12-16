import { Router } from 'express';
import { auth } from '../middleware/auth.js';
import { tenant } from '../middleware/tenant.js';
import { permit } from '../middleware/permit.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler as h } from '../utils/asyncHandler.js';
import { idParams } from '../validators/common.js';
import * as v from '../validators/master.validators.js';
import * as c from '../controllers/master.controller.js';
import * as vc from '../controllers/voucher.controller.js';
import { openInvoicesQuery } from '../validators/voucher.validators.js';

const view = permit('master.view');
const manage = permit('master.manage');

export function masterRoutes() {
  const r = Router();
  // Only on this router's own paths, so unknown URLs still get a 404.
  r.use(
    ['/branches', '/accounts', '/parties', '/items', '/taxes', '/financial-years', '/settings'],
    auth,
    tenant,
  );

  r.get('/branches', view, h(c.listBranches));

  r.get('/accounts', view, validate({ query: v.accountQuery }), h(c.listAccounts));
  r.post('/accounts', manage, validate({ body: v.accountCreate }), h(c.createAccount));
  r.patch('/accounts/:id', manage, validate({ params: idParams, body: v.accountUpdate }), h(c.updateAccount));

  r.get('/parties', view, validate({ query: v.partyQuery }), h(c.listParties));
  r.post('/parties', manage, validate({ body: v.partyCreate }), h(c.createParty));
  r.patch('/parties/:id', manage, validate({ params: idParams, body: v.partyUpdate }), h(c.updateParty));
  // L3: a branch's posted invoices still to be paid, for the receipt / payment allocation table.
  r.get(
    '/parties/:id/open-invoices',
    permit('voucher.view'),
    validate({ params: idParams, query: openInvoicesQuery }),
    h(vc.openInvoices),
  );

  r.get('/items', view, validate({ query: v.itemQuery }), h(c.listItems));
  r.post('/items', manage, validate({ body: v.itemCreate }), h(c.createItem));
  r.patch('/items/:id', manage, validate({ params: idParams, body: v.itemUpdate }), h(c.updateItem));

  r.get('/taxes', view, validate({ query: v.taxQuery }), h(c.listTaxes));
  r.post('/taxes', manage, validate({ body: v.taxCreate }), h(c.createTax));
  r.patch('/taxes/:id', manage, validate({ params: idParams, body: v.taxUpdate }), h(c.updateTax));

  r.get('/financial-years', view, h(c.listFinancialYears));
  r.patch(
    '/financial-years/:id',
    permit('admin.period'),
    validate({ params: idParams, body: v.fyUpdate }),
    h(c.setLockDate),
  );

  r.get('/settings', permit('admin.settings'), h(c.getSettings));
  r.patch('/settings', permit('admin.settings'), validate({ body: v.settingsUpdate }), h(c.updateSettings));

  return r;
}
