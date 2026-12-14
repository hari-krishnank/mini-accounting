import mongoose from 'mongoose';

const branchSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    // The code goes into voucher numbers: DXB-SI-2026-00001
    code: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z]{3}$/ },
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

branchSchema.index({ companyId: 1, code: 1 }, { unique: true });

export const Branch = mongoose.model('Branch', branchSchema);
