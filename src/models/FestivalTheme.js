import mongoose from '../persistence/mongoose.js';

const schema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 120 },
  festival: { type: String, required: true, maxlength: 120 },
  greetingTitle: { type: String, default: '', maxlength: 150 },
  greetingDescription: { type: String, default: '', maxlength: 500 },
  platforms: { type: [String], default: [] },
  roles: { type: [String], default: [] },
  countries: { type: [String], default: [] },
  regions: { type: [String], default: [] },
  languages: { type: [String], default: [] },
  sections: { type: mongoose.Schema.Types.Mixed, default: {} },
  colors: { type: mongoose.Schema.Types.Mixed, default: {} },
  assets: { type: mongoose.Schema.Types.Mixed, default: {} },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  timezone: { type: String, default: 'Asia/Kolkata' },
  priority: { type: Number, default: 0 },
  status: { type: String, enum: ['draft', 'published', 'inactive'], default: 'draft' },
  version: { type: Number, default: 1 },
  publishedAt: { type: Date, default: null },
  createdBy: { type: String, default: '' },
  updatedBy: { type: String, default: '' },
}, { timestamps: true });

export default mongoose.models.FestivalTheme || mongoose.model('FestivalTheme', schema);
