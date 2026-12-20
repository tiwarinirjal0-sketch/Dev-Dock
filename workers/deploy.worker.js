import 'dotenv/config';
import { Worker } from 'bullmq';
import { rm } from 'node:fs/promises';
import { connection } from '../lib/queue.js';
import { connectDB } from '../src/config/db.js';
import Deployment from '../src/model/Deployment.model.js';
import { projectDetector } from '../services/projectDetector.js';

await connectDB();

const worker = new Worker('deploy', async (job) => {
  const { id } = job.data;
  const d = await Deployment.findById(id);
  if (!d) {
    console.error(`Deployment ${id} no longer exists; skipping job`);
    return;
  }
  await Deployment.updateOne({ _id: id }, { status: 'building' });
  try {
    const r = await projectDetector(d.zipPath, d.projectPath, d.siteName);
    await Deployment.updateOne({ _id: id }, {
      status: 'running', url: r.url, hostPort: r.hostPort,
      containerId: r.containerId, imageName: r.imageName,
    });
  } catch (e) {
    console.error(`Deployment ${id} failed`, e);
    await Deployment.updateOne({ _id: id }, {
      status: 'failed',
      error: 'Deployment failed. Check the project archive and try again.',
    });
    await rm(d.projectPath, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    rm(d.zipPath, { force: true }).catch(() => {});
  }
}, { connection, concurrency: 2 });

console.log('Worker ready');

const shutdown = async (signal) => {
  console.log(`${signal} received; closing worker`);
  await worker.close();
  await connection.quit();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
