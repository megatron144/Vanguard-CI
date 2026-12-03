import mongoose from 'mongoose';

const findingSchema = new mongoose.Schema(
  {
    cwe: String,
    title: String,
    severity: { type: String, enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] },
    file: String,
    line: Number,
    snippet: String,
    source: { type: String, enum: ['static', 'llm'] },
    remediation: String,
    patch: String
  },
  { _id: false }
);

const stageSchema = new mongoose.Schema(
  {
    name: String,
    at: Date,
    ms: Number,
    detail: String
  },
  { _id: false }
);

const scanSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  source: { type: String, enum: ['webhook', 'manual', 'jenkins'], required: true },
  input: {
    type: { type: String, enum: ['snippet', 'diff', 'repo'], required: true },
    repoUrl: String,
    prRef: String,
    filename: String,
    sizeBytes: Number
  },
  diffHash: { type: String, required: true },
  status: {
    type: String,
    enum: ['queued', 'sandbox_init', 'static_cwe', 'llm_audit', 'completed', 'failed'],
    default: 'queued'
  },
  mode: {
    type: String,
    enum: ['deterministic', 'llm_assisted', 'deterministic_fallback', 'cache_hit'],
    default: 'deterministic'
  },
  model: { type: String, enum: ['flash', 'pro', null], default: null },
  severity: {
    type: String,
    enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'CLEAN'],
    default: 'CLEAN'
  },
  healthScore: { type: Number, default: 100 },
  findings: [findingSchema],
  stages: [stageSchema],
  cacheHit: { type: Boolean, default: false },
  fallbackReason: String,
  error: String,
  createdAt: { type: Date, default: Date.now },
  completedAt: Date
});

scanSchema.index({ tenantId: 1, createdAt: -1 });
scanSchema.index({ diffHash: 1 });

export const Scan = mongoose.models.Scan || mongoose.model('Scan', scanSchema);
