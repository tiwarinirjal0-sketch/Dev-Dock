import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['queued','building','running','failed'], default: 'queued', index: true },
  zipPath: String,
  projectPath: String,
  url: String,
  hostPort: Number,
  containerId: String,
  imageName: String,
  error: String,
}, { timestamps: true });

export default mongoose.model('Deployment', schema);