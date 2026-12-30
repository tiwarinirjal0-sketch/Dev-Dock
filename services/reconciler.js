import Docker from 'dockerode';
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import Deployment from '../src/model/Deployment.model.js';
import { PROJECTS_DIR } from '../src/config/config.js';
import { deployQueue } from '../lib/queue.js';
import {
  cleanupDockerResources,
  imageNameFor,
  MANAGED_LABEL,
  DEPLOYMENT_LABEL,
  DEPLOYMENT_NETWORK_PREFIX,
} from './deploymentCleanup.js';

const docker = new Docker();
const ACTIVE_STATUSES = ['queued', 'building', 'running'];
const STALE_BUILD_MS = Number(process.env.STALE_BUILD_MS || 20 * 60 * 1000);
const ORPHAN_DIR_AGE_MS = 10 * 60 * 1000;
const LIVE_JOB_STATES = new Set(['active', 'waiting', 'delayed', 'prioritized', 'paused', 'waiting-children']);

async function removeDirectory(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return;
  const resolved = path.resolve(dirPath);
  if (resolved === path.parse(resolved).root) return;
  await rm(resolved, { recursive: true, force: true }).catch(() => {});
}

async function failDeployment(deployment, message, logger) {
  const id = String(deployment._id);
  await Deployment.updateOne(
    { _id: deployment._id, status: { $in: ACTIVE_STATUSES } },
    { $set: { status: 'failed', error: message } },
  ).catch((error) => logger.warn(`Reconciler: could not update deployment ${id}: ${error.message}`));

  await cleanupDockerResources(id, {
    containerId: deployment.containerId,
    imageName: deployment.imageName || imageNameFor(id),
    networkName: deployment.networkName,
  }).catch((error) => logger.warn(`Reconciler: cleanup failed for ${id}: ${error.message}`));

  await Promise.allSettled([
    removeDirectory(deployment.projectPath),
    removeDirectory(deployment.zipPath),
  ]);
}

async function enqueueDeployment(deployment, queue, logger) {
  const id = String(deployment._id);
  try {
    await queue.add('deploy', { id }, {
      jobId: id,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 100,
    });
    logger.log(`Reconciler: re-enqueued queued deployment ${id}`);
    return true;
  } catch (error) {
    logger.warn(`Reconciler: could not re-enqueue ${id}: ${error.message}`);
    return false;
  }
}

async function discardAndRemove(job) {
  if (!job) return;
  try {
    await job.discard?.();
  } catch { /* ignore */ }
  try {
    await job.remove?.();
  } catch { /* ignore */ }
}

async function fileExists(filePath) {
  if (!filePath) return false;
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

async function reconcileDeploymentsInternal({ queue, logger }) {
  const now = Date.now();
  const deployments = await Deployment.find({ status: { $in: ACTIVE_STATUSES } }).lean();
  const summary = { checked: deployments.length, failed: 0, requeued: 0 };

  for (const deployment of deployments) {
    const id = String(deployment._id);

    if (deployment.status === 'running') {
      let healthy = false;
      let reason = 'Deployment container no longer exists';
      if (deployment.containerId) {
        try {
          const info = await docker.getContainer(deployment.containerId).inspect();
          if (info.State?.Running) healthy = true;
          else reason = `Deployment container is not running (${info.State?.Status || 'stopped'})`;
        } catch {
          healthy = false;
        }
      } else {
        reason = 'Deployment is missing its container reference';
      }
      if (!healthy) {
        logger.warn(`Reconciler: deployment ${id} unhealthy: ${reason}`);
        await failDeployment(deployment, reason, logger);
        summary.failed += 1;
      }
      continue;
    }

    let job = null;
    let state = null;
    try {
      job = await queue.getJob(id);
      if (job) state = await job.getState();
    } catch (error) {
      logger.warn(`Reconciler: could not inspect job ${id}: ${error.message}`);
    }

    const age = now - new Date(deployment.updatedAt || deployment.createdAt).getTime();
    const liveJob = state && LIVE_JOB_STATES.has(state);

    if (liveJob) {
      if (deployment.status === 'building' && age > STALE_BUILD_MS) {
        logger.warn(`Reconciler: build for ${id} is stale`);
        await discardAndRemove(job);
        await failDeployment(deployment, 'Build was interrupted and did not finish. Upload the project again.', logger);
        summary.failed += 1;
      }
      continue;
    }

    if (deployment.status === 'building') {
      await discardAndRemove(job);
      await failDeployment(deployment, 'Build was interrupted and did not finish. Upload the project again.', logger);
      summary.failed += 1;
      continue;
    }

    // Status is queued but there is no live job (job finished, failed, or was lost).
    if (await fileExists(deployment.zipPath)) {
      if (job) {
        try {
          await job.remove();
        } catch (error) {
          logger.warn(`Reconciler: could not remove finished job ${id} before requeueing: ${error.message}`);
          continue;
        }
      }
      const added = await enqueueDeployment(deployment, queue, logger);
      if (added) summary.requeued += 1;
      else {
        await failDeployment(deployment, 'Deployment could not be queued. Upload the project again.', logger);
        summary.failed += 1;
      }
    } else {
      await failDeployment(deployment, 'The uploaded archive is no longer available. Upload the project again.', logger);
      summary.failed += 1;
    }
  }

  await cleanupOrphans(logger);
  return summary;
}

async function cleanupOrphans(logger) {
  const active = await Deployment.find({ status: { $in: ACTIVE_STATUSES } }).select('_id').lean();
  const activeIds = new Set(active.map((doc) => String(doc._id)));
  const activeCache = new Map();

  // Re-check non-snapshot ids so a deployment created while cleanup is running
  // is never mistaken for an orphan. On lookup failure, keep the resource.
  async function isActive(deploymentId) {
    const id = String(deploymentId || '').toLowerCase();
    if (!id) return false;
    if (activeIds.has(id)) return true;
    if (activeCache.has(id)) return activeCache.get(id);
    let keep = true;
    try {
      keep = Boolean(await Deployment.exists({ _id: id, status: { $in: ACTIVE_STATUSES } }));
    } catch (error) {
      logger.warn(`Reconciler: could not verify deployment ${id}: ${error.message}`);
    }
    activeCache.set(id, keep);
    return keep;
  }

  try {
    const containers = await docker.listContainers({
      all: true,
      filters: { label: [`${MANAGED_LABEL}=true`] },
    });
    for (const container of containers) {
      const deploymentId = container.Labels?.[DEPLOYMENT_LABEL];
      if (!deploymentId || await isActive(deploymentId)) continue;
      await docker.getContainer(container.Id).remove({ force: true, v: true }).catch(() => {});
    }
  } catch (error) {
    logger.warn(`Reconciler: container orphan cleanup skipped: ${error.message}`);
  }

  try {
    const networks = await docker.listNetworks({ filters: { label: [`${MANAGED_LABEL}=true`] } });
    for (const networkInfo of networks) {
      if (!networkInfo.Name?.startsWith(DEPLOYMENT_NETWORK_PREFIX)) continue;
      const deploymentId = networkInfo.Name.slice(DEPLOYMENT_NETWORK_PREFIX.length);
      if (await isActive(deploymentId)) continue;
      const network = docker.getNetwork(networkInfo.Name);
      const info = await network.inspect().catch(() => null);
      for (const containerId of Object.keys(info?.Containers || {})) {
        await network.disconnect({ Container: containerId, Force: true }).catch(() => {});
      }
      await network.remove().catch(() => {});
    }
  } catch (error) {
    logger.warn(`Reconciler: network orphan cleanup skipped: ${error.message}`);
  }

  try {
    const images = await docker.listImages();
    const removable = new Map();
    for (const image of images) {
      for (const tag of image.RepoTags || []) {
        const match = /^devdock-([a-f0-9]{24}|[a-f0-9-]{36})(?::|$)/i.exec(tag);
        if (!match) continue;
        const deploymentId = match[1].toLowerCase();
        if (!await isActive(deploymentId)) removable.set(image.Id, image);
      }
    }
    for (const image of removable.values()) {
      await docker.getImage(image.Id).remove({ force: true }).catch(() => {});
    }
  } catch (error) {
    logger.warn(`Reconciler: image orphan cleanup skipped: ${error.message}`);
  }

  try {
    const entries = await readdir(PROJECTS_DIR, { withFileTypes: true });
    const activeWithPaths = await Deployment.find({ status: { $in: ACTIVE_STATUSES } }).select('projectPath').lean();
    const activePaths = new Set(activeWithPaths.map((doc) => path.resolve(doc.projectPath || '')));
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.resolve(PROJECTS_DIR, entry.name);
      if (activePaths.has(fullPath)) continue;
      const info = await stat(fullPath).catch(() => null);
      if (!info || now - info.mtimeMs < ORPHAN_DIR_AGE_MS) continue;
      await rm(fullPath, { recursive: true, force: true }).catch(() => {});
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') logger.warn(`Reconciler: project directory cleanup skipped: ${error.message}`);
  }
}

export async function reconcileDeployments({ queue = deployQueue, logger = console } = {}) {
  return reconcileDeploymentsInternal({ queue, logger });
}
