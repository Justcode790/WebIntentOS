import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';
import { ROLES } from '@/types/domain';

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true },
    /** bcrypt hash. Never selected by default. */
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true, index: true },
    /** ABAC attributes consumed by the permission engine. */
    refundLimit: { type: Number, required: true, default: 0, min: 0 },
    canApproveOwnRequests: { type: Boolean, required: true, default: false },
    region: { type: String, default: 'IN' },
    active: { type: Boolean, default: true, index: true },
    lastLoginAt: { type: Date },
  },
  { timestamps: true, collection: 'users' },
);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };
export const User: Model<UserDoc> =
  (models.User as Model<UserDoc>) || model<UserDoc>('User', userSchema);
