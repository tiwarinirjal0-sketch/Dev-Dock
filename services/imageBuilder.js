import Docker from 'dockerode';
import { describeBuildFailure } from './buildOutput.js';

const docker = new Docker();
const BUILD_TIMEOUT_MS = Number(process.env.BUILD_TIMEOUT_MS || 10 * 60 * 1000);
const MAX_LOG_CHARS = 64 * 1024;

function appendLog(current, chunk) {
  const next = current + chunk;
  return next.length > MAX_LOG_CHARS ? next.slice(-MAX_LOG_CHARS) : next;
}

export async function buildImageFromDirectory({ projectPath, imageName, buildArgs = {} }) {
  const args = {};
  for (const [key, value] of Object.entries(buildArgs)) {
    if (typeof value === 'string' && value.length > 0) args[key] = value;
  }

  let stream;
  try {
    stream = await docker.buildImage(
      { context: projectPath, src: ['.'] },
      { t: imageName, buildargs: args },
    );
  } catch (error) {
    throw new Error(describeBuildFailure(error.message || 'Could not start Docker build', ''));
  }

  let log = '';
  let progressError = '';

  await new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };

    timer = setTimeout(() => {
      try { stream.destroy(); } catch { /* ignore */ }
      finish(new Error(`Build timed out after ${Math.round(BUILD_TIMEOUT_MS / 60000)} minutes`));
    }, BUILD_TIMEOUT_MS);
    timer.unref?.();

    docker.modem.followProgress(
      stream,
      (error, output) => {
        if (error) {
          finish(new Error(describeBuildFailure(error.message || 'Docker build failed', log)));
          return;
        }
        const failure = Array.isArray(output)
          ? output.find((entry) => entry?.error || entry?.errorDetail?.message || entry?.errorDetail)
          : null;
        if (failure) {
          const message = failure.error || failure.errorDetail?.message || failure.errorDetail || 'Docker build failed';
          finish(new Error(describeBuildFailure(message, log)));
          return;
        }
        if (progressError) {
          finish(new Error(describeBuildFailure(progressError, log)));
          return;
        }
        finish();
      },
      (event) => {
        if (!event) return;
        if (event.stream) log = appendLog(log, event.stream);
        if (event.error) {
          progressError = String(event.error);
          log = appendLog(log, `${event.error}\n`);
        }
        if (event.errorDetail?.message) {
          progressError = String(event.errorDetail.message);
          log = appendLog(log, `${event.errorDetail.message}\n`);
        }
      },
    );
  });
}
