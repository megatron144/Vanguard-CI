import mongoose from 'mongoose';

const tenantSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  apiKeyHash: { type: String, required: true },
  webhookSecret: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

export const Tenant = mongoose.models.Tenant || mongoose.model('Tenant', tenantSchema);
