import mongoose from 'mongoose';

const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    baseCurrency: { type: String, required: true, default: 'AED', uppercase: true },
    settings: {
      totalRounding: { type: String, enum: ['none', '0.05', '1.00'], default: 'none' },
      creditLimitMode: { type: String, enum: ['block', 'warn'], default: 'block' },
      makerChecker: { type: Boolean, default: false },
    },
  },
  { timestamps: true },
);

export const Company = mongoose.model('Company', companySchema);
