// SPEC.md §7
export const VOUCHER_TYPES = {
  SI: { name: 'Sales Invoice', partyType: 'customer', mode: 'items' },
  PI: { name: 'Purchase Invoice', partyType: 'supplier', mode: 'items' },
  RV: { name: 'Receipt', partyType: 'customer', mode: 'cash' },
  PV: { name: 'Payment', partyType: 'supplier', mode: 'cash' },
  JV: { name: 'Journal', partyType: null, mode: 'journal' },
  CN: { name: 'Credit Note', partyType: 'customer', mode: 'items' },
  DN: { name: 'Debit Note', partyType: 'supplier', mode: 'items' },
};

export const VOUCHER_TYPE_CODES = Object.keys(VOUCHER_TYPES);
