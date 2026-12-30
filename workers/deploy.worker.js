import 'dotenv/config';
import { Worker } from 'bullmq';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { connection, deployQueue, cleanupQueue } from '../lib/queue.js';
import { connectDB } from '../src/config/db.js';
import { PROJECTS_DIR, UPLOAD_DIR } from '../src/config/config.js';
import Deployment from '../src/model/Deployment.model.js';
import { projectDetector } from '../services/projectDetector.js';
import { reconcileDeployments } from '../services/reconciler.js';
import { cleanupDockerResources, imageNameFor } from '../services/deploymentCleanup.js';
import { assertEncryptionKey, decryptEnv, redactValues } from '../src/utils/secrets.js';
import { stripAnsi } from '../services/buildOutput.js';

const DEPLOY_CONCURRENCY = Number(process.env.DEPLOY_CONCURRENCY || 2);
const RECONCILE_INTERVAL_MS = Number(process.env.RECONCILE_INTERVAL_MS || 5 * 60 * 1000);

function isInside(baseDir, target) {
  const relative = path.relative(path.resolve(baseDir), path.resolve(target));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

async function removeProjectDir(projectPath, strict = false) {
  if (!projectPath || !isInside(PROJECTS_DIR, projectPath)) return;
  try {
    await rm(path.resolve(projectPath), { recursive: true, force: true });
  } catch (error) {
    if (strict) throw error;
  }
}

async function removeZip(zipPath, strict = false) {
  if (!zipPath || !isInside(UPLOAD_DIR, zipPath)) return;
  try {
    await rm(path.resolve(zipPath), { force: true });
  } catch (error) {
    if (strict) throw error;
  }
}

function formatDeploymentError(error, envEntries = []) {
  const secretValues = envEntries.map((entry) => entry.value).filter(Boolean);
  let message = stripAnsi(String(error?.message || error || 'Deployment failed'));
  message = redactValues(message, secretValues);
  message = message
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (message.length > 1500) message = `…${message.slice(-1499)}`;
  return message || 'Deployment failed';
}

try {
  assertEncryptionKey();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

await connectDB();

try {
  const summary = await reconcileDeployments();
  console.log('Startup reconciliation:', summary);
} catch (error) {
  console.error('Startup reconciliation failed:', error);
}

const deployWorker = new Worker('deploy', async (job) => {
  const id = job.data?.id;
  if (!id) throw new Error('Deployment job is missing an id');

  const deployment = await Deployment.findOneAndUpdate(
    { _id: id, status: 'queued' },
    { $set: { status: 'building' } },
    { new: true },
  ).select('+envSecret');

  if (!deployment) {
    // A job retried after a worker crash can find its deployment still marked
    // building. Fail it and clean up the interrupted attempt instead of
    // leaving it stuck until the next periodic reconciliation.
    const existing = await Deployment.findById(id).lean().catch(() => null);
    if (existing?.status === 'building') {
      const message = 'Build was interrupted because the worker stopped unexpectedly. Upload the project again.';
      const failed = await Deployment.updateOne(
        { _id: existing._id, status: 'building' },
        { $set: { status: 'failed', error: message } },
      ).catch(() => ({ modifiedCount: 0 }));
      if (failed.modifiedCount > 0) {
        console.warn(`Deployment ${id} was interrupted during a previous build; cleaning up`);
        await cleanupDockerResources(String(existing._id), {
          containerId: existing.containerId,
          imageName: existing.imageName || imageNameFor(String(existing._id)),
          networkName: existing.networkName,
        }).catch((error) => console.error(`Cleanup after interrupted build failed for ${id}: ${error.message}`));
        await removeProjectDir(existing.projectPath);
        await removeZip(existing.zipPath);
      }
    }
    // Otherwise deleted, already processed, or failed by reconciliation.
    return;
  }

  let envEntries = [];
  try {
    envEntries = deployment.envSecret ? decryptEnv(deployment.envSecret) : [];
    const runtimeEnv = envEntries.map(({ key, value }) => ({ key, value }));
    const buildEnv = envEntries.filter((entry) => entry.build).map(({ key, value }) => ({ key, value }));

    const result = await projectDetector(deployment.zipPath, deployment.projectPath, deployment.siteName, {
      deploymentId: String(deployment._id),
      rootDir: deployment.rootDir,
      port: deployment.port,
      healthPath: deployment.healthPath,
      installCommand: deployment.installCommand,
      buildCommand: deployment.buildCommand,
      startCommand: deployment.startCommand,
      env: runtimeEnv,
      buildEnv,
      onStarted: async ({ containerId, imageName, networkName }) => {
        const checkpoint = await Deployment.updateOne(
          { _id: deployment._id, status: 'building' },
          { $set: { containerId, imageName, networkName } },
        );
        if (checkpoint.matchedCount === 0) {
          throw new Error('Deployment was removed while starting');
        }
      },
    });

    const updated = await Deployment.findOneAndUpdate(
      { _id: deployment._id, status: 'building' },
      {
        $set: {
          status: 'running',
          url: result.url,
          containerId: result.containerId,
          imageName: result.imageName,
          networkName: result.networkName,
          builder: result.builder,
        },
        $unset: { error: '' },
      },
      { new: true },
    );

    if (!updated) {
      console.warn(`Deployment ${id} was removed while starting; cleaning up resources`);
      await cleanupDockerResources(String(deployment._id), {
        containerId: result.containerId,
        imageName: result.imageName,
        networkName: result.networkName,
      }).catch(() => {});
      await removeProjectDir(deployment.projectPath);
      await removeZip(deployment.zipPath);
      return;
    }
  } catch (error) {
    const message = formatDeploymentError(error, envEntries);
    console.error(`Deployment ${id} failed: ${message}`);
    await Deployment.updateOne(
      { _id: deployment._id, status: { $in: ['building', 'queued'] } },
      { $set: { status: 'failed', error: message } },
    ).catch(() => {});
    await cleanupDockerResources(String(deployment._id), {
      containerId: deployment.containerId,
      imageName: deployment.imageName || imageNameFor(String(deployment._id)),
      networkName: deployment.networkName,
    }).catch((cleanupError) => console.error(`Cleanup after failure failed for ${id}: ${cleanupError.message}`));
    await removeProjectDir(deployment.projectPath);
    // Throw a sanitized error so BullMQ does not retain raw secrets in job errors.
    throw new Error(message);
  } finally {
    await removeZip(deployment.zipPath);
  }
}, { connection, concurrency: DEPLOY_CONCURRENCY });

deployWorker.on('error', (error) => {
  console.error('Deploy worker error:', error);
});

deployWorker.on('failed', async (job, error) => {
  try {
    const id = job?.data?.id;
    if (!id) return;
    const message = /stalled/i.test(String(error?.message || ''))
      ? 'Build was interrupted because the worker stopped unexpectedly. Upload the project again.'
      : formatDeploymentError(error, []);
    const result = await Deployment.updateOne(
      { _id: id, status: { $in: ['queued', 'building'] } },
      { $set: { status: 'failed', error: message } },
    );
    if (result.modifiedCount === 0) return;
    const deployment = await Deployment.findById(id).lean();
    await cleanupDockerResources(String(id), {
      containerId: deployment?.containerId,
      imageName: deployment?.imageName || imageNameFor(String(id)),
      networkName: deployment?.networkName,
    }).catch(() => {});
    if (deployment) {
      await removeProjectDir(deployment.projectPath);
      await removeZip(deployment.zipPath);
    }
  } catch (handlerError) {
    console.error('Failed-job handler error:', handlerError);
  }
});

const cleanupWorker = new Worker('cleanup', async (job) => {
  const data = job.data || {};
  if (!data.deploymentId) return;
  const errors = [];
  try {
    await cleanupDockerResources(String(data.deploymentId), {
      containerId: data.containerId,
      imageName: data.imageName,
      networkName: data.networkName,
    }, { strict: true });
  } catch (error) {
    errors.push(error.message);
  }
  try {
    await removeProjectDir(data.projectPath, true);
  } catch (error) {
    errors.push(`project directory: ${error.message}`);
  }
  try {
    await removeZip(data.zipPath, true);
  } catch (error) {
    errors.push(`uploaded archive: ${error.message}`);
  }
  if (errors.length) throw new Error(errors.join('; '));
}, { connection, concurrency: 2 });

cleanupWorker.on('error', (error) => {
  console.error('Cleanup worker error:', error);
});

const reconcileTimer = setInterval(() => {
  reconcileDeployments().catch((error) => console.error('Periodic reconciliation failed:', error));
}, RECONCILE_INTERVAL_MS);
reconcileTimer.unref?.();

console.log('Worker ready');

let shuttingDown = false;
const shutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received; closing workers`);
  clearInterval(reconcileTimer);
  await Promise.allSettled([deployWorker.close(), cleanupWorker.close()]);
  await Promise.allSettled([deployQueue.close(), cleanupQueue.close()]);
  await connection.quit().catch(() => {});
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
