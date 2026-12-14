import mongoose from 'mongoose';

const branchRoleSchema = new mongoose.Schema(
  {
    branchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Branch', required: true },
    roleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Role', required: true },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    isActive: { type: Boolean, default: true },
    // A user can have a different role in each branch (SPEC.md §8.2); at most one role per branch.
    branchRoles: {
      type: [branchRoleSchema],
      default: [],
      validate: {
        validator: (list) => new Set(list.map((br) => String(br.branchId))).size === list.length,
        message: 'A user can have only one role per branch',
      },
    },
  },
  { timestamps: true },
);

export const User = mongoose.model('User', userSchema);
