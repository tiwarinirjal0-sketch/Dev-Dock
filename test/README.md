# DevDock Test Suite

## Overview

The test suite validates that DevDock can accept a ZIP archive, detect the project type,
generate a hardened Dockerfile, and deploy it as an isolated container. Tests are split
into two categories:

- **Unit tests** — run without Docker, Redis, or MongoDB. Safe for CI and local dev.
- **Integration tests** — require Docker, Redis, MongoDB, and Traefik. Run in production-like CI.

## Sample project fixtures

Located in `test/fixtures/projects/`. Each folder is a minimal, real project of a supported type:

| Folder | Type | Builder |
|---|---|---|
| `node-server/` | Node.js + Express | Native Node generator |
| `node-static/` | Vite SPA + `index.html` | Native static generator |
| `static-html/` | Plain `index.html` | Native static generator (port 8080) |
| `python-fastapi/` | FastAPI + `requirements.txt` | Native Python generator |
| `python-flask/` | Flask + `app.py` | Native Python generator |
| `go-server/` | Go + `go.mod`, `cmd/server/main.go` | Native Go generator |
| `custom-dockerfile/` | User-supplied `Dockerfile` | Custom Dockerfile passthrough |
| `nested-project/` | App in `apps/web/` | Nested root detection |
| `unsupported/` | Random text/CSV files | Should be rejected |

## Test files

| File | What it covers | Needs Docker? |
|---|---|---|
| `lib/test/fullPipeline.test.js` | Project-type detection, Dockerfile generation, port overrides, custom commands, build args, ZIP creation, ZIP traversal safety | No |
| `lib/test/security.test.js` | Path-traversal rejection, option validation, env-var validation, site-name validation, encryption (AES-256-GCM), env validation | No |
| `lib/test/projecttype.test.js` | Existing: `generate()`, `findRoot()`, `parseDockerfilePort()` | No |
| `lib/test/deploymentOptions.test.js` | Existing: deployment option parsing and validation | No |
| `lib/test/siteName.test.js` | Existing: site name normalization | No |
| `lib/test/secrets.test.js` | Existing: env encryption/decryption | No |
| `lib/test/environment.test.js` | Existing: environment variable validation | No |
| `lib/test/archive.test.js` | Existing: ZIP entry path safety | No |
| `lib/test/errors.test.js` | Existing: error classes | No |
| `lib/test/db.test.js` | MongoDB connection | MongoDB only |

## Running tests

### Unit tests only (fast, no Docker)

```bash
npm test
```

This runs all `*.test.js` files under `lib/test/`. Most are pure unit tests that run in a few seconds.

### Specific test files

```bash
node --test lib/test/fullPipeline.test.js lib/test/security.test.js
```

### Production CI

The GitHub Actions workflow (`.github/workflows/test.yml`) runs on every push and PR. It:

1. Starts MongoDB and Redis service containers
2. Creates the `devdock-net` Docker network
3. Starts Traefik (for worker integration tests)
4. Runs the full test suite
5. Cleans up on completion

## Adding a new sample project

1. Create a folder under `test/fixtures/projects/<name>/`
2. Add a real, minimal project (e.g. `package.json` + entry point)
3. Add a test case in `lib/test/fullPipeline.test.js` that calls `generate(dir)` and asserts the expected `kind`, `port`, and Dockerfile contents
4. Add expected files to the `expectedFiles()` helper if you want ZIP-content verification

## Writing production-safe tests

- Never assert on raw secret values — they are encrypted at rest
- Always test rejection of path traversal (`../`, absolute paths, `..`, drive letters)
- Always test port bounds (1024–65535 only)
- Always test that `PORT` is blocked as an environment variable
- Test that unsupported project types return `null` from `generate()`
- Keep tests independent and deterministic (use `os.tmpdir()` + `mkdtemp`, clean up after)
