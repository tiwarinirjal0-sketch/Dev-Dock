import path from 'node:path';
import crypto from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import { PROJECTS_DIR } from '../config/config.js';
import Deployment from '../model/Deployment.model.js';
import { deployQueue, cleanupQueue } from '../../lib/queue.js';
import AppError, {
  DeploymentLimitError,
  DeploymentError,
  ConflictError,
  NotFoundError,
  UploadError,
  ValidationError,
} from '../error/App.error.js';
import { normalizeSiteName } from '../utils/siteName.js';
import { parseDeploymentOptions } from '../utils/deploymentOptions.js';
import { encryptEnv } from '../utils/secrets.js';

const MAX_ACTIVE = 3;
const ACTIVE_STATUSES = ['queued', 'building', 'running'];
const DEPLOYMENT_PUBLIC_FIELDS = [
  'siteName', 'status', 'url', 'error', 'builder', 'port', 'rootDir',
  'installCommand', 'buildCommand', 'startCommand', 'healthPath', 'envKeys',
  'createdAt', 'updatedAt',
].join(' ');

async function hasZipSignature(filePath) {
  const signature = Buffer.alloc(4);
  const handle = await open(filePath, 'r');
  try {
    await handle.read(signature, 0, signature.length, 0);
  } finally {
    await handle.close();
  }
  return [0x04034b50, 0x06054b50, 0x08074b50].includes(signature.readUInt32LE(0));
}

export async function ProjectController(req, res) {
  const uploadedFile = req.file || req.files?.project?.[0] || req.files?.file?.[0];
  if (!uploadedFile) throw new UploadError('Please upload a project ZIP file');

  const cleanupUpload = async () => {
    await rm(uploadedFile.path, { force: true }).catch(() => {});
  };

  let deployment = null;
  try {
    const siteName = normalizeSiteName(req.body?.siteName);
    if (await Deployment.exists({ siteName })) {
      throw new ConflictError('That site name is already in use', { field: 'siteName' });
    }

    let validZip = false;
    try {
      validZip = await hasZipSignature(uploadedFile.path);
    } catch {
      throw new UploadError('Could not read the uploaded ZIP archive');
    }
    if (!validZip) throw new UploadError('The uploaded file is not a valid ZIP archive');

    const options = parseDeploymentOptions(req.body);
    const envSecret = options.envEntries.length ? encryptEnv(options.envEntries) : null;

    const active = await Deployment.countDocuments({
      user: req.user.userId,
      status: { $in: ACTIVE_STATUSES },
    });
    if (active >= MAX_ACTIVE) throw new DeploymentLimitError(MAX_ACTIVE);

    deployment = await Deployment.create({
      user: req.user.userId,
      siteName,
      zipPath: uploadedFile.path,
      projectPath: path.join(PROJECTS_DIR, crypto.randomUUID()),
      rootDir: options.rootDir || undefined,
      port: options.port,
      healthPath: options.healthPath,
      installCommand: options.installCommand,
      buildCommand: options.buildCommand,
      startCommand: options.startCommand,
      envKeys: options.envEntries.map((entry) => entry.key),
      envSecret,
    });

    // Strict ordering check: the oldest MAX_ACTIVE active rows (by insertion order) survive.
    const orderedActive = await Deployment.countDocuments({
      user: req.user.userId,
      status: { $in: ACTIVE_STATUSES },
      $or: [
        { createdAt: { $lt: deployment.createdAt } },
        { createdAt: deployment.createdAt, _id: { $lte: deployment._id } },
      ],
    });
    if (orderedActive > MAX_ACTIVE) throw new DeploymentLimitError(MAX_ACTIVE);

    await deployQueue.add('deploy', { id: deployment._id }, {
      jobId: String(deployment._id),
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: 100,
    });

    return res.status(202).json({ success: true, id: deployment._id, siteName, status: 'queued' });
  } catch (error) {
    if (deployment) {
      await Deployment.deleteOne({ _id: deployment._id }).catch(() => {});
    }
    await cleanupUpload();
    if (error?.code === 11000) {
      throw new ConflictError('That site name is already in use', { field: 'siteName' });
    }
    if (error instanceof AppError) throw error;
    throw new DeploymentError('Could not queue the deployment', error);
  }
}

export async function getDeployment(req, res) {
  if (!req.params.id.match(/^[a-f\d]{24}$/i)) {
    throw new ValidationError('Invalid deployment ID');
  }
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId })
    .select(DEPLOYMENT_PUBLIC_FIELDS);
  if (!d) throw new NotFoundError('Deployment');
  res.json({ success: true, data: d.toObject() });
}

export async function listDeployments(req, res) {
  const list = await Deployment.find({ user: req.user.userId })
    .select(DEPLOYMENT_PUBLIC_FIELDS)
    .sort('-createdAt')
    .limit(50);
  res.json({ success: true, data: list.map((deployment) => deployment.toObject()) });
}

export async function deleteDeployment(req, res) {
  if (!req.params.id.match(/^[a-f\d]{24}$/i)) {
    throw new ValidationError('Invalid deployment ID');
  }
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId });
  if (!d) throw new NotFoundError('Deployment');

  const job = await deployQueue.getJob(String(d._id)).catch(() => null);
  if (job) {
    const state = await job.getState().catch(() => null);
    if (state && ['waiting', 'delayed', 'prioritized', 'paused'].includes(state)) {
      await job.remove().catch(() => {});
    }
  }

  const cleanupData = {
    deploymentId: String(d._id),
    containerId: d.containerId,
    imageName: d.imageName,
    networkName: d.networkName,
    projectPath: d.projectPath,
    zipPath: d.zipPath,
  };

  await d.deleteOne();

  try {
    await cleanupQueue.add('cleanup', cleanupData, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: 50,
    });
  } catch (error) {
    console.error(`Could not queue cleanup for deployment ${cleanupData.deploymentId}:`, error.message);
    if (d.projectPath) await rm(d.projectPath, { recursive: true, force: true }).catch(() => {});
    if (d.zipPath) await rm(d.zipPath, { force: true }).catch(() => {});
  }

  res.json({ success: true, deleted: true });
}
