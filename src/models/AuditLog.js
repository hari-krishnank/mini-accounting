import mongoose from 'mongoose';
import { AppError } from '../utils/AppError.js';

const { ObjectId, Mixed } = mongoose.Schema.Types;

// Append-only (SPEC.md §5.2). Written in the same transaction as the change it records.
const auditLogSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: 'Company', required: true },
    branchId: { type: ObjectId, ref: 'Branch', default: null },
    userId: { type: ObjectId, ref: 'User', required: true },
    userName: { type: String, default: '' },
    action: { type: String, required: true }, // voucher.update, master.create, ...
    entity: { type: String, required: true }, // voucher, party, account, user, ...
    entityId: { type: String, required: true },
    entityLabel: { type: String, default: '' }, // voucher number or master name, for people
    before: { type: Mixed, default: null },
    after: { type: Mixed, default: null },
    diff: { type: [Mixed], default: [] },
    reason: { type: String, default: null },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

auditLogSchema.index({ companyId: 1, entity: 1, entityId: 1, createdAt: -1 }); // history of one record
auditLogSchema.index({ companyId: 1, createdAt: -1 }); // audit report [L3]

const immutable = () => {
  throw new AppError('AUDIT_IMMUTABLE', 403, 'Audit rows cannot be changed');
};
const blocked = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
];
blocked.forEach((op) => auditLogSchema.pre(op, { document: false, query: true }, immutable));
auditLogSchema.pre('deleteOne', { document: true, query: false }, immutable);
auditLogSchema.pre('save', function () {
  if (!this.isNew) immutable();
});

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
