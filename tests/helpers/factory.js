// Request bodies for vouchers, built from the seeded data (seed/baseData.js).
const id = (doc) => String(doc._id);

/** The worked example from the brief: Item A 10 × 125.50 less 5%, Item B 3 × 99.99, VAT 5%. */
export function siWorkedExample(seed, extra = {}) {
  return {
    type: 'SI',
    date: '2026-03-15',
    partyId: id(seed.parties['Al Noor Trading']),
    lines: [
      { itemId: id(seed.items['Item A']), qty: '10', rate: '125.50', discountPct: '5' },
      { itemId: id(seed.items['Item B']), qty: '3', rate: '99.99' },
    ],
    post: true,
    ...extra,
  };
}

export function simpleSi(seed, extra = {}) {
  return {
    type: 'SI',
    date: '2026-03-15',
    partyId: id(seed.parties['Gulf Star LLC']),
    lines: [{ itemId: id(seed.items['Item C']), qty: '1', rate: '50.00' }],
    post: true,
    ...extra,
  };
}

export function piBody(seed, extra = {}) {
  return {
    type: 'PI',
    date: '2026-03-10',
    partyId: id(seed.parties['Emirates Supplies']),
    lines: [{ itemId: id(seed.items['Item A']), qty: '50', rate: '100.00' }],
    post: true,
    ...extra,
  };
}

export function rvBody(seed, extra = {}) {
  return {
    type: 'RV',
    date: '2026-03-20',
    partyId: id(seed.parties['Al Noor Trading']),
    cashBankAccountId: id(seed.accounts.BANK),
    amount: '1000.00',
    post: true,
    ...extra,
  };
}

export function pvBody(seed, extra = {}) {
  return {
    type: 'PV',
    date: '2026-03-21',
    partyId: id(seed.parties['Emirates Supplies']),
    cashBankAccountId: id(seed.accounts.CASH),
    amount: '2500.00',
    post: true,
    ...extra,
  };
}

export function jvBody(seed, extra = {}) {
  return {
    type: 'JV',
    date: '2026-01-01',
    narration: 'Opening capital',
    journalLines: [
      { accountId: id(seed.accounts.BANK), debit: '100000.00' },
      { accountId: id(seed.accounts.CAPITAL), credit: '100000.00' },
    ],
    post: true,
    ...extra,
  };
}

export function cnBody(seed, extra = {}) {
  return {
    type: 'CN',
    date: '2026-03-25',
    partyId: id(seed.parties['Al Noor Trading']),
    lines: [{ itemId: id(seed.items['Item B']), qty: '1', rate: '99.99' }],
    post: true,
    ...extra,
  };
}

export function dnBody(seed, extra = {}) {
  return {
    type: 'DN',
    date: '2026-03-26',
    partyId: id(seed.parties['Emirates Supplies']),
    lines: [{ itemId: id(seed.items['Item A']), qty: '2', rate: '100.00' }],
    post: true,
    ...extra,
  };
}
