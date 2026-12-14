import mongoose from 'mongoose';
import { ACCOUNT_GROUPS } from '../constants/systemAccounts.js';

const accountSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    code: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    group: { type: String, enum: ACCOUNT_GROUPS, required: true },
    systemKey: { type: String, default: null }, // CASH, BANK, CUSTOMERS, … (posting rules use it)
    isSystem: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

accountSchema.index({ companyId: 1, code: 1 }, { unique: true });
accountSchema.index(
  { companyId: 1, systemKey: 1 },
  { unique: true, partialFilterExpression: { systemKey: { $type: 'string' } } },
);

export const Account = mongoose.model('Account', accountSchema);
