import mongoose from 'mongoose';
import { VOUCHER_TYPE_CODES } from '../constants/voucherTypes.js';

const { ObjectId } = mongoose.Schema.Types;
const cents = {
  type: Number,
  default: 0,
  validate: { validator: Number.isInteger, message: 'must be whole cents' },
};

// SI / PI / CN / DN lines. Amounts are computed by the server (services/money.js lineCalc).
const lineSchema = new mongoose.Schema(
  {
    itemId: { type: ObjectId, ref: 'Item', required: true },
    description: { type: String, default: '' },
    qty: { type: String, required: true }, // decimal string, up to 3 places
    rateCents: cents,
    discountPct: { type: String, default: '0' },
    vatPct: { type: String, default: '0' }, // copied from the item's tax when saved
    amountCents: cents,
    discountCents: cents,
    netCents: cents,
    vatCents: cents,
    totalCents: cents,
  },
  { _id: false },
);

const journalLineSchema = new mongoose.Schema(
  {
    accountId: { type: ObjectId, ref: 'Account', required: true },
    partyId: { type: ObjectId, ref: 'Party', default: null },
    debitCents: cents,
    creditCents: cents,
    memo: { type: String, default: '' },
  },
  { _id: false },
);

const allocationSchema = new mongoose.Schema(
  { invoiceId: { type: ObjectId, ref: 'Voucher', required: true }, amountCents: cents },
  { _id: false },
);

const voucherSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: 'Company', required: true },
    branchId: { type: ObjectId, ref: 'Branch', required: true },
    fyId: { type: ObjectId, ref: 'FinancialYear', required: true },
    type: { type: String, enum: VOUCHER_TYPE_CODES, required: true },
    number: { type: String, default: null }, // null until posted (SPEC.md §9.5)
    date: { type: Date, required: true }, // UTC midnight
    status: { type: String, enum: ['draft', 'posted', 'cancelled'], default: 'draft' },
    partyId: { type: ObjectId, ref: 'Party', default: null },
    currency: { type: String, default: 'AED' }, // [L3 · deferred] FX
    exchangeRate: { type: String, default: '1' }, // [L3 · deferred] FX
    narration: { type: String, default: '' },
    reference: { type: String, default: '' },

    lines: { type: [lineSchema], default: [] },
    journalLines: { type: [journalLineSchema], default: [] },
    cashBankAccountId: { type: ObjectId, ref: 'Account', default: null },
    amountCents: cents, // RV / PV
    discountAllowedCents: cents, // RV only
    allocations: { type: [allocationSchema], default: [] }, // L2: at most 1 (P4)

    totals: {
      amountCents: cents,
      discountCents: cents,
      netCents: cents,
      vatCents: cents,
      roundOffCents: cents,
      totalCents: cents,
    },
    paidCents: cents, // SI / PI: sum of linked receipts (P4)

    version: { type: Number, default: 1 },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    updatedBy: { type: ObjectId, ref: 'User', default: null },
    postedBy: { type: ObjectId, ref: 'User', default: null },
    postedAt: { type: Date, default: null },
    cancelledBy: { type: ObjectId, ref: 'User', default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: null },
  },
  { timestamps: true },
);

// No duplicate numbers within a counter scope; drafts (number null) are excluded.
voucherSchema.index(
  { companyId: 1, branchId: 1, type: 1, fyId: 1, number: 1 },
  { unique: true, partialFilterExpression: { number: { $type: 'string' } } },
);
voucherSchema.index({ companyId: 1, branchId: 1, date: -1, _id: -1 }); // console default sort
voucherSchema.index({ companyId: 1, branchId: 1, status: 1, type: 1, date: -1 }); // console filters
voucherSchema.index({ companyId: 1, branchId: 1, partyId: 1, type: 1, status: 1 }); // party filter, open invoices
voucherSchema.index({ 'allocations.invoiceId': 1 }); // linked-receipt check (P4)

export const Voucher = mongoose.model('Voucher', voucherSchema);
