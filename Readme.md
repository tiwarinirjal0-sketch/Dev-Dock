# DevDock

A mini deployment platform (like Vercel/Render). A user uploads a **zip** of their project, DevDock builds a Docker image, runs it as an isolated container, and gives it a subdomain like `http://ab12cd34.yourdomain.com`.

> Status: working prototype. Upload, queue, build, container start and status tracking work. Routing through Traefik was still returning 404 locally at the time of writing (see [Known issues](#known-issues)).

---

## 1. Architecture

```
Client -> API (Express) -> Redis queue (BullMQ) -> Worker -> Docker -> Traefik -> Visitor
                |                                    |
             MongoDB  <------ status updates --------+
```

| Part | Role |
|---|---|
| Express API | Auth, receives zip, creates a `Deployment` record, enqueues a job, returns `202` immediately |
| React frontend | Vite-built static UI, served by an unprivileged Nginx container; `/api/*` is proxied internally to Express |
| MongoDB | Users and deployments |
| Redis + BullMQ | Job queue (`deploy` queue), limits parallel builds |
| Worker (separate process) | Extracts zip, builds image, starts container, updates status |
| Docker (dockerode + `docker` CLI) | Builds images, runs user apps in containers |
| Traefik | Reverse proxy. Reads container labels and routes `Host` header to the right container |

### Request flow
1. `POST /api/deployments` with a zip and Bearer token.
2. API checks quota, creates `Deployment {status: queued}`, adds job `{id}`, returns `202 {id, status}`.
3. Worker sets `building`, then `projectDetector(zipPath, projectPath)`:
   - safe-extracts the zip
   - `findRoot` locates the project root (max 2 levels deep, skips `node_modules`, `.git`, `__MACOSX`)
   - `generate(root)` returns a Dockerfile unless the user already has one
   - `containerGeneration` builds the image and starts the container
4. Worker saves `running` + `url` + `containerId` + `imageName`, or `failed` + `error`. Zip and project folder are deleted in `finally`.
5. Client polls `GET /api/deployments/:id`.
6. Visitor opens the url. DNS resolves to the server, Traefik matches `Host(<8-char-id>.<BASE_DOMAIN>)` and forwards to the container on `devdock-net`, port = container port.

### Dockerfile selection (in order)
1. User's own `Dockerfile` is used as is.
2. (Optional, if `nixpacks` is installed) `build.js` runs `nixpacks build`.
3. Fallback `generate()` in `services/dockerfile.js` supports: Node server, Node static SPA (build then nginx), Python (Django/FastAPI/plain), Go, plain `index.html`. Anything else throws `Unsupported project type`.

Apps must listen on `process.env.PORT` and `0.0.0.0`. DevDock sets `PORT=3000` (static sites use 80).

---

## 2. Project structure

Adjust to your real layout; import paths have been a common source of errors.

```
index.js                         API entry (express, cors, routes)
lib/queue.js                     BullMQ queue + shared ioredis connection
workers/deploy.worker.js         Worker process (run separately)
services/
  projectDetector.js             extract zip -> find root -> Dockerfile -> container
  dockerfile.js                  findRoot() + generate() Dockerfile generator
  containerGeneration.js         build image, create/start container, health check
  build.js                       optional Nixpacks, falls back to generate()
src/
  config/db.js, config.js        Mongo connection, PROJECTS_DIR
  controllers/                    auth and deployment endpoints
  middleware/                     auth and centralized errors
  model/User.model.js, Deployment.model.js
  routes/auth.route.js, deployment.route.js
  utils/helper.js                bcrypt helpers, runCommand
docker-compose.traefik.yml       Traefik only (local dev)
docker-compose.prod.yml          Full stack (production)
Dockerfile                       DevDock's own image (API + worker)
frontend/                        React/Vite app, Nginx config and production Dockerfile
```

Files from the earlier version that are **deleted/obsolete**: `projectTypeDetector.js`, `projectConfig.js`, `rootDetector.js`, `lockfileDetector.js`, `packageManagerDetector.js`, `scriptsDetector.js`, `frameworkDetector.js`, `dependecyInstaller.js`, `urlGenerator.js`, `reverseproxy.js`, `portAllocator`.

---

## 3. Setup (local)

Requirements: Node 20+, Docker (native Linux recommended), MongoDB, Redis. `package.json` must have `"type": "module"`.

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
REDIS_URL=redis://127.0.0.1:6379
PROJECTS_DIR=/absolute/path/to/deployed-projects
UPLOAD_DIR=uploads/
BASE_DOMAIN=localhost
PUBLIC_SCHEME=http
```
`*.localhost` resolves to 127.0.0.1 in Chrome/Firefox, so no hosts file edits are needed. Never commit `.env`.

Run (two processes):
```bash
node src/index.js               # API
node workers/deploy.worker.js    # worker
```

---

## 4. API

All `/api/deployments` routes require `Authorization: Bearer <token>`.

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/auth/register` | `{username, password, email}` | `201` |
| POST | `/api/auth/login` | `{username, password}` | `200 {token}` (JWT, 7 days) |
| GET | `/api/auth/:username` | | user without password |
| PUT/PATCH | `/api/auth/...` (updateUser, auth required) | `{profile, email}` only | `200` |
| POST | `/api/deployments` | form-data, fields `siteName` and `file` or `project` (.zip) | `202 {id, siteName, status:"queued"}` |
| GET | `/api/deployments` | | last 50 of the user's deployments |
| GET | `/api/deployments/:id` | | `{status, url, error, createdAt, updatedAt}` |
| DELETE | `/api/deployments/:id` | | removes container, image, folder, record |

Status values: `queued`, `building`, `running`, `failed`.

Site names are globally unique subdomain prefixes (3–40 lowercase letters, digits, or hyphens; reserved names are blocked). For example, `nirjal` becomes `https://nirjal.yourdomain.com`. Wildcard DNS for `*.yourdomain.com` must point to the server. Limits: zip only, 50 MB upload, max 3 active deployments per user (`429` beyond that), 10 min build timeout, extraction capped at 5000 files / 300 MB, symlinks rejected.

### Test it
Use a zip containing `package.json` (`"scripts":{"start":"node index.js"}`) and an `index.js` that serves `/api/test` on `process.env.PORT`. Upload, poll until `running`, then open `<url>/api/test`.

---

## 5. Production

1. Linux VPS (4 GB+ RAM), install Docker (`curl -fsSL https://get.docker.com | sh`).
2. With a domain, point `*.yourdomain.com` and `api.yourdomain.com` to the server. With only an EC2 IP, skip DNS for now.
3. Clone repo and create `devdock-net`. Set `.env` to production with Atlas `MONGO_URI`, a new `JWT_SECRET_KEY`, `BASE_DOMAIN` (domain or EC2 public IP), and `PUBLIC_SCHEME=http` while using IP-only access.
4. Run `docker compose -f docker-compose.prod.yml up -d --build`. It builds the frontend and serves it through Traefik; frontend API requests are proxied internally, so no public API URL or port 5000 is needed.
5. Firewall: allow only 22, 80, 443. Never expose 6379 or 27017.
6. Add HTTPS after configuring a domain and TLS in Traefik; wildcard certificates require DNS challenge. Then set `PUBLIC_SCHEME=https`.
7. Daily cron: `docker image prune -f && docker builder prune -f --filter until=24h`.

In production the API and worker share the `projects` volume, so the multer upload folder must live inside it, or the worker cannot find the zip. The worker mounts `/var/run/docker.sock`.

With only an EC2 public IP, open `http://<EC2-PUBLIC-IP>` for the dashboard. The frontend proxies `/api/*` to the API internally, so port 5000 does not need to be public. Deployed-project subdomains and HTTPS still require a domain with wildcard DNS and TLS configuration.

---

## 6. Security notes (read before accepting outside users)

- The worker with `docker.sock` is effectively root on the host. A hostile user build could take over the server. Before public launch, run builds and user containers on a **separate host**, or use rootless Docker / gVisor / Firecracker.
- User containers already get: memory 512 MB, 1 CPU, 100 pids, `CapDrop: ALL`, `no-new-privileges`, restart `on-failure` x3. Still to add: non-root user for custom Dockerfiles, read-only rootfs with tmpfs, network egress limits.
- Never pass `req.body` straight into DB updates (mass assignment). `updateUser` only accepts `profile` and `email`.
- Never return raw errors to clients (`res.send(err)` leaks internals).
- Add rate limiting (`express-rate-limit`), `helmet`, input validation.

---

## 7. Known issues

- **Traefik 404 (unresolved locally):** requests to `<id>.localhost` returned 404. First cause found: host nginx on port 80 (stop it). If it remains, run `docker logs dev-dock-traefik-1 --tail 30`. A Docker API version error means upgrade the image to `traefik:v3.6`. Also verify container labels with `docker inspect <container> --format '{{json .Config.Labels}}'` and that the container is on `devdock-net`.
- First deploy took about 6 minutes; the cause was not identified (possible image pull or health check retries).
- Health check connects to the container IP, which works on native Linux Docker but not Docker Desktop (Mac/Windows) unless the API runs inside `devdock-net`.
- Port is assumed to be 3000 (80 for static). Apps ignoring `PORT` will fail the health check.
- No per-deployment env vars, log streaming, stop/restart/redeploy, or status re-sync after a server restart yet.

---

## 8. Roadmap

1. Fix routing (above)
2. Sandboxing (separate build host or gVisor)
3. Log streaming (build and runtime, via SSE)
4. Stop / restart / redeploy, per-deployment env vars
5. HTTPS with Let's Encrypt
6. Re-sync DB status with real container state on startup, cleanup job for old resources
7. Improve frontend dashboard (logs, stop/restart/redeploy)
8. Docker Compose / multi-service full-stack support, monitoring and alerts

---

## 9. Notes for AI assistants working on this repo

- ES modules only (`import`/`export`). Node 20+.
- Keep the API non-blocking: heavy work (extract, build, run) belongs in the worker, never in a request handler.
- Do not reintroduce host port allocation, `/etc/hosts` edits, or nginx config writing. Routing is done only through Traefik labels on `devdock-net`.
- Every deployment query must filter by `user: req.user.userId`.
- Treat uploaded zips and their contents as hostile.
- Watch relative import paths; the folder layout has been reorganised several times.
- Keep responses and code changes minimal. The maintainer is on a limited token budget and prefers short, direct answers.