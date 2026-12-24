import mongoose from '../../persistence/mongoose.js';

const schema = new mongoose.Schema({
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['queued', 'processing', 'completed', 'failed'], default: 'queued', index: true },
  deliveredCount: { type: Number, default: 0 },
  failedCount: { type: Number, default: 0 },
  error: { type: String, default: null },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
  createdBy: { type: String, default: '' },
}, { timestamps: true });

schema.index({ status: 1, createdAt: 1 });
export default mongoose.models.PromotionJob || mongoose.model('PromotionJob', schema);
