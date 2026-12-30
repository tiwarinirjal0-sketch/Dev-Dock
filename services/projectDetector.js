import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import yauzl from 'yauzl';
import { containerGeneration } from './containerGeneration.js';
import { MARKERS, findRoot, generate, parseDockerfilePort } from './dockerfileReturner.js';
import { buildImageFromDirectory } from './imageBuilder.js';
import { buildWithNixpacks } from './builders/nixpacks.js';
import { cleanupDockerResources } from './deploymentCleanup.js';
import { describeBuildFailure } from './buildOutput.js';

const MAX_FILES = 5000;
const MAX_BYTES = 300 * 1024 * 1024;
const DEFAULT_DOCKERIGNORE = ['node_modules', '.git', '.env', '.env.*', '*.zip', 'npm-debug.log', 'yarn-error.log', 'coverage', '.DS_Store'];

function openZip(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, {
      lazyEntries: true,
      decodeStrings: true,
      validateEntrySizes: true,
      strictFileNames: true,
    }, (error, zip) => error ? reject(error) : resolve(zip));
  });
}

export function safeEntryPath(root, name) {
  if (!name || name.includes('\\') || name.includes('\0') || name.startsWith('/') || /^[a-z]:/i.test(name)) {
    throw new Error('ZIP archive contains an invalid path');
  }
  const segments = name.split('/').filter((segment) => segment !== '');
  if (!segments.length || segments.some((segment) => segment === '.' || segment === '..')) {
    throw new Error('ZIP archive contains an invalid path');
  }
  const target = path.resolve(root, ...segments);
  if (!target.startsWith(`${root}${path.sep}`)) throw new Error('ZIP archive path escapes project directory');
  return { target, isDirectory: name.endsWith('/') };
}

async function extractSafely(filePath, projectPath) {
  const root = path.resolve(projectPath);
  const zip = await openZip(filePath);
  let files = 0;
  let bytes = 0;
  let extractedBytes = 0;

  await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      zip.close();
      reject(error);
    };
    zip.once('error', fail);
    zip.once('end', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    zip.on('entry', async (entry) => {
      if (settled) return;
      try {
        files += 1;
        bytes += entry.uncompressedSize;
        if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0) {
          throw new Error('ZIP archive contains an invalid entry size');
        }
        const { target, isDirectory } = safeEntryPath(root, entry.fileName);
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (files > MAX_FILES || bytes > MAX_BYTES || mode === 0o120000 || (mode && ![0o100000, 0o040000].includes(mode))) {
          throw new Error('ZIP archive is too large or contains an unsupported file');
        }
        if (isDirectory || mode === 0o040000) {
          await mkdir(target, { recursive: true, mode: 0o700 });
        } else {
          await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
          const permissions = (entry.externalFileAttributes >>> 16) & 0o777;
          const fileMode = 0o600 | (permissions & 0o111 ? 0o100 : 0);
          const stream = await new Promise((resolveStream, rejectStream) => {
            zip.openReadStream(entry, (error, readStream) => error ? rejectStream(error) : resolveStream(readStream));
          });
          const byteLimiter = new Transform({
            transform(chunk, encoding, callback) {
              extractedBytes += chunk.length;
              if (extractedBytes > MAX_BYTES) callback(new Error('ZIP archive exceeds the extraction limit'));
              else callback(null, chunk);
            },
          });
          await pipeline(stream, byteLimiter, createWriteStream(target, { flags: 'wx', mode: fileMode }));
        }
        zip.readEntry();
      } catch (error) {
        fail(error);
      }
    });
    zip.readEntry();
  });
}

async function resolveProjectRoot(projectPath, rootDir) {
  const base = path.resolve(projectPath);
  if (rootDir) {
    const candidate = path.resolve(base, rootDir);
    if (candidate !== base && !candidate.startsWith(`${base}${path.sep}`)) {
      throw new Error('Project root directory resolves outside the archive');
    }
    let info;
    try {
      info = await stat(candidate);
    } catch {
      throw new Error(`Project root directory "${rootDir}" was not found in the archive`);
    }
    if (!info.isDirectory()) throw new Error(`Project root "${rootDir}" is not a directory`);
    return candidate;
  }

  const found = await findRoot(base, MARKERS, { maxDepth: 4 });
  if (found) return found;
  // Unknown stacks can still be detected by Nixpacks from the archive root.
  return null;
}

async function writeDockerignore(root) {
  let existing = '';
  try {
    existing = await readFile(path.join(root, '.dockerignore'), 'utf8');
  } catch { /* no existing file */ }
  const lines = existing.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const seen = new Set(lines);
  for (const entry of DEFAULT_DOCKERIGNORE) {
    if (!seen.has(entry)) lines.push(entry);
  }
  await writeFile(path.join(root, '.dockerignore'), `${lines.join('\n')}\n`);
}

async function writePlanFiles(root, plan) {
  for (const [name, content] of Object.entries(plan.files || {})) {
    if (!/^[A-Za-z0-9._-]+$/.test(name) || name === '.' || name === '..' || name.includes('..')) continue;
    await writeFile(path.join(root, name), content);
  }
  if (plan.dockerfile) {
    await writeFile(path.join(root, 'Dockerfile'), plan.dockerfile.trim());
  }
}

function toBuildArgs(entries = []) {
  const result = {};
  for (const entry of entries) {
    if (!entry || typeof entry.key !== 'string') continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.key) || entry.key === 'PORT') continue;
    result[entry.key] = String(entry.value ?? '');
  }
  return result;
}

function normalizeOptions(options = {}) {
  return {
    deploymentId: String(options.deploymentId || randomUUID()),
    rootDir: options.rootDir || '',
    port: options.port,
    healthPath: options.healthPath || '/',
    installCommand: options.installCommand,
    buildCommand: options.buildCommand,
    startCommand: options.startCommand,
    env: Array.isArray(options.env) ? options.env : [],
    buildEnv: Array.isArray(options.buildEnv) ? options.buildEnv : [],
    onStarted: typeof options.onStarted === 'function' ? options.onStarted : null,
  };
}

export async function projectDetector(filePath, projectPath, siteName, rawOptions = {}) {
  const options = normalizeOptions(rawOptions);
  const deploymentId = options.deploymentId;
  const imageName = `devdock-${deploymentId}`;
  let builder = null;

  try {
    await mkdir(projectPath, { recursive: true });
    await extractSafely(filePath, projectPath);

    const foundRoot = await resolveProjectRoot(projectPath, options.rootDir);
    const root = foundRoot || path.resolve(projectPath);
    await writeDockerignore(root);

    const buildArgs = toBuildArgs(options.buildEnv);
    let port = options.port;
    let plan = null;

    const hasDockerfile = await stat(path.join(root, 'Dockerfile')).then((info) => info.isFile()).catch(() => false);

    if (hasDockerfile) {
      const content = await readFile(path.join(root, 'Dockerfile'), 'utf8');
      port = options.port ?? parseDockerfilePort(content) ?? 3000;
      builder = 'dockerfile';
      await buildImageFromDirectory({ projectPath: root, imageName, buildArgs });
    } else {
      let nixpacksOutput = '';
      let nativePlan = null;

      if (options.installCommand) {
        // Nixpacks has no install-command override, so honour it with native generators.
        nativePlan = await generate(root, { ...options, port: options.port, buildEnv: options.buildEnv });
        if (!nativePlan) {
          throw new Error('Custom install commands are only supported for Node, Python, Go, and static projects');
        }
      } else {
        const nixpacks = await buildWithNixpacks({
          projectPath: root,
          imageName,
          env: options.buildEnv,
          startCommand: options.startCommand,
          buildCommand: options.buildCommand,
        });
        if (nixpacks.available && nixpacks.detected) {
          builder = 'nixpacks';
          port = options.port ?? 3000;
        } else if (nixpacks.available && !nixpacks.detected) {
          nixpacksOutput = nixpacks.output || '';
          nativePlan = await generate(root, { ...options, port: options.port, buildEnv: options.buildEnv });
          if (!nativePlan) {
            throw new Error(describeBuildFailure(
              'Unsupported project type: no build plan could be detected',
              nixpacksOutput,
            ));
          }
        } else {
          nativePlan = await generate(root, { ...options, port: options.port, buildEnv: options.buildEnv });
          if (!nativePlan) {
            throw new Error('Unsupported project type. Add a Dockerfile to the project root or install Nixpacks in the worker.');
          }
        }
      }

      if (nativePlan) {
        const resolvedPort = options.port ?? nativePlan.port;
        plan = { ...nativePlan, port: resolvedPort };
        builder = nativePlan.kind;
        port = resolvedPort;
        await writePlanFiles(root, plan);
        await buildImageFromDirectory({ projectPath: root, imageName, buildArgs });
      }
    }

    if (!builder) builder = 'unknown';
    port = port ?? 3000;

    const runtime = await containerGeneration(root, port, {
      deploymentId,
      imageName,
      siteName,
      healthPath: options.healthPath,
      env: options.env,
      onStarted: options.onStarted,
    });

    return { ...runtime, builder, port };
  } catch (error) {
    await cleanupDockerResources(deploymentId, { imageName }).catch(() => {});
    throw error;
  }
}
