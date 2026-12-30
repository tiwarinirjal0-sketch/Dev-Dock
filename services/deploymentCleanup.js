import Docker from 'dockerode';

const docker = new Docker();

export const MANAGED_LABEL = 'devdock.managed';
export const DEPLOYMENT_LABEL = 'devdock.deployment';
export const DEPLOYMENT_NETWORK_PREFIX = 'devdock-dep-';
export const DEPLOYMENT_CONTAINER_PREFIX = 'devdock-';

export function networkNameFor(deploymentId) {
  return `${DEPLOYMENT_NETWORK_PREFIX}${deploymentId}`;
}

export function imageNameFor(deploymentId) {
  return `${DEPLOYMENT_CONTAINER_PREFIX}${deploymentId}`;
}

function isNotFound(error) {
  const status = error?.statusCode;
  const message = String(error?.message || '');
  return status === 404 || /no such (container|network|image)|not found/i.test(message);
}

function isAlreadyConnected(error) {
  return error?.statusCode === 403 || /already exists|already attached|endpoint with name/i.test(String(error?.message || ''));
}

async function safeIgnoreMissing(promise) {
  try {
    await promise;
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

export async function cleanupDockerResources(deploymentId, refs = {}, options = {}) {
  if (!deploymentId) return;

  const failures = [];
  const record = (label, error) => {
    const message = `${label}: ${error?.message || error}`;
    failures.push(message);
    console.warn(`Could not clean up ${message}`);
  };

  const containerIds = new Set();
  if (refs.containerId) containerIds.add(String(refs.containerId));

  try {
    const containers = await docker.listContainers({
      all: true,
      filters: { label: [`${DEPLOYMENT_LABEL}=${deploymentId}`] },
    });
    for (const container of containers) containerIds.add(container.Id);
  } catch (error) {
    record(`containers for deployment ${deploymentId}`, error);
  }

  for (const id of containerIds) {
    try {
      await docker.getContainer(id).remove({ force: true, v: true });
    } catch (error) {
      if (!isNotFound(error)) record(`container ${id}`, error);
    }
  }

  // Try the deterministic name as well, in case label discovery failed.
  try {
    await safeIgnoreMissing(docker.getContainer(`${DEPLOYMENT_CONTAINER_PREFIX}${deploymentId}`).remove({ force: true, v: true }));
  } catch (error) {
    if (!isNotFound(error)) record(`named container for deployment ${deploymentId}`, error);
  }

  const networks = new Set([networkNameFor(deploymentId), refs.networkName].filter(Boolean));
  for (const name of networks) {
    try {
      const network = docker.getNetwork(name);
      const info = await network.inspect();
      const endpoints = Object.keys(info?.Containers || {});
      for (const containerId of endpoints) {
        await network.disconnect({ Container: containerId, Force: true }).catch(() => {});
      }
      await safeIgnoreMissing(network.remove());
    } catch (error) {
      if (!isNotFound(error)) record(`network ${name}`, error);
    }
  }

  const images = new Set([imageNameFor(deploymentId), refs.imageName].filter(Boolean));
  for (const imageName of images) {
    try {
      await docker.getImage(imageName).remove({ force: true });
    } catch (error) {
      if (!isNotFound(error)) record(`image ${imageName}`, error);
    }
  }

  if (options.strict && failures.length) {
    throw new Error(`Cleanup incomplete for deployment ${deploymentId}: ${failures.join('; ')}`);
  }
}

export async function connectContainerToNetwork(network, containerId) {
  try {
    await network.connect({ Container: containerId });
  } catch (error) {
    if (!isAlreadyConnected(error)) throw error;
  }
}
