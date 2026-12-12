import mongoose from '../../persistence/mongoose.js';

const schema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  fullName: { type: String, required: true, trim: true, maxlength: 150 },
}, { timestamps: true });

export default mongoose.models.AdminProfile || mongoose.model('AdminProfile', schema);
