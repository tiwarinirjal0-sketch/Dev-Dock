import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import extract from 'extract-zip';
// import { findRoot, generate } from '../dockerfile.js';
import { portAllocator } from '../lib/portAllocator.js';
import { containerGeneration } from './containerGeneration.js';
import { findRoot,generate } from './dockerfileReturner.js';
const MARKERS = ["Dockerfile","package.json","requirements.txt","pyproject.toml","go.mod","index.html"];

export async function projectDetector(filePath, projectPath) {
  await mkdir(projectPath, { recursive: true });
  const MAX_FILES = 5000, MAX_BYTES = 300 * 1024 * 1024;
  let files = 0, bytes = 0;
    await extract(filePath, {
    dir: path.resolve(projectPath),
    onEntry: (entry) => {
        files++; bytes += entry.uncompressedSize;
        const isSymlink = ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000;
        if (files > MAX_FILES || bytes > MAX_BYTES || isSymlink)
        throw new Error("Zip rejected: too large, too many files, or contains symlinks");
    },
   });
  const root = await findRoot(projectPath, MARKERS);
  if (!root) throw new Error("Unsupported project type");

  const plan = await generate(root);
  if (plan.dockerfile) await writeFile(path.join(root, "Dockerfile"), plan.dockerfile.trim());

  const port = await portAllocator();
  return containerGeneration(root, plan.port);
}