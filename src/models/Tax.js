import mongoose from 'mongoose';

const taxSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    name: { type: String, required: true, trim: true },
    ratePct: { type: String, required: true, match: /^\d{1,3}(\.\d{1,2})?$/ }, // decimal string: '5', '0'
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

taxSchema.index({ companyId: 1, name: 1 }, { unique: true });

export const Tax = mongoose.model('Tax', taxSchema);
