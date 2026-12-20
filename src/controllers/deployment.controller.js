import path from 'node:path';
import crypto from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import Docker from 'dockerode';
import { PROJECTS_DIR } from '../config/config.js';
import Deployment from '../model/Deployment.model.js';
import { deployQueue } from '../../lib/queue.js';
import {
  DeploymentLimitError,
  DeploymentError,
  ConflictError,
  NotFoundError,
  UploadError,
  ValidationError,
} from '../error/App.error.js';
import { normalizeSiteName } from '../utils/siteName.js';

const docker = new Docker();
const MAX_ACTIVE = 3;

export async function ProjectController(req, res) {
  const uploadedFile = req.file || req.files?.project?.[0] || req.files?.file?.[0];
  if (!uploadedFile) throw new UploadError('Please upload a project ZIP file');

  let siteName;
  try {
    siteName = normalizeSiteName(req.body?.siteName);
    if (await Deployment.exists({ siteName })) {
      throw new ConflictError('That site name is already in use', { field: 'siteName' });
    }
  } catch (error) {
    await rm(uploadedFile.path, { force: true }).catch(() => {});
    throw error;
  }

  const signature = Buffer.alloc(4);
  let validZip = false;
  try {
    const fileHandle = await open(uploadedFile.path, 'r');
    try {
      await fileHandle.read(signature, 0, signature.length, 0);
    } finally {
      await fileHandle.close();
    }
    const zipSignatures = [0x04034b50, 0x06054b50, 0x08074b50];
    validZip = zipSignatures.includes(signature.readUInt32LE(0));
  } catch {
    await rm(uploadedFile.path, { force: true });
    throw new UploadError('Could not read the uploaded ZIP archive');
  }
  if (!validZip) {
    await rm(uploadedFile.path, { force: true });
    throw new UploadError('The uploaded file is not a valid ZIP archive');
  }

  const active = await Deployment.countDocuments({
    user: req.user.userId,
    status: { $in: ['queued', 'building', 'running'] },
  });
  if (active >= MAX_ACTIVE) {
    await rm(uploadedFile.path, { force: true }).catch(() => {});
    throw new DeploymentLimitError(MAX_ACTIVE);
  }

  let deployment;
  try {
    deployment = await Deployment.create({
      user: req.user.userId,
      siteName,
      zipPath: uploadedFile.path,
      projectPath: path.join(PROJECTS_DIR, crypto.randomUUID()),
    });
    await deployQueue.add('deploy', { id: deployment._id }, { attempts: 1, removeOnComplete: true, removeOnFail: 100 });
    return res.status(202).json({ success: true, id: deployment._id, siteName, status: 'queued' });
  } catch (error) {
    if (deployment) await deployment.deleteOne().catch(() => {});
    await rm(uploadedFile.path, { force: true }).catch(() => {});
    if (error?.code === 11000) {
      throw new ConflictError('That site name is already in use', { field: 'siteName' });
    }
    if (error instanceof DeploymentLimitError || error instanceof ConflictError) throw error;
    throw new DeploymentError('Could not queue the deployment', error);
  }
}

export async function getDeployment(req, res) {
  if (!req.params.id.match(/^[a-f\d]{24}$/i)) {
    throw new ValidationError('Invalid deployment ID');
  }
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId })
    .select('siteName status url error createdAt updatedAt');
  if (!d) throw new NotFoundError('Deployment');
  const data = d.toObject();
  if (data.status === 'failed') data.error = 'Deployment failed. Check the project archive and try again.';
  res.json({ success: true, data });
}

export async function listDeployments(req, res) {
  const list = await Deployment.find({ user: req.user.userId })
    .select('siteName status url error createdAt updatedAt')
    .sort('-createdAt')
    .limit(50);
  const data = list.map((deployment) => {
    const item = deployment.toObject();
    if (item.status === 'failed') item.error = 'Deployment failed. Check the project archive and try again.';
    return item;
  });
  res.json({ success: true, data });
}

export async function deleteDeployment(req, res) {
  if (!req.params.id.match(/^[a-f\d]{24}$/i)) {
    throw new ValidationError('Invalid deployment ID');
  }
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId });
  if (!d) throw new NotFoundError('Deployment');

  if (d.containerId) await docker.getContainer(d.containerId).remove({ force: true }).catch(() => {});
  if (d.imageName) await docker.getImage(d.imageName).remove({ force: true }).catch(() => {});
  await rm(d.projectPath, { recursive: true, force: true }).catch(() => {});
  await d.deleteOne();

  res.json({ success: true, deleted: true });
}
