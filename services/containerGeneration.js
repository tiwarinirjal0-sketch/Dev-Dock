import Docker from 'dockerode';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { normalizeSiteName } from '../src/utils/siteName.js';
import {
  cleanupDockerResources,
  connectContainerToNetwork,
  imageNameFor,
  networkNameFor,
  MANAGED_LABEL,
  DEPLOYMENT_LABEL,
} from './deploymentCleanup.js';

const docker = new Docker();
const DEFAULT_MEMORY = 512 * 1024 * 1024;
const DEFAULT_CPUS = 1_000_000_000;
const DEFAULT_PIDS = 256;
const HEALTH_TIMEOUT_MS = Number(process.env.HEALTH_CHECK_TIMEOUT_MS || 60_000);
const READONLY_ROOTFS = process.env.RUNTIME_READONLY_ROOTFS !== 'false';

async function findTraefikContainer() {
  const labelled = await docker.listContainers({
    filters: { label: ['devdock.traefik=true'] },
  });
  if (labelled.length) return labelled[0].Id;

  const byName = await docker.listContainers({ filters: { name: ['traefik'] } });
  const match = byName.find((container) => {
    if (container.Labels?.[MANAGED_LABEL] === 'true') return false;
    return (container.Names || []).some((name) => /traefik/i.test(name));
  });
  return match?.Id || null;
}

async function getSelfContainerId() {
  const hostname = process.env.HOSTNAME;
  if (!hostname) return null;
  try {
    const info = await docker.getContainer(hostname).inspect();
    return info.Id;
  } catch {
    return null;
  }
}

async function ensureDeploymentNetwork(deploymentId) {
  const name = networkNameFor(deploymentId);
  try {
    await docker.createNetwork({
      Name: name,
      Driver: 'bridge',
      CheckDuplicate: true,
      Labels: { [MANAGED_LABEL]: 'true', [DEPLOYMENT_LABEL]: deploymentId },
    });
  } catch (error) {
    if (error?.statusCode !== 409) throw error;
  }

  const network = docker.getNetwork(name);
  const traefikId = await findTraefikContainer();
  if (!traefikId) {
    throw new Error('Traefik container was not found. Make sure the Traefik service has the devdock.traefik=true label and is running.');
  }
  await connectContainerToNetwork(network, traefikId);

  const selfId = await getSelfContainerId();
  if (selfId) {
    await connectContainerToNetwork(network, selfId);
  }
  return name;
}

function envToList(environment, port) {
  const values = {};
  for (const entry of environment || []) {
    if (!entry || typeof entry.key !== 'string') continue;
    if (entry.key === 'PORT') continue;
    values[entry.key] = String(entry.value ?? '');
  }
  values.PORT = String(port);
  return Object.entries(values).map(([key, value]) => `${key}=${value}`);
}

export async function containerGeneration(projectPath, containerPort, options = {}) {
  const deploymentId = String(options.deploymentId || randomUUID());
  const imageName = options.imageName || imageNameFor(deploymentId);
  const networkName = networkNameFor(deploymentId);
  const sub = options.siteName ? normalizeSiteName(options.siteName) : deploymentId.slice(0, 8);
  const baseDomain = process.env.BASE_DOMAIN || 'localhost';
  const publicHost = `${sub}.${baseDomain}`;
  const containerName = `devdock-${deploymentId}`;
  const healthPath = options.healthPath || '/';

  const hostConfig = {
    NetworkMode: networkName,
    Memory: options.memory ?? DEFAULT_MEMORY,
    NanoCpus: options.nanoCpus ?? DEFAULT_CPUS,
    PidsLimit: options.pidsLimit ?? DEFAULT_PIDS,
    CapDrop: ['ALL'],
    SecurityOpt: ['no-new-privileges:true'],
    RestartPolicy: { Name: 'on-failure', MaximumRetryCount: 3 },
  };
  if (READONLY_ROOTFS) {
    hostConfig.ReadonlyRootfs = true;
    hostConfig.Tmpfs = {
      '/tmp': 'rw,noexec,nosuid,size=64m',
      '/var/cache/nginx': 'rw,noexec,nosuid,size=32m',
    };
  }

  let container;
  try {
    await ensureDeploymentNetwork(deploymentId);

    container = await docker.createContainer({
      Image: imageName,
      name: containerName,
      Env: envToList(options.env, containerPort),
      Labels: {
        'traefik.enable': 'true',
        'traefik.docker.network': networkName,
        [`traefik.http.routers.${sub}.rule`]: `Host(\`${publicHost}\`)`,
        [`traefik.http.routers.${sub}.entrypoints`]: 'web',
        [`traefik.http.services.${sub}.loadbalancer.server.port`]: String(containerPort),
        [MANAGED_LABEL]: 'true',
        [DEPLOYMENT_LABEL]: deploymentId,
      },
      HostConfig: hostConfig,
    });

    await container.start();

    // Persist resource references before the slower health check so deletion or
    // a worker crash can always clean up the half-started container.
    if (typeof options.onStarted === 'function') {
      await options.onStarted({
        containerId: container.id,
        containerName,
        imageName,
        networkName,
      });
    }

    const info = await container.inspect();
    const ip = info.NetworkSettings?.Networks?.[networkName]?.IPAddress;
    if (!ip) throw new Error('Deployment container did not receive a network address');

    try {
      await httpHealthCheck(ip, containerPort, healthPath, publicHost, HEALTH_TIMEOUT_MS);
    } catch (healthError) {
      const state = await container.inspect().then((details) => details.State).catch(() => null);
      if (state && !state.Running) {
        throw new Error(
          `Container exited before becoming healthy (exit code ${state.ExitCode ?? 'unknown'})`,
        );
      }
      throw healthError;
    }

    return {
      status: 'running',
      deploymentId,
      containerId: container.id,
      containerName,
      imageName,
      networkName,
      url: `${process.env.PUBLIC_SCHEME || 'http'}://${publicHost}`,
    };
  } catch (error) {
    console.error('Deployment container failed:', error.message);
    await cleanupDockerResources(deploymentId, {
      containerId: container?.id,
      imageName,
      networkName,
    });
    throw error;
  }
}

export async function httpHealthCheck(host, port, healthPath = '/', publicHost = host, timeoutMs = HEALTH_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let lastProblem = '';

  while (Date.now() < deadline) {
    const result = await new Promise((resolve) => {
      let settled = false;
      const done = (ok, problem) => {
        if (settled) return;
        settled = true;
        resolve({ ok, problem });
      };
      const request = http.request(
        {
          host,
          port,
          path: healthPath,
          method: 'GET',
          timeout: 2500,
          headers: {
            Host: publicHost,
            'User-Agent': 'DevDock-Readiness/1.0',
            Accept: '*/*',
          },
        },
        (response) => {
          response.resume();
          if (response.statusCode >= 500) done(false, `HTTP ${response.statusCode}`);
          else done(true, '');
        },
      );
      request.on('timeout', () => {
        request.destroy(new Error('request timed out'));
      });
      request.on('error', (error) => done(false, error.message));
      request.end();
    });

    if (result.ok) return true;
    lastProblem = result.problem || lastProblem;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  const seconds = Math.round(timeoutMs / 1000);
  throw new Error(
    `App did not become ready on port ${port}${healthPath} within ${seconds}s${lastProblem ? ` (${lastProblem})` : ''}`,
  );
}
