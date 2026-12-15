import path from 'node:path';
import crypto from 'node:crypto';
import { rm } from 'node:fs/promises';
import Docker from 'dockerode';
import { PROJECTS_DIR } from '../config/config.js';
import Deployment from '../model/Deployment.model.js';
import { deployQueue } from '../../lib/queue.js';

const docker = new Docker();
const MAX_ACTIVE = 3;

export async function ProjectController(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Please upload a file' });
  try {
    const active = await Deployment.countDocuments({
      user: req.user.userId,
      status: { $in: ['queued', 'building', 'running'] },
    });
    if (active >= MAX_ACTIVE) {
      await rm(req.file.path, { force: true }).catch(() => {});
      return res.status(429).json({ error: `Limit reached: ${MAX_ACTIVE} active deployments. Delete one first.` });
    }

    const d = await Deployment.create({
      user: req.user.userId,
      zipPath: req.file.path,
      projectPath: path.join(PROJECTS_DIR, crypto.randomUUID()),
    });
    await deployQueue.add('deploy', { id: d._id }, { attempts: 1, removeOnComplete: true, removeOnFail: 100 });
    return res.status(202).json({ id: d._id, status: 'queued' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Could not queue deployment' });
  }
}

export async function getDeployment(req, res) {
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId })
    .select('status url error createdAt updatedAt');
  if (!d) return res.status(404).json({ error: 'Not found' });
  res.json(d);
}

export async function listDeployments(req, res) {
  const list = await Deployment.find({ user: req.user.userId })
    .select('status url error createdAt')
    .sort('-createdAt')
    .limit(50);
  res.json(list);
}

export async function deleteDeployment(req, res) {
  const d = await Deployment.findOne({ _id: req.params.id, user: req.user.userId });
  if (!d) return res.status(404).json({ error: 'Not found' });

  if (d.containerId) await docker.getContainer(d.containerId).remove({ force: true }).catch(() => {});
  if (d.imageName) await docker.getImage(d.imageName).remove({ force: true }).catch(() => {});
  await rm(d.projectPath, { recursive: true, force: true }).catch(() => {});
  await d.deleteOne();

  res.json({ deleted: true });
}
