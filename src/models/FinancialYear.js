import mongoose from 'mongoose';

const financialYearSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    label: { type: String, required: true, trim: true }, // goes into voucher numbers: '2026'
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    // No posting or editing on or before this date (SPEC.md §10). null = no lock.
    lockDate: { type: Date, default: null },
    isActive: { type: Boolean, default: false },
  },
  { timestamps: true },
);

financialYearSchema.index({ companyId: 1, label: 1 }, { unique: true });
// At most one active financial year per company.
financialYearSchema.index(
  { companyId: 1, isActive: 1 },
  { unique: true, partialFilterExpression: { isActive: true } },
);

financialYearSchema.pre('validate', function () {
  if (this.endDate <= this.startDate) {
    this.invalidate('endDate', 'End date must be after the start date');
  }
  if (this.lockDate && (this.lockDate < this.startDate || this.lockDate > this.endDate)) {
    this.invalidate('lockDate', 'Lock date must be inside the financial year');
  }
});

export const FinancialYear = mongoose.model('FinancialYear', financialYearSchema);
