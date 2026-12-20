import { mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import path from 'node:path';
import yauzl from 'yauzl';
// import { findRoot, generate } from '../dockerfile.js';
import { containerGeneration } from './containerGeneration.js';
import { findRoot,generate } from './dockerfileReturner.js';
const MARKERS = ["Dockerfile","package.json","requirements.txt","pyproject.toml","go.mod","index.html"];
const MAX_FILES = 5000;
const MAX_BYTES = 300 * 1024 * 1024;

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

export async function projectDetector(filePath, projectPath, siteName) {
  await mkdir(projectPath, { recursive: true });
  await extractSafely(filePath, projectPath);
  const root = await findRoot(projectPath, MARKERS);
  if (!root) throw new Error("Unsupported project type");

  const plan = await generate(root);
  if (plan.dockerfile) await writeFile(path.join(root, "Dockerfile"), plan.dockerfile.trim());

  return containerGeneration(root, plan.port, { siteName });
}