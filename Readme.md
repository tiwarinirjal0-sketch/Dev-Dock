# DevDock

A mini deployment platform (like Vercel/Render). A user uploads a **zip** of their project, DevDock builds a Docker image, runs it as an isolated container, and gives it a subdomain like `http://ab12cd34.yourdomain.com`.

> Status: working prototype. Upload, queue, build, container start, network isolation, per-deployment config/env vars, cleanup and crash recovery work.

---

## 1. Architecture

```
Client -> API (Express) -> Redis/BullMQ (deploy, cleanup) -> Worker -> Docker -> Traefik -> Visitor
                |                                             |
             MongoDB  <------------ status updates -----------+
```

| Part | Role |
|---|---|
| Express API | Auth, receives zip, validates options, encrypts env vars, creates a `Deployment` record, enqueues a `deploy` job, returns `202` immediately |
| React frontend | Vite-built static UI, served by an unprivileged Nginx container; `/api/*` is proxied internally to Express |
| MongoDB | Users and deployments (encrypted env payload, never returned by API) |
| Redis + BullMQ | `deploy` queue (build/start) and `cleanup` queue (resource deletion) |
| Worker (separate process) | Reconciles stale/orphaned resources, extracts zip, builds image, starts container, health-checks, updates status |
| Builder | Nixpacks first (Dockerfile absent), native Node/Python/Go/static generators as fallback, user `Dockerfile` always first |
| Docker (dockerode, Docker CLI, Nixpacks) | Builds images, runs user apps in isolated containers and per-deployment networks |
| Traefik | Reverse proxy. Reads container labels and is dynamically attached to each deployment network |

### Request flow
1. `POST /api/deployments` with a zip, `siteName`, optional config fields and `env` JSON. API validates everything, checks quota atomically, encrypts env vars with AES-256-GCM and creates `Deployment {status: queued}`.
2. Worker atomically moves `queued -> building` and runs `projectDetector(zipPath, projectPath, siteName, options)`:
   - safe-extracts the zip (path traversal, symlink, size and file-count limits)
   - resolves `rootDir` (when provided) or finds the project root (max 4 levels deep, skips `node_modules`, `.git`, `__MACOSX`, etc.)
   - selects a builder (see below), writes generated Dockerfiles/nginx config and `.dockerignore`
   - builds image `devdock-<deploymentId>` and creates container `devdock-<deploymentId>` on its own network `devdock-dep-<deploymentId>`, attaching Traefik and the worker to that network
   - runs an HTTP health check from inside the network before reporting `running`
3. Worker saves `running` + `url` + `containerId` + `imageName` + `networkName` + `builder`, or `failed` + sanitized/truncated real error (ANSI stripped, env values redacted). Zip is deleted after processing; project folder is removed on failure.
4. Client polls `GET /api/deployments/:id`.
5. Visitor opens the url. DNS resolves to the server, Traefik matches `Host(<siteName>.<BASE_DOMAIN>)` and forwards to the tenant container over its deployment network.

### Dockerfile selection (in order)
1. User's own `Dockerfile` in the project root is used as is (port from last `EXPOSE` or `PORT` override, default 3000).
2. If no custom Dockerfile and no `installCommand` override: **Nixpacks** is the primary builder/detection source (`nixpacks build ...`). Its `--env` receives only env entries marked `build`, plus `buildCommand`/`startCommand` overrides.
3. If Nixpacks is unavailable (not installed) or cannot detect a build plan, or if `installCommand` is set (Nixpacks has no install override), fallback native generators in `services/dockerfileReturner.js`:
   - **Node** server (`.nvmrc`/`.node-version`/`engines.node`, lockfile package manager detection, build args, non-root `node` user)
   - **Node static SPA / plain `index.html`** (built multi-stage, then `nginxinc/nginx-unprivileged:alpine`, default port `8080`, generated `devdock-nginx.conf`)
   - **Python** (`requirements.txt`/`pyproject.toml`, Django/FastAPI/Flask/plain detection, non-root `app` user)
   - **Go** (`go.mod` version detection, root or `cmd/*` main package, CGO build, non-root runtime)
4. Anything else fails with a clear `Unsupported project type` message (Nixpacks output included when detection failed).

Apps should listen on `process.env.PORT` and `0.0.0.0`. Default ports: Nixpacks/custom fallback `3000`, static `8080`, overridable with `port` (restricted to `1024–65535`, since generated images run as non-root). Runtime env always sets `PORT`. `installCommand`/`buildCommand`/`startCommand` apply to Nixpacks and native-generated builds; a user-supplied custom `Dockerfile` keeps its own build and start instructions (and still gets the `port` override for health checks/routing).

### Runtime hardening & network isolation
- Each deployment runs on its own bridge network `devdock-dep-<deploymentId>`; tenant containers are **not** attached to `devdock-net`. Traefik and the worker container are attached dynamically for routing and health checks.
- Containers run with `CapDrop: ALL`, no `CapAdd`, `no-new-privileges:true`, read-only root filesystem (disable with `RUNTIME_READONLY_ROOTFS=false` if a custom image needs it), tmpfs `/tmp` and `/var/cache/nginx`, memory `512 MB`, `1 CPU`, `pids 256`, restart `on-failure` x3.
- Native generated images create/use a non-root user (`node`, UID `10001 app`, or nginx-unprivileged). Nixpacks images and user-supplied custom `Dockerfile`s keep their own `USER`; DevDock still drops capabilities and mounts the root filesystem read-only at runtime.
- Deployment resources use deterministic names derived from the database id (`devdock-<id>`, `devdock-dep-<id>`) and labels (`devdock.managed=true`, `devdock.deployment=<id>`). Traefik is discovered by label `devdock.traefik=true` (fallback container name containing `traefik`).

### Reliability / cleanup
- `DELETE /api/deployments/:id`: removes a waiting/delayed deploy job, deletes the DB record, enqueues a `cleanup` job with all resource references; the worker removes the container, network, image, project folder and zip. The API does **not** mount `docker.sock`. Cleanup jobs retry (3 attempts) and are idempotent if Docker or file removal fails.
- Worker checkpoints resource references after container start (and on startup a job retried after a worker crash fails/cleans an interrupted build), so deletions or crashes during a build clean up newly created resources.
- Startup + periodic reconciler (`services/reconciler.js`, every 5 min) marks running deployments failed if their container disappeared, requeues queued deployments with no live job, fails stale/interrupted builds, and removes orphaned managed containers/networks/images/project directories.
- Quota (`max 3 active deployments per user`) is checked with insert-then-ordered-count so concurrent uploads cannot exceed it.

---

## 2. Project structure

```
src/index.js                      API entry (express, cors, routes, env validation)
src/config/config.js              PROJECTS_DIR / UPLOAD_DIR path resolution
src/config/environment.js         required env validation (incl. ENV_ENCRYPTION_KEY)
src/utils/secrets.js              AES-256-GCM env encryption, key parsing, value redaction
src/utils/deploymentOptions.js    deployment option / env var validation
lib/queue.js                      BullMQ queues + shared ioredis connection
workers/deploy.worker.js          Worker process (deploy + cleanup queues, reconcile)
services/
  projectDetector.js              extract zip -> root -> builder -> image -> container
  dockerfileReturner.js           native Node/Python/Go/static Dockerfile generator
  builders/nixpacks.js            Nixpacks CLI adapter (primary builder)
  buildOutput.js                  ANSI stripping and build-log summarization
  imageBuilder.js                 dockerode build helper with timeout/log capture
  containerGeneration.js          per-deployment network, hardened container, health check
  deploymentCleanup.js            shared Docker/network/image cleanup helper
  reconciler.js                   startup + periodic state reconciliation & orphan cleanup
src/
  config/db.js                    Mongo connection
  controllers/                    auth and deployment endpoints
  middleware/                     auth and centralized errors
  model/User.model.js, Deployment.model.js
  routes/auth.route.js, deployment.route.js
  utils/siteName.js, helper.js
docker-compose.traefik.yml        Traefik only (local dev; has devdock.traefik label)
docker-compose.prod.yml           Full stack (production)
Dockerfile                        DevDock image (API + worker) with Docker CLI/Buildx/Nixpacks
frontend/                         React/Vite app, Nginx config and production Dockerfile
lib/test/                         Node test runner tests (secrets, options, environment, generator, archive)
```

Obsolete older helper files are no longer part of the pipeline.

---

## 3. Setup (local)

Requirements: Node 20+, Docker (native Linux recommended), MongoDB, Redis. `package.json` must have `"type": "module"`. `nixpacks` CLI on `PATH` is optional locally (native generators are used as fallback); the production worker image includes it.

```bash
npm install
docker network create devdock-net
docker run -d --name redis --restart unless-stopped -p 6379:6379 redis:7-alpine
docker compose -f docker-compose.traefik.yml up -d
```

Stop any host `nginx`/`apache` first, they occupy port 80 and Traefik will not receive traffic:
`sudo systemctl stop nginx && sudo systemctl disable nginx`

`.env`:
```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/devdock
JWT_SECRET_KEY=<long random string>
ENV_ENCRYPTION_KEY=<openssl rand -hex 32>
REDIS_URL=redis://127.0.0.1:6379
PROJECTS_DIR=/absolute/path/to/deployed-projects
UPLOAD_DIR=uploads/
BASE_DOMAIN=localhost
PUBLIC_SCHEME=http
```
`ENV_ENCRYPTION_KEY` is required at startup: 64 hex characters or base64-encoded 32 bytes. Keep it stable; changing it makes existing encrypted deployment env vars undecryptable. `*.localhost` resolves to 127.0.0.1 in Chrome/Firefox, so no hosts file edits are needed. Never commit `.env`.

Run (two processes):
```bash
node src/index.js               # API
node workers/deploy.worker.js    # worker (has Docker socket access)
```

---

## 4. API

All `/api/deployments` routes require `Authorization: Bearer <token>`.

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/auth/register` | `{username, password, email}` | `201` |
| POST | `/api/auth/login` | `{username, password}` | `200 {token}` (JWT, 7 days) |
| GET | `/api/auth/user/:username` | | user without password |
| PUT | `/api/auth/update` | `{profile, email}` only | `200` |
| POST | `/api/deployments` | multipart form-data: `siteName`, ZIP in `file` or `project`, optional fields below | `202 {id, siteName, status:"queued"}` |
| GET | `/api/deployments` | | last 50 of the user's deployments (config fields + `envKeys`, never values) |
| GET | `/api/deployments/:id` | | same public fields as list |
| DELETE | `/api/deployments/:id` | | deletes record, removes pending deploy job, enqueues async Docker/file cleanup |

Optional multipart fields for `POST /api/deployments`:

| Field | Rules |
|---|---|
| `rootDir` | relative path inside archive (no `..`, no leading `/` or `\`), max 200 chars; auto-detect when omitted |
| `port` | integer `1024–65535`; blank uses builder default |
| `healthPath` | starts with `/`, no whitespace; default `/` |
| `installCommand`, `buildCommand`, `startCommand` | single-line shell commands, max 500 chars; `installCommand` switches to native generator |
| `env` | JSON array `[{ "key": "NAME", "value": "secret", "build": false }]`; max 50 vars, key `^[A-Za-z_][A-Za-z0-9_]*$`, no duplicates, `PORT` forbidden, values ≤ 4096 bytes; `build: true` also exposes the var during image build |

Status values: `queued`, `building`, `running`, `failed`. `failed` exposes a sanitized/truncated error message (ANSI stripped, env values redacted). Env values are encrypted at rest (AES-256-GCM) and never returned by the API; only `envKeys` is returned.

Site names are globally unique subdomain prefixes (3–40 lowercase letters, digits, or hyphens; reserved names blocked). For example, `nirjal` becomes `https://nirjal.yourdomain.com`. Wildcard DNS for `*.yourdomain.com` must point to the server. Limits: zip only, 50 MB upload, max 3 active deployments per user (`429` beyond that), 10 min build timeout, health check timeout 60s (`HEALTH_CHECK_TIMEOUT_MS`), extraction capped at 5000 files / 300 MB, symlinks rejected.

### Test it
Use a zip containing `package.json` (`"scripts":{"start":"node index.js"}`) and an `index.js` that serves `/api/test` on `process.env.PORT`. Upload, poll until `running`, then open `<url>/api/test`.

---

## 5. Production

1. Linux VPS (4 GB+ RAM), install Docker (`curl -fsSL https://get.docker.com | sh`).
2. With a domain, point `*.yourdomain.com` and `api.yourdomain.com` to the server. With only an EC2 IP, skip DNS for now.
3. Clone repo and create `devdock-net`. Set `.env` for production: Atlas `MONGO_URI`, strong `JWT_SECRET_KEY`, a stable `ENV_ENCRYPTION_KEY=` (`openssl rand -hex 32`), `BASE_DOMAIN` (domain or EC2 public IP), `PUBLIC_SCHEME=http` while using IP-only access.
4. Run `docker compose -f docker-compose.prod.yml up -d --build`. It builds the frontend and serves it through Traefik; frontend API requests are proxied internally, so no public API URL or port 5000 is needed. The shared DevDock image includes Docker CLI + Buildx + Nixpacks.
5. Firewall: allow only 22, 80, 443. Never expose 6379 or 27017.
6. Add HTTPS after configuring a domain and TLS in Traefik; wildcard certificates require DNS challenge. Then set `PUBLIC_SCHEME=https`.
7. Periodic image cleanup: `docker image prune -f && docker builder prune -f --filter until=24h` (managed deployment images are cleaned on delete/failure and by reconciliation).

In production the API and worker share the `/data` volume (`UPLOAD_DIR=/data/uploads`, `PROJECTS_DIR=/data/projects`) so the worker can read uploads. Only the worker and Traefik mount `/var/run/docker.sock`; the API must not. Traefik has the `devdock.traefik: "true"` label so the worker can find and attach it to each deployment network, and `docker-compose.prod.yml` keeps `traefik.docker.network=devdock-net` for DevDock's own api/frontend routers.

With only an EC2 public IP, open `http://<EC2-PUBLIC-IP>` for the dashboard. Deployed-project subdomains and HTTPS still require a domain with wildcard DNS and TLS configuration.

### Migration notes (existing deployments)
- Add `ENV_ENCRYPTION_KEY` to `.env` before upgrading; the API/worker now refuse to start without it.
- Rebuild both `api` and `worker` images; only the worker image actually needs the Docker socket and Nixpacks CLI, but they share the Dockerfile.
- Old deployment records keep working without the new config fields (port/health defaults apply in code). Deleting legacy deployments still cleans their stored `containerId`/`imageName` via the cleanup queue; old containers were not attached to `devdock-net` isolation and have no `devdock.*` labels, so existing running legacy deployments are not auto-migrated. Delete and re-upload to get per-deployment network isolation and runtime hardening. A newly generated `Dockerfile` is written only into extracted project temp folders, never back to your repo.
- `ENV_ENCRYPTION_KEY` must be preserved across deploys/backups; without it saved env vars cannot be decrypted (deployment builds fail with a clear encryption-key error).

---

## 6. Security notes (read before accepting outside users)

Implemented this pass:
- Per-deployment networks with tenant containers removed from `devdock-net`; Traefik/worker dynamically attached.
- Runtime hardening: `CapDrop: ALL` (no added caps), `no-new-privileges`, read-only rootfs with tmpfs, memory/CPU/pids limits, non-root generated images.
- Env vars encrypted at rest with AES-256-GCM; API returns only key names; failure messages strip ANSI and redact env values.
- API no longer needs/uses the Docker socket; cleanup runs in the worker.
- Atomic-ish quota, stale/orphan reconciliation, delete-during-build cleanup, and guarded zip extraction.

Remaining risks / explicitly out of scope this pass:
- The worker with `docker.sock` is effectively root on the host. A hostile user build (especially custom Dockerfile/build commands) could still take over the server. Before public launch, run builds and user containers on a **separate host**, or use rootless Docker / gVisor / Firecracker.
- Builds have no CPU/memory caps yet, and containers are not run rootless/gVisor; no egress firewall for user containers.
- Custom Dockerfiles control their own `USER`/filesystem expectations; read-only rootfs can be disabled globally via `RUNTIME_READONLY_ROOTFS=false` if needed.
- Not implemented: log streaming UI/SSE, redeploy/restart/stop buttons, multi-service/compose/DB provisioning, custom domains/TLS management.
- Never pass `req.body` straight into DB updates (mass assignment). `updateUser` only accepts `profile` and `email`.
- Never return raw errors to clients; keep rate limiting and auth middleware.

---

## 7. Known issues

- **Traefik routing:** if subdomains 404, verify Traefik is running with `--providers.docker.exposedbydefault=false`, has label `devdock.traefik=true`, and the worker could attach it to `devdock-dep-<id>` (check `docker network inspect devdock-dep-<id>`). Check labels with `docker inspect <container> --format '{{json .Config.Labels}}'`. Host nginx/apache on port 80 will also block Traefik.
- Health checks connect to the container IP from the worker, which is attached to the deployment network; this works on native Linux Docker. Docker Desktop networking can differ.
- Apps that ignore `PORT`/`0.0.0.0` will fail the health check. Use the `port`, `startCommand`, or `healthPath` options for non-standard apps.
- Nixpacks requires the `nixpacks` binary in the worker image (included in the Dockerfile; local dev without it uses native fallback). Nixpacks builds through the Docker CLI/Buildx and the worker's Docker socket; install `nixpacks` locally if you want to test the primary path.
- Generated static SPAs must output an `index.html` in a standard directory (`dist`, `build`, `out`, `.output/public`, custom Vite `outDir`, Angular `outputPath`, etc.).
- Build logs are not streamed yet; failed builds show a summarized, sanitized error on the deployment.

---

## 8. Roadmap

1. Sandboxing (separate build host or gVisor/rootless builds, build CPU/memory caps)
2. Log streaming (build and runtime, via SSE)
3. Stop / restart / redeploy actions
4. HTTPS with Let's Encrypt / custom domains
5. Multi-service / Docker Compose / managed DB support
6. Monitoring, alerts, and egress limits

---

## 9. Notes for AI assistants working on this repo

- ES modules only (`import`/`export`). Node 20+.
- Keep the API non-blocking: heavy work (extract, build, run) belongs in the worker, never in a request handler. The API must not import dockerode/mount `docker.sock`.
- Do not reintroduce host port allocation, `/etc/hosts` edits, or manual nginx config writing. Routing is done through Traefik labels plus per-deployment network attachment.
- Builder order is intentional: user `Dockerfile` > Nixpacks (primary detection) > native fallback generators (`services/dockerfileReturner.js`). Native generator supports Node/Python/Go/static; custom `installCommand` skips Nixpacks because it has no install override.
- Container resource names must stay deterministic from deployment id (`devdock-<id>`, `devdock-dep-<id>`) and carry `devdock.managed=true` / `devdock.deployment=<id>` labels so cleanup and reconciliation work.
- Env vars: validate/encrypt on upload (`src/utils/deploymentOptions.js`, `src/utils/secrets.js`), never return values (only `envKeys`), decrypt only in the worker (`select('+envSecret')`). `ENV_ENCRYPTION_KEY` is required at startup.
- Every deployment query must filter by `user: req.user.userId`. Deletion goes through the `cleanup` queue, not direct Docker calls from the API.
- Treat uploaded zips and their contents as hostile.
- Watch relative import paths; the folder layout has been reorganised several times. Run targeted tests without external services with `node --test lib/test/environment.test.js lib/test/secrets.test.js lib/test/deploymentOptions.test.js lib/test/projecttype.test.js lib/test/archive.test.js`.
- Keep responses and code changes minimal. The maintainer is on a limited token budget and prefers short, direct answers.
