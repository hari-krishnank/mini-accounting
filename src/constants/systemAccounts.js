// Seeded accounts the posting rules find by systemKey (SPEC.md §6, §7). They cannot be deleted,
// and their code, group and key cannot change (only the name).
export const ACCOUNT_GROUPS = ['Asset', 'Liability', 'Equity', 'Income', 'Expense'];

export const SYSTEM_ACCOUNTS = [
  { code: '1000', name: 'Cash', group: 'Asset', systemKey: 'CASH' },
  { code: '1010', name: 'Bank', group: 'Asset', systemKey: 'BANK' },
  { code: '1100', name: 'Customers', group: 'Asset', systemKey: 'CUSTOMERS' },
  { code: '1200', name: 'VAT Input', group: 'Asset', systemKey: 'VAT_INPUT' },
  { code: '2000', name: 'Suppliers', group: 'Liability', systemKey: 'SUPPLIERS' },
  { code: '2100', name: 'VAT Output', group: 'Liability', systemKey: 'VAT_OUTPUT' },
  { code: '3000', name: 'Capital', group: 'Equity', systemKey: 'CAPITAL' },
  { code: '4000', name: 'Sales', group: 'Income', systemKey: 'SALES' },
  { code: '4010', name: 'Sales Returns', group: 'Income', systemKey: 'SALES_RETURNS' }, // contra-income
  { code: '5000', name: 'Purchases', group: 'Expense', systemKey: 'PURCHASES' },
  { code: '5010', name: 'Purchase Returns', group: 'Expense', systemKey: 'PURCHASE_RETURNS' }, // contra-expense
  { code: '5100', name: 'Discount Allowed', group: 'Expense', systemKey: 'DISCOUNT_ALLOWED' },
  { code: '5900', name: 'Round Off', group: 'Expense', systemKey: 'ROUND_OFF' },
];

export const EXTRA_ACCOUNTS = [
  { code: '2200', name: 'Accrued Expenses', group: 'Liability' },
  { code: '5200', name: 'Rent', group: 'Expense' },
  { code: '5300', name: 'Salaries', group: 'Expense' },
];

// Party control accounts: ledger rows for a party hit this account + partyId.
export const CONTROL_ACCOUNT_KEY = { customer: 'CUSTOMERS', supplier: 'SUPPLIERS' };
