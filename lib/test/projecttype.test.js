import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generate, findRoot, parseDockerfilePort } from '../../services/dockerfileReturner.js';

async function projectDir(prefix) {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

async function writeFiles(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

test('generates a Node Dockerfile and uses production settings', async () => {
  const dir = await projectDir('devdock-node-');
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { start: 'node index.js' } }));
  const plan = await generate(dir);
  assert.equal(plan.kind, 'node');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /NODE_ENV=production/);
  assert.match(plan.dockerfile, /USER node/);
  assert.match(plan.dockerfile, /COPY package\.json package-lock\.json\*/);
});

test('findRoot rejects unsupported project directories', async () => {
  const dir = await projectDir('devdock-empty-');
  assert.equal(await findRoot(dir, ['package.json', 'Dockerfile']), null);
});

test('findRoot finds a nested project and ignores node_modules', async () => {
  const dir = await projectDir('devdock-root-');
  await writeFiles(dir, {
    'README.md': 'monorepo',
    'apps/web/package.json': '{}',
    'node_modules/pkg/package.json': '{}',
    'random/readme.txt': 'not a project',
  });
  await mkdir(path.join(dir, 'apps', 'web'), { recursive: true });
  const found = await findRoot(dir, ['package.json', 'Dockerfile']);
  assert.equal(found, path.join(dir, 'apps', 'web'));
});

test('reads the port from a custom Dockerfile and only after the last FROM', async () => {
  const dir = await projectDir('devdock-custom-');
  await writeFile(
    path.join(dir, 'Dockerfile'),
    'FROM node:20-alpine AS build\nEXPOSE 3000\nFROM node:20-alpine\nEXPOSE 8080\nCMD ["node", "index.js"]',
  );
  const plan = await generate(dir);
  assert.equal(plan.kind, 'custom');
  assert.equal(plan.port, 8080);
  assert.equal(parseDockerfilePort('FROM a\nEXPOSE 3000/tcp 4000'), 3000);
});

test('uses explicit port override and build-time env args for Node', async () => {
  const dir = await projectDir('devdock-node-env-');
  await writeFiles(dir, {
    '.nvmrc': '20\n',
    'package.json': JSON.stringify({ scripts: { start: 'node server.js' } }),
  });
  const plan = await generate(dir, {
    port: 4100,
    buildEnv: [{ key: 'VITE_API_URL', value: 'https://api.example.com' }],
  });
  assert.equal(plan.kind, 'node');
  assert.equal(plan.port, 4100);
  assert.match(plan.dockerfile, /FROM node:20-bookworm-slim/);
  assert.match(plan.dockerfile, /ARG VITE_API_URL\nENV VITE_API_URL=\$VITE_API_URL/);
  assert.match(plan.dockerfile, /EXPOSE 4100/);
  assert.match(plan.dockerfile, /CMD \["sh","-c","npm run start"\]/);
});

test('builds static SPAs with unprivileged nginx and custom port', async () => {
  const dir = await projectDir('devdock-static-spa-');
  await writeFiles(dir, {
    'package.json': JSON.stringify({
      scripts: { build: 'vite build' },
      devDependencies: { vite: '^6.0.0' },
    }),
    'index.html': '<div id="root"></div>',
  });
  const plan = await generate(dir, { port: 8123 });
  assert.equal(plan.kind, 'static');
  assert.equal(plan.port, 8123);
  assert.match(plan.dockerfile, /FROM nginxinc\/nginx-unprivileged:alpine/);
  assert.match(plan.dockerfile, /COPY devdock-nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf/);
  assert.match(plan.files['devdock-nginx.conf'], /listen 8123;/);
});

test('serves a plain static site on port 8080 by default', async () => {
  const dir = await projectDir('devdock-static-');
  await writeFile(path.join(dir, 'index.html'), '<h1>Hello</h1>');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'static');
  assert.equal(plan.port, 8080);
  assert.match(plan.files['devdock-nginx.conf'], /listen 8080;/);
});

test('generates a hardened Python FastAPI Dockerfile', async () => {
  const dir = await projectDir('devdock-python-');
  await writeFiles(dir, {
    'requirements.txt': 'fastapi==0.115.0\n',
    'main.py': 'from fastapi import FastAPI\napp = FastAPI()\n',
  });
  const plan = await generate(dir);
  assert.equal(plan.kind, 'python');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /FROM python:3\.12-slim-bookworm/);
  assert.match(plan.dockerfile, /PYTHONUNBUFFERED=1/);
  assert.match(plan.dockerfile, /python -m uvicorn main:app/);
  assert.match(plan.dockerfile, /uvicorn/);
  assert.match(plan.dockerfile, /USER app/);
});

test('detects Python version and copies requirements before source', async () => {
  const dir = await projectDir('devdock-python-order-');
  await writeFiles(dir, {
    '.python-version': '3.11.4\n',
    'requirements.txt': 'flask\n',
    'app.py': 'from flask import Flask\napp = Flask(__name__)\n',
  });
  const plan = await generate(dir);
  assert.equal(plan.kind, 'python');
  assert.match(plan.dockerfile, /FROM python:3\.11-slim-bookworm/);
  assert.ok(plan.dockerfile.indexOf('COPY requirements.txt') < plan.dockerfile.indexOf('COPY . .'));
  assert.match(plan.dockerfile, /python -m flask --app app:app run/);
});

test('generates a Go Dockerfile for cmd entrypoints and respects go.mod', async () => {
  const dir = await projectDir('devdock-go-');
  await writeFiles(dir, {
    'go.mod': 'module example.com/app\n\ngo 1.22\n',
    'cmd/server/main.go': 'package main\nfunc main() {}\n',
    'internal/other/other.go': 'package other\n',
  });
  const plan = await generate(dir, {
    buildEnv: [{ key: 'PUBLIC_FLAG', value: '1' }],
  });
  assert.equal(plan.kind, 'go');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /FROM golang:1\.22-bookworm AS builder/);
  assert.match(plan.dockerfile, /go build -o \/app\/app .*\.\/cmd\/server/);
  assert.match(plan.dockerfile, /ARG PUBLIC_FLAG\nENV PUBLIC_FLAG=\$PUBLIC_FLAG/);
  assert.match(plan.dockerfile, /USER app/);
});

test('generates a Go Dockerfile for a root main package', async () => {
  const dir = await projectDir('devdock-go-root-');
  await writeFiles(dir, {
    'go.mod': 'module example.com/app\n\ngo 1.23\n',
    'main.go': 'package main\nfunc main() {}\n',
  });
  const plan = await generate(dir);
  assert.equal(plan.kind, 'go');
  assert.match(plan.dockerfile, /go build -o \/app\/app \.\/(?:\s|$)/);
});
