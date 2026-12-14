import mongoose from 'mongoose';

const itemSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    name: { type: String, required: true, trim: true },
    sku: { type: String, trim: true, default: '' },
    priceCents: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'must be whole cents' },
    },
    taxId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tax', required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

itemSchema.index({ companyId: 1, name: 1 }, { unique: true });

export const Item = mongoose.model('Item', itemSchema);
