import mongoose from 'mongoose';
import { VOUCHER_TYPE_CODES } from '../constants/voucherTypes.js';

// One counter per company + branch + voucher type + financial year (SPEC.md §9).
// Only services/numbering.js changes `seq`, inside the voucher's transaction.
const counterSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    type: { type: String, enum: VOUCHER_TYPE_CODES, required: true },
    fyId: { type: mongoose.Schema.Types.ObjectId, ref: 'FinancialYear', required: true },
    seq: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

counterSchema.index({ companyId: 1, branchId: 1, type: 1, fyId: 1 }, { unique: true });

export const Counter = mongoose.model('Counter', counterSchema);
