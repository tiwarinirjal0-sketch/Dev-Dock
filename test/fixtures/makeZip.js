import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);

/**
 * Creates a ZIP archive from a directory using the system `zip` command.
 * Falls back to a Node-based zip if `zip` is unavailable.
 */
export async function makeZip(dir, outputZip) {
  try {
    await execFileAsync('zip', ['-r', outputZip, '.'], { cwd: dir });
    return outputZip;
  } catch {
    // Fallback: use tar + gzip is not a zip. Throw a clear error.
    throw new Error(
      `The 'zip' CLI is not available. Install it (e.g. apt install zip) to create test archives from ${dir}`,
    );
  }
}

/**
 * Lists the entries of a ZIP archive using yauzl (same library the project uses).
 */
export async function listZipEntries(zipPath) {
  const yauzl = await import('yauzl');
  const entries = [];
  await new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (error, zipfile) => {
      if (error) return reject(error);
      zipfile.on('error', reject);
      zipfile.on('end', resolve);
      zipfile.on('entry', (entry) => {
        entries.push(entry.fileName);
        zipfile.readEntry();
      });
      zipfile.readEntry();
    });
  });
  return entries;
}

/**
 * Recursively collects all files in a directory (relative paths).
 */
export async function collectFiles(dir) {
  const { readdir, stat } = await import('node:fs/promises');
  const results = [];

  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        results.push(path.relative(dir, full));
      }
    }
  }

  await walk(dir);
  return results.sort();
}
