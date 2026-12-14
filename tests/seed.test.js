// The demo seed: base data plus sample vouchers created through the voucher service.
import { describe, it, expect } from 'vitest';
import { useTestDb } from './helpers/setup.js';
import { sums } from './helpers/ledger.js';
import { seedBase } from '../seed/baseData.js';
import { seedSampleVouchers } from '../seed/sampleVouchers.js';
import { Voucher, AuditLog } from '../src/models/index.js';

useTestDb();

describe('sample vouchers', () => {
  it('post cleanly, balance, and cover drafts, cancels and links', async () => {
    const seed = await seedBase();
    await seedSampleVouchers(seed);

    const { dr, cr } = await sums();
    expect(dr).toBe(cr);
    expect(await Voucher.countDocuments({ status: 'draft' })).toBe(1);
    expect(await Voucher.countDocuments({ status: 'cancelled' })).toBe(1);
    expect(await Voucher.countDocuments({ 'allocations.0': { $exists: true } })).toBe(3);

    const workedExample = await Voucher.findOne({ number: 'DXB-SI-2026-00001' }).lean();
    expect(workedExample.totals.totalCents).toBe(156683);
    expect(workedExample.paidCents).toBe(100000);
    expect(await Voucher.exists({ number: 'AUH-SI-2026-00001' })).toBeTruthy();
    expect(await AuditLog.countDocuments()).toBeGreaterThan(10);
  });
});
