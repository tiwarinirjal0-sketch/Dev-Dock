import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  generate,
  findRoot,
  parseDockerfilePort,
} from '../../services/dockerfileReturner.js';
import { safeEntryPath } from '../../services/projectDetector.js';
import { makeZip, collectFiles, listZipEntries } from '../../test/fixtures/makeZip.js';

const FIXTURES_DIR = path.resolve('test/fixtures/projects');

async function readDirFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = new Set();
  for (const entry of entries) {
    if (entry.isFile()) files.add(entry.name);
  }
  return files;
}

function projectPath(name) {
  return path.join(FIXTURES_DIR, name);
}

// ---------------------------------------------------------------------------
// Project-type detection tests (no Docker required)
// ---------------------------------------------------------------------------

test('detects a Node.js server project (package.json with start script)', async () => {
  const dir = projectPath('node-server');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'node');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /FROM node:/);
  assert.match(plan.dockerfile, /USER node/);
  assert.match(plan.dockerfile, /EXPOSE 3000/);
  assert.match(plan.dockerfile, /npm run start/);
});

test('detects a Node.js static SPA (vite + index.html)', async () => {
  const dir = projectPath('node-static');
  const plan = await generate(dir, { port: 8123 });
  assert.equal(plan.kind, 'static');
  assert.equal(plan.port, 8123);
  assert.match(plan.dockerfile, /FROM nginxinc\/nginx-unprivileged:alpine/);
  assert.match(plan.dockerfile, /EXPOSE 8123/);
  assert.ok(plan.files['devdock-nginx.conf']);
  assert.match(plan.files['devdock-nginx.conf'], /listen 8123;/);
});

test('detects a plain static HTML site (index.html only, default port 8080)', async () => {
  const dir = projectPath('static-html');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'static');
  assert.equal(plan.port, 8080);
  assert.match(plan.dockerfile, /FROM nginxinc\/nginx-unprivileged:alpine/);
  assert.match(plan.files['devdock-nginx.conf'], /listen 8080;/);
});

test('detects a Python FastAPI project', async () => {
  const dir = projectPath('python-fastapi');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'python');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /FROM python:3\.12-slim-bookworm/);
  assert.match(plan.dockerfile, /PYTHONUNBUFFERED=1/);
  assert.match(plan.dockerfile, /python -m uvicorn main:app/);
  assert.match(plan.dockerfile, /USER app/);
  assert.match(plan.dockerfile, /EXPOSE 3000/);
});

test('detects a Python Flask project', async () => {
  const dir = projectPath('python-flask');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'python');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /python -m flask --app app:app run/);
  assert.match(plan.dockerfile, /USER app/);
});

test('detects a Go project with cmd/server entrypoint', async () => {
  const dir = projectPath('go-server');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'go');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /FROM golang:1\.22-bookworm AS builder/);
  assert.match(plan.dockerfile, /go build -o \/app\/app .*\.\/cmd\/server/);
  assert.match(plan.dockerfile, /USER app/);
  assert.match(plan.dockerfile, /EXPOSE 3000/);
});

test('detects a Go project with a root main package', async () => {
  const dir = projectPath('go-server');
  const rootGoDir = await mkdtempNestedGo();
  try {
    const plan = await generate(rootGoDir);
    assert.equal(plan.kind, 'go');
    assert.match(plan.dockerfile, /go build -o \/app\/app \.\/(?:\s|$)/);
  } finally {
    await rm(rootGoDir, { recursive: true, force: true });
  }
});

async function mkdtempNestedGo() {
  const { mkdtemp } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devdock-go-root-'));
  await writeFile(path.join(dir, 'go.mod'), 'module example.com/app\n\ngo 1.23\n');
  await writeFile(path.join(dir, 'main.go'), 'package main\nfunc main() {}\n');
  return dir;
}

test('uses a custom Dockerfile as-is when present', async () => {
  const dir = projectPath('custom-dockerfile');
  const plan = await generate(dir, { port: 4100 });
  assert.equal(plan.kind, 'custom');
  assert.equal(plan.port, 4100);
  assert.equal(plan.dockerfile, null);
  // Port override is used for health checks / routing even for custom Dockerfiles.
  assert.equal(typeof plan.port, 'number');
});

test('resolves a nested project root (apps/web) and ignores top-level README', async () => {
  const dir = projectPath('nested-project');
  const found = await findRoot(dir, ['package.json', 'Dockerfile'], { maxDepth: 4 });
  assert.equal(found, path.join(dir, 'apps', 'web'));
});

test('parses the port from the last EXPOSE in a multi-stage Dockerfile', async () => {
  const dir = await mkdtempDockerfile();
  try {
    const plan = await generate(dir);
    assert.equal(plan.kind, 'custom');
    assert.equal(plan.port, 8080);
    assert.equal(parseDockerfilePort('FROM a\nEXPOSE 3000/tcp 4000'), 3000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function mkdtempDockerfile() {
  const { mkdtemp } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devdock-dockerfile-'));
  await writeFile(
    path.join(dir, 'Dockerfile'),
    'FROM node:20-alpine AS build\nEXPOSE 3000\nFROM node:20-alpine\nEXPOSE 8080\nCMD ["node", "index.js"]',
  );
  return dir;
}

test('returns null for unsupported project types (caller must surface a clear error)', async () => {
  const dir = projectPath('unsupported');
  const plan = await generate(dir);
  assert.equal(plan, null);
});

test('applies explicit port override for Node projects', async () => {
  const dir = projectPath('node-server');
  const plan = await generate(dir, { port: 4100 });
  assert.equal(plan.kind, 'node');
  assert.equal(plan.port, 4100);
  assert.match(plan.dockerfile, /EXPOSE 4100/);
});

test('applies explicit port override for Python projects', async () => {
  const dir = projectPath('python-fastapi');
  const plan = await generate(dir, { port: 8080 });
  assert.equal(plan.kind, 'python');
  assert.equal(plan.port, 8080);
  assert.match(plan.dockerfile, /ENV PORT=8080/);
  assert.match(plan.dockerfile, /EXPOSE 8080/);
});

test('applies explicit port override for Go projects', async () => {
  const dir = projectPath('go-server');
  const plan = await generate(dir, { port: 9090 });
  assert.equal(plan.kind, 'go');
  assert.equal(plan.port, 9090);
  assert.match(plan.dockerfile, /ENV PORT=9090/);
  assert.match(plan.dockerfile, /EXPOSE 9090/);
});

test('honors custom start command for Node projects', async () => {
  const dir = projectPath('node-server');
  const plan = await generate(dir, { startCommand: 'node server.js' });
  assert.equal(plan.kind, 'node');
  assert.match(plan.dockerfile, /CMD \["sh","-c","node server.js"\]/);
});

test('honors custom build command for static SPA projects', async () => {
  const dir = projectPath('node-static');
  const plan = await generate(dir, { buildCommand: 'vite build --base=/app/' });
  assert.equal(plan.kind, 'static');
  assert.match(plan.dockerfile, /RUN vite build --base=\/app\//);
});

test('includes build-time env args in generated Dockerfiles', async () => {
  const dir = projectPath('node-server');
  const plan = await generate(dir, {
    port: 4100,
    buildEnv: [{ key: 'VITE_API_URL', value: 'https://api.example.com' }],
  });
  assert.match(plan.dockerfile, /ARG VITE_API_URL\nENV VITE_API_URL=\$VITE_API_URL/);
});

// ---------------------------------------------------------------------------
// ZIP creation and content verification tests
// ---------------------------------------------------------------------------

test('creates a ZIP from each sample project and lists its entries', async () => {
  const projects = [
    'node-server',
    'node-static',
    'static-html',
    'python-fastapi',
    'python-flask',
    'go-server',
    'custom-dockerfile',
    'nested-project',
    'unsupported',
  ];

  for (const name of projects) {
    const dir = projectPath(name);
    const zipPath = path.join(os.tmpdir(), `devdock-test-${name}.zip`);
    try {
      await makeZip(dir, zipPath);
      const entries = await listZipEntries(zipPath);
      assert.ok(entries.length > 0, `${name} ZIP should contain at least one entry`);

      // Confirm expected key files are present.
      const expected = expectedFiles(name);
      for (const file of expected) {
        assert.ok(
          entries.includes(file) || entries.includes(`./${file}`),
          `${name} ZIP should contain ${file}`,
        );
      }
    } finally {
      await rm(zipPath, { force: true }).catch(() => {});
    }
  }
});

function expectedFiles(name) {
  const map = {
    'node-server': ['package.json', 'index.js'],
    'node-static': ['package.json', 'index.html', 'vite.config.js'],
    'static-html': ['index.html'],
    'python-fastapi': ['requirements.txt', 'main.py'],
    'python-flask': ['requirements.txt', 'app.py'],
    'go-server': ['go.mod', 'cmd/server/main.go'],
    'custom-dockerfile': ['Dockerfile', 'package.json', 'index.js'],
    'nested-project': ['apps/web/package.json', 'apps/web/index.js', 'README.md'],
    'unsupported': ['random.txt', 'data.csv'],
  };
  return map[name] || [];
}

test('safeEntryPath rejects ZIP traversal and absolute paths', () => {
  const root = path.resolve('/tmp/dewdock-project');
  const bad = [
    '../outside.txt',
    'src/../../outside.txt',
    '/etc/passwd',
    'C:/outside.txt',
    'src\\outside.txt',
    'src/./file',
    '',
  ];
  for (const entry of bad) {
    assert.throws(
      () => safeEntryPath(root, entry),
      /invalid path|escapes project directory/,
      `should reject ${JSON.stringify(entry)}`,
    );
  }
});

test('safeEntryPath accepts normal nested paths', () => {
  const root = path.resolve('/tmp/dewdock-project');
  const result = safeEntryPath(root, 'src/index.html');
  assert.equal(result.target, path.join(root, 'src', 'index.html'));
  assert.equal(result.isDirectory, false);

  const dirResult = safeEntryPath(root, 'src/');
  assert.equal(dirResult.isDirectory, true);
});

// ---------------------------------------------------------------------------
// End-to-end style: verify generated Dockerfiles contain required hardening
// ---------------------------------------------------------------------------

test('generated Node Dockerfile runs as non-root and exposes the correct port', async () => {
  const dir = projectPath('node-server');
  const plan = await generate(dir, { port: 3000 });
  assert.match(plan.dockerfile, /USER node/);
  assert.match(plan.dockerfile, /ENV NODE_ENV=production PORT=3000/);
  assert.match(plan.dockerfile, /EXPOSE 3000/);
});

test('generated Python Dockerfile runs as non-root app user', async () => {
  const dir = projectPath('python-fastapi');
  const plan = await generate(dir);
  assert.match(plan.dockerfile, /USER app/);
  assert.match(plan.dockerfile, /ENV PORT=3000/);
});

test('generated Go Dockerfile runs as non-root app user', async () => {
  const dir = projectPath('go-server');
  const plan = await generate(dir);
  assert.match(plan.dockerfile, /USER app/);
  assert.match(plan.dockerfile, /ENV PORT=3000/);
});

test('generated static Dockerfile uses unprivileged nginx image', async () => {
  const dir = projectPath('static-html');
  const plan = await generate(dir);
  assert.match(plan.dockerfile, /FROM nginxinc\/nginx-unprivileged:alpine/);
  assert.match(plan.dockerfile, /COPY devdock-nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf/);
});
