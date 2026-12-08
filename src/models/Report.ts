import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';

const reportSchema = new Schema(
  {
    reportCode: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    kind: {
      type: String,
      enum: ['sales_summary', 'failed_payments', 'inventory_health', 'refund_activity'],
      required: true,
      index: true,
    },
    periodFrom: { type: Date, required: true },
    periodTo: { type: Date, required: true },
    periodLabel: { type: String, required: true },
    generatedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    workflowId: { type: Schema.Types.ObjectId, ref: 'Workflow' },
    /** Aggregated figures. No per-customer rows are persisted. */
    metrics: { type: Schema.Types.Mixed, required: true },
    series: { type: [Schema.Types.Mixed], default: [] },
    rowCount: { type: Number, default: 0 },
    exportedAt: { type: Date, default: null },
    exportFormat: { type: String, enum: ['csv', 'json', null], default: null },
  },
  { timestamps: true, collection: 'reports' },
);

export type ReportDoc = InferSchemaType<typeof reportSchema> & { _id: Types.ObjectId };
export const Report: Model<ReportDoc> =
  (models.Report as Model<ReportDoc>) || model<ReportDoc>('Report', reportSchema);
