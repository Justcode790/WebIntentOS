import { Schema, Types, model, models, type Model, type InferSchemaType } from 'mongoose';

const productSchema = new Schema(
  {
    sku: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    // No field-level text index here: the compound text index below covers
    // `name`, and MongoDB permits only one text index per collection.
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, index: true },
    brand: { type: String, required: true, index: true },
    price: { type: Number, required: true, min: 0 },
    costPrice: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    rating: { type: Number, required: true, min: 0, max: 5 },
    ratingCount: { type: Number, required: true, min: 0, default: 0 },
    stock: { type: Number, required: true, min: 0, default: 0, index: true },
    reorderLevel: { type: Number, required: true, min: 0, default: 10 },
    warehouse: { type: String, required: true, default: 'BLR-1' },
    active: { type: Boolean, default: true, index: true },
    attributes: { type: Map, of: String, default: {} },
    unitsSold30d: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, collection: 'products' },
);

productSchema.index({ category: 1, price: 1 });
productSchema.index({ name: 'text', brand: 'text', sku: 'text' });

export type ProductDoc = InferSchemaType<typeof productSchema> & { _id: Types.ObjectId };
export const Product: Model<ProductDoc> =
  (models.Product as Model<ProductDoc>) || model<ProductDoc>('Product', productSchema);
