import mongoose from 'mongoose';

const cents = { type: Number, validate: { validator: Number.isInteger, message: 'must be whole cents' } };

const partySchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    type: { type: String, enum: ['customer', 'supplier'], required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, trim: true, lowercase: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    trn: { type: String, trim: true, default: '' }, // tax registration number
    creditLimitCents: { ...cents, default: 0, min: 0 }, // 0 = no limit
    currency: { type: String, default: 'AED', uppercase: true }, // always AED for now; FX is L3
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

partySchema.index({ companyId: 1, type: 1, name: 1 }, { unique: true });

export const Party = mongoose.model('Party', partySchema);
