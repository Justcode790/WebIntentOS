import { Schema, model, models, type Model } from 'mongoose';

/** Atomic sequence source for the audit chain. */
const counterSchema = new Schema(
  { _id: { type: String, required: true }, value: { type: Number, required: true, default: 0 } },
  { collection: 'counters', versionKey: false },
);

export interface CounterDoc {
  _id: string;
  value: number;
}
export const Counter: Model<CounterDoc> =
  (models.Counter as Model<CounterDoc>) || model<CounterDoc>('Counter', counterSchema);
