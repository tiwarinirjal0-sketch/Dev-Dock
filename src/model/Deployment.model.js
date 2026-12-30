import mongoose from 'mongoose';

const EnvSecretSchema = new mongoose.Schema({
  iv: { type: String, required: true },
  tag: { type: String, required: true },
  data: { type: String, required: true },
  alg: { type: String, default: 'aes-256-gcm' },
}, { _id: false });

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  siteName: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
  status: { type: String, enum: ['queued', 'building', 'running', 'failed'], default: 'queued', index: true },
  zipPath: String,
  projectPath: String,
  url: String,
  containerId: String,
  imageName: String,
  networkName: String,
  builder: String,
  error: String,

  rootDir: String,
  port: Number,
  healthPath: { type: String, default: '/' },
  installCommand: String,
  buildCommand: String,
  startCommand: String,
  envKeys: { type: [String], default: [] },
  envSecret: { type: EnvSecretSchema, select: false },
}, { timestamps: true });

schema.index({ user: 1, status: 1, createdAt: 1 });

export default mongoose.model('Deployment', schema);
