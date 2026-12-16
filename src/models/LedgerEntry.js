import mongoose from 'mongoose';
import { VOUCHER_TYPE_CODES } from '../constants/voucherTypes.js';

const { ObjectId } = mongoose.Schema.Types;
const cents = {
  type: Number,
  default: 0,
  min: 0,
  validate: { validator: Number.isInteger, message: 'must be whole cents' },
};

// Double-entry rows. Written only by services/voucher.service.js, inside the voucher's transaction.
// Never updated in place: an edit replaces a voucher's rows, a cancel adds reversal rows.
const ledgerEntrySchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: 'Company', required: true },
    branchId: { type: ObjectId, ref: 'Branch', required: true },
    fyId: { type: ObjectId, ref: 'FinancialYear', required: true },
    voucherId: { type: ObjectId, ref: 'Voucher', required: true },
    voucherType: { type: String, enum: VOUCHER_TYPE_CODES, required: true },
    voucherNo: { type: String, required: true },
    date: { type: Date, required: true },
    accountId: { type: ObjectId, ref: 'Account', required: true },
    partyId: { type: ObjectId, ref: 'Party', default: null },
    debitCents: cents,
    creditCents: cents,
    narration: { type: String, default: '' },
    isReversal: { type: Boolean, default: false },
    reversalOf: { type: ObjectId, default: null },
    fxCurrency: { type: String, default: null, uppercase: true },
    fxAmountCents: {
      type: Number,
      default: null,
      min: 0,
      validate: { validator: (v) => v === null || Number.isInteger(v), message: 'must be whole cents' },
    },
    fxRate: { type: String, default: null },
    seq: { type: Number, required: true }, // order inside the voucher
  },
  { timestamps: true },
);

ledgerEntrySchema.index({ companyId: 1, branchId: 1, accountId: 1, date: 1, _id: 1 }); // statement, TB
ledgerEntrySchema.index({ companyId: 1, branchId: 1, partyId: 1, date: 1, _id: 1 }); // party statement
ledgerEntrySchema.index({ voucherId: 1 }); // replace / reverse one voucher's rows

export const LedgerEntry = mongoose.model('LedgerEntry', ledgerEntrySchema);
