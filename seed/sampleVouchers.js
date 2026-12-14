// Sample vouchers for the demo (SPEC.md §6), created through the real voucher service so they
// pass the same checks, numbering and audit as vouchers saved from the UI.
import { Role, Account } from '../src/models/index.js';
import * as vouchers from '../src/services/voucher.service.js';
import { voucherBody } from '../src/validators/voucher.validators.js';

const id = (doc) => String(doc._id);

async function ctxFor(seed, email, code) {
  const user = seed.users[email];
  const branch = seed.branches[code];
  const link = user.branchRoles.find((br) => String(br.branchId) === id(branch));
  const role = await Role.findById(link.roleId).lean();
  return {
    userId: id(user),
    userName: user.name,
    companyId: id(seed.company),
    branchId: id(branch),
    branch: { id: id(branch), code: branch.code, name: branch.name },
    role: role.name,
    permissions: new Set(role.permissions),
    ip: '127.0.0.1',
    userAgent: 'seed',
  };
}

export async function seedSampleVouchers(seed) {
  const { accounts: acc, items, parties } = seed;
  const accountant = await ctxFor(seed, 'accountant@demo.test', 'DXB');
  const clerk = await ctxFor(seed, 'clerk@demo.test', 'DXB');
  const adminAuh = await ctxFor(seed, 'admin@demo.test', 'AUH');
  const line = (name, qty, rate, discountPct = '0') => ({ itemId: id(items[name]), qty, rate, discountPct });
  // Bodies go through the same schema as the API, so defaults and validation are identical.
  const create = (ctx, body) => vouchers.create(ctx, voucherBody.parse(body));
  const post = (ctx, body) => create(ctx, { post: true, ...body });
  const rent = await Account.findOne({ companyId: seed.company._id, code: '5200' }).lean();

  // DXB: opening capital, a purchase and its payment, sales, receipts, returns.
  await post(accountant, {
    type: 'JV',
    date: '2026-01-01',
    narration: 'Opening capital',
    journalLines: [
      { accountId: id(acc.BANK), debit: '100000.00' },
      { accountId: id(acc.CAPITAL), credit: '100000.00' },
    ],
  });
  const pi = await post(accountant, {
    type: 'PI',
    date: '2026-01-10',
    partyId: id(parties['Emirates Supplies']),
    reference: 'ES-INV-7781',
    lines: [line('Item A', '50', '100.00'), line('Item B', '40', '80.00')],
  });
  await post(accountant, {
    type: 'PV',
    date: '2026-01-25',
    partyId: id(parties['Emirates Supplies']),
    cashBankAccountId: id(acc.BANK),
    amount: '5000.00',
    allocations: [{ invoiceId: pi.id, amount: '5000.00' }],
  });
  const si = await post(accountant, {
    type: 'SI',
    date: '2026-03-15',
    partyId: id(parties['Al Noor Trading']),
    narration: 'Worked example from the brief',
    lines: [line('Item A', '10', '125.50', '5'), line('Item B', '3', '99.99')],
  });
  await post(accountant, {
    type: 'RV',
    date: '2026-03-20',
    partyId: id(parties['Al Noor Trading']),
    cashBankAccountId: id(acc.BANK),
    amount: '1000.00',
    allocations: [{ invoiceId: si.id, amount: '1000.00' }],
  });
  await post(accountant, {
    type: 'SI',
    date: '2026-04-02',
    partyId: id(parties['Gulf Star LLC']),
    lines: [line('Item C', '20', '50.00'), line('Item B', '5', '99.99')],
  });
  await post(accountant, {
    type: 'CN',
    date: '2026-04-10',
    partyId: id(parties['Gulf Star LLC']),
    narration: 'One unit of Item B returned damaged',
    lines: [line('Item B', '1', '99.99')],
  });
  await post(accountant, {
    type: 'DN',
    date: '2026-04-12',
    partyId: id(parties['Emirates Supplies']),
    narration: 'Two units of Item A returned to supplier',
    lines: [line('Item A', '2', '100.00')],
  });
  await post(accountant, {
    type: 'JV',
    date: '2026-04-30',
    narration: 'April rent',
    journalLines: [
      { accountId: id(rent), debit: '4500.00' },
      { accountId: id(acc.BANK), credit: '4500.00' },
    ],
  });

  // An invoice cancelled with a reason, then a clerk's draft waiting to be posted.
  const wrong = await post(accountant, {
    type: 'SI',
    date: '2026-05-05',
    partyId: id(parties['Gulf Star LLC']),
    lines: [line('Item C', '2', '50.00')],
  });
  await vouchers.cancel(accountant, wrong.id, { reason: 'Entered for the wrong customer' });
  await create(clerk, {
    type: 'SI',
    date: '2026-12-10',
    partyId: id(parties['Al Noor Trading']),
    narration: 'Draft waiting for approval',
    lines: [line('Item A', '4', '125.50')],
    post: false,
  });

  // AUH: its own numbering, unseen from DXB.
  const auhSi = await post(adminAuh, {
    type: 'SI',
    date: '2026-06-01',
    partyId: id(parties['Al Noor Trading']),
    lines: [line('Item B', '10', '99.99')],
  });
  await post(adminAuh, {
    type: 'RV',
    date: '2026-06-15',
    partyId: id(parties['Al Noor Trading']),
    cashBankAccountId: id(acc.CASH),
    amount: '500.00',
    allocations: [{ invoiceId: auhSi.id, amount: '500.00' }],
  });
}
