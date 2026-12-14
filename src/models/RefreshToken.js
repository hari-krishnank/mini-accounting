import mongoose from 'mongoose';

// One row per issued refresh token. Only a hash of the token is stored.
// Tokens of one login share a `family`; reusing a rotated token revokes the whole family.
const refreshTokenSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, unique: true },
    family: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    replacedBy: { type: String, default: null }, // tokenHash of the next token in the family
    ip: String,
    userAgent: String,
  },
  { timestamps: true },
);

refreshTokenSchema.index({ family: 1 });
refreshTokenSchema.index({ userId: 1 });
// MongoDB deletes expired rows on its own.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema);
