import mongoose from 'mongoose';
import { PERMISSIONS } from '../constants/permissions.js';

const roleSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    name: { type: String, required: true, trim: true },
    permissions: {
      type: [{ type: String, enum: PERMISSIONS }],
      default: [],
    },
    isSystem: { type: Boolean, default: false }, // the 4 seeded roles
  },
  { timestamps: true },
);

roleSchema.index({ companyId: 1, name: 1 }, { unique: true });

export const Role = mongoose.model('Role', roleSchema);
