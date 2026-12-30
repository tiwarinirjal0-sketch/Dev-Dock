import { spawn } from 'node:child_process';
import { describeBuildFailure, stripAnsi } from '../buildOutput.js';

const NIXPACKS_BIN = process.env.NIXPACKS_BIN || 'nixpacks';
const BUILD_TIMEOUT_MS = Number(process.env.BUILD_TIMEOUT_MS || 10 * 60 * 1000);
const MAX_OUTPUT_CHARS = 64 * 1024;
const DETECTION_FAILURE = /(?:unable|failed|could not|couldn't|not able)\s+to\s+(?:determine|detect|find)\b|no\s+(?:providers?|build\s+plan)\s+(?:was\s+)?(?:found|matched|detected|available)|no\s+matching\s+provider|provider\s+not\s+found|unable\s+to\s+generate\s+a\s+build\s+plan/i;

let availabilityPromise = null;

function runProcess(args, timeoutMs) {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    let child;
    let timedOut = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...result, output: stripAnsi(output) });
    };

    try {
      child = spawn(NIXPACKS_BIN, args, {
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
    } catch (error) {
      resolve({ code: null, spawnError: error, timedOut: false, output: '' });
      return;
    }

    const append = (chunk) => {
      output += chunk.toString();
      if (output.length > MAX_OUTPUT_CHARS) output = output.slice(-MAX_OUTPUT_CHARS);
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }
    }, timeoutMs);
    timer.unref?.();

    child.on('error', (error) => {
      finish({ code: null, spawnError: error, timedOut });
    });
    child.on('close', (code) => {
      finish({ code, timedOut });
    });
  });
}

export function resetNixpacksAvailabilityCache() {
  availabilityPromise = null;
}

export async function isNixpacksAvailable() {
  if (!availabilityPromise) {
    availabilityPromise = runProcess(['--version'], 10_000).then((result) => {
      if (result.spawnError) return false;
      return result.code === 0;
    }).catch(() => false);
  }
  return availabilityPromise;
}

export async function buildWithNixpacks({ projectPath, imageName, env = [], startCommand, buildCommand, timeoutMs = BUILD_TIMEOUT_MS }) {
  const available = await isNixpacksAvailable();
  if (!available) return { available: false, detected: false };

  const args = ['build', projectPath, '--name', imageName];
  if (typeof startCommand === 'string' && startCommand.trim()) args.push('--start-cmd', startCommand.trim());
  if (typeof buildCommand === 'string' && buildCommand.trim()) args.push('--build-cmd', buildCommand.trim());
  for (const entry of env || []) {
    if (!entry || typeof entry.key !== 'string') continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.key) || entry.key === 'PORT') continue;
    args.push('--env', `${entry.key}=${String(entry.value ?? '')}`);
  }

  const result = await runProcess(args, timeoutMs);
  if (result.spawnError) {
    if (result.spawnError.code === 'ENOENT') return { available: false, detected: false };
    throw new Error(`Could not run Nixpacks: ${result.spawnError.message}`);
  }
  if (result.timedOut) {
    throw new Error(`Nixpacks build timed out after ${Math.round(timeoutMs / 60000)} minutes`);
  }
  if (result.code !== 0) {
    if (DETECTION_FAILURE.test(result.output)) {
      return { available: true, detected: false, output: result.output };
    }
    throw new Error(describeBuildFailure('Nixpacks build failed', result.output));
  }
  return { available: true, detected: true, output: result.output };
}
