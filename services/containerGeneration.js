import Docker from "dockerode";
import net from "node:net";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { normalizeSiteName } from "../src/utils/siteName.js";

const docker = new Docker();
const DEFAULT_MEMORY = 512 * 1024 * 1024;
const DEFAULT_CPUS = 1_000_000_000;
const NETWORK = "devdock-net";

export async function containerGeneration(projectPath, containerPort, options = {}) {
  const environment = options.environment ?? {};
  const deploymentId = randomUUID();
  const sub = options.siteName ? normalizeSiteName(options.siteName) : deploymentId.slice(0, 8);
  const imageName = `devdock-${deploymentId}:latest`;
  const containerName = `devdock-${deploymentId}`;
  const host = `${sub}.${process.env.BASE_DOMAIN || "localhost"}`;

  // .dockerignore (keep user's rules + defaults)
  let existing = "";
  try { existing = await readFile(path.join(projectPath, ".dockerignore"), "utf-8"); } catch {}
  const ignore = [existing.trim(), "node_modules", ".git", ".env", ".env.*", "*.zip", "npm-debug.log", "coverage"].filter(Boolean);
  await writeFile(path.join(projectPath, ".dockerignore"), [...new Set(ignore)].join("\n"));

  // Build image
  const stream = await docker.buildImage({ context: projectPath, src: ["."] }, { t: imageName });
  
 await new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    stream.destroy();
    reject(new Error("Build timed out after 10 minutes"));
  }, 10 * 60 * 1000);

  docker.modem.followProgress(
    stream,
    (err, output) => {
      clearTimeout(timer);
      if (err) return reject(err);
      const failure = output?.find((e) => e.error || e.errorDetail);
      if (failure) return reject(new Error(failure.error || failure.errorDetail.message));
      resolve(output);
    },
    (e) => e.stream && process.stdout.write(e.stream)
  );
});
  let container;
  try {
    container = await docker.createContainer({
      Image: imageName,
      name: containerName,
      Env: Object.entries({ ...environment, PORT: String(containerPort) }).map(([k, v]) => `${k}=${v}`),
      Labels: {
        "traefik.enable": "true",
        "traefik.docker.network": NETWORK,
        [`traefik.http.routers.${sub}.rule`]: `Host(\`${host}\`)`,
        [`traefik.http.routers.${sub}.entrypoints`]: "web",
        [`traefik.http.services.${sub}.loadbalancer.server.port`]: String(containerPort),
      },
      HostConfig: {
        NetworkMode: NETWORK,
        Memory: options.memory ?? DEFAULT_MEMORY,
        NanoCpus: options.nanoCpus ?? DEFAULT_CPUS,
        PidsLimit: options.pidsLimit ?? 100,
        CapDrop: ['ALL'],
        CapAdd: ['CHOWN', 'SETUID', 'SETGID', 'NET_BIND_SERVICE'],
        SecurityOpt: ["no-new-privileges:true"],
        RestartPolicy: { Name: "on-failure", MaximumRetryCount: 3 },
      },
    });

    await container.start();

    const info = await container.inspect();
    const ip = info.NetworkSettings.Networks[NETWORK].IPAddress;
    await tcpHealthCheck(ip, containerPort, 30000);

    return {
      status: "running",
      deploymentId,
      containerId: container.id,
      containerName,
      imageName,
      url: `${process.env.PUBLIC_SCHEME || "http"}://${host}`,
    };
  } catch (error) {
    console.error("Deployment failed:", error.message);
    if (container) {
      await container.stop({ t: 5 }).catch(() => {});
      await container.remove({ force: true }).catch(() => {});
    }
    throw error;
  }
}

export async function tcpHealthCheck(host, port, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const s = net.createConnection({ host, port });
      s.setTimeout(1000);
      s.once("connect", () => { s.destroy(); resolve(true); });
      s.once("error", () => { s.destroy(); resolve(false); });
      s.once("timeout", () => { s.destroy(); resolve(false); });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`App not ready on ${host}:${port}`);
}