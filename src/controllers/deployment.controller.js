import path from 'node:path';
import crypto from 'node:crypto';
import { rm } from 'node:fs/promises';
import Docker from 'dockerode';
import { PROJECTS_DIR } from '../config/config.js';
import Deployment from '../model/Deployment.model.js';
import { deployQueue } from '../../lib/queue.js';
import {
  DeploymentLimitError,
  DeploymentError,
  NotFoundError,
  UploadError,
  ValidationError,
} from '../error/App.error.js';

const docker = new Docker();
const MAX_ACTIVE = 3;

export async function ProjectController(req, res) {
  const uploadedFile = req.file || req.files?.project?.[0] || req.files?.file?.[0];
  if (!uploadedFile) throw new UploadError('Please upload a project ZIP file');

  const active = await Deployment.countDocuments({
    user: req.user.userId,
    status: { $in: ['queued', 'building', 'running'] },
  });
  if (active >= MAX_ACTIVE) {
    await rm(uploadedFile.path, { force: true }).catch(() => {});
    throw new DeploymentLimitError(MAX_ACTIVE);
  }

  try {
    const d = await Deployment.create({
      user: req.user.userId,
      zipPath: uploadedFile.path,
      projectPath: path.join(PROJECTS_DIR, crypto.randomUUID()),
    });
    await deployQueue.add('deploy', { id: d._id }, { attempts: 1, removeOnComplete: true, removeOnFail: 100 });
    return res.status(202).json({ success: true, id: d._id, status: 'queued' });
  } catch (error) {
    if (error instanceof DeploymentLimitError) throw error;
    throw new DeploymentError('Could not queue the deployment', error);
  }
}

export async function getDeployment(req, res) {
  if (!req.params.id.match(/^[a-f\d]{24}$/i)) {
    throw new ValidationError('Invalid deployment ID');
  }
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId })
    .select('status url error createdAt updatedAt');
  if (!d) throw new NotFoundError('Deployment');
  res.json({ success: true, data: d });
}

export async function listDeployments(req, res) {
  const list = await Deployment.find({ user: req.user.userId })
    .select('status url error createdAt')
    .sort('-createdAt')
    .limit(50);
  res.json({ success: true, data: list });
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
