import 'dotenv/config';
import { Worker } from 'bullmq';
import { rm } from 'node:fs/promises';
import { connection } from '../lib/queue.js';
import { connectDB } from '../src/config/db.js';
import Deployment from '../src/model/Deployment.model.js';
import { projectDetector } from '../services/projectDetector.js';

await connectDB();

new Worker('deploy', async (job) => {
  const { id } = job.data;
  const d = await Deployment.findById(id);
  await Deployment.updateOne({ _id: id }, { status: 'building' });
  try {
    const r = await projectDetector(d.zipPath, d.projectPath);
    await Deployment.updateOne({ _id: id }, {
      status: 'running', url: r.url, hostPort: r.hostPort,
      containerId: r.containerId, imageName: r.imageName,
    });
  } catch (e) {
    await Deployment.updateOne({ _id: id }, { status: 'failed', error: e.message });
    await rm(d.projectPath, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    rm(d.zipPath, { force: true }).catch(() => {});
  }
}, { connection, concurrency: 2 });

  console.log('Worker ready');
  