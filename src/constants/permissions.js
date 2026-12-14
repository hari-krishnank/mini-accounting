// Permission = module.action (SPEC.md §8.2). Stored on Role documents; edited from the admin tick grid.
// Permissions marked L3 are seeded (so the grid shows them) but not enforced yet.

export const PERMISSION_GROUPS = [
  { module: 'master', label: 'Masters', actions: ['view', 'manage'] },
  {
    module: 'voucher',
    label: 'Vouchers',
    actions: ['view', 'create', 'post', 'edit', 'cancel', 'delete', 'approve'], // approve: L3 maker-checker
  },
  { module: 'report', label: 'Reports', actions: ['view', 'allBranches'] },
  { module: 'audit', label: 'Audit', actions: ['view'] },
  { module: 'admin', label: 'Administration', actions: ['users', 'roles', 'period', 'settings'] },
];

export const PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.actions.map((a) => `${g.module}.${a}`));

export const DEFAULT_ROLES = {
  Admin: [...PERMISSIONS],
  Accountant: [
    'master.view',
    'master.manage',
    'voucher.view',
    'voucher.create',
    'voucher.post',
    'voucher.edit',
    'voucher.cancel',
    'voucher.delete',
    'voucher.approve',
    'report.view',
    'audit.view',
  ],
  // voucher.delete for a Clerk means own drafts only; the voucher service enforces that.
  Clerk: ['master.view', 'voucher.view', 'voucher.create', 'voucher.delete'],
  Viewer: ['master.view', 'voucher.view', 'report.view'],
};
