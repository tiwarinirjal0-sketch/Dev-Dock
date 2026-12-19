import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generate, findRoot } from '../../services/dockerfileReturner.js';

test('generates a Node Dockerfile and uses production settings', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devdock-node-'));
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { start: 'node index.js' } }));
  const plan = await generate(dir);
  assert.equal(plan.kind, 'node');
  assert.equal(plan.port, 3000);
  assert.match(plan.dockerfile, /NODE_ENV=production/);
  assert.match(plan.dockerfile, /USER node/);
});

test('findRoot rejects unsupported project directories', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devdock-empty-'));
  assert.equal(await findRoot(dir, ['package.json', 'Dockerfile']), null);
});

test('reads the port from a custom Dockerfile', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devdock-custom-'));
  await writeFile(path.join(dir, 'Dockerfile'), 'FROM node:20-alpine\nEXPOSE 8080\nCMD ["node", "index.js"]');
  const plan = await generate(dir);
  assert.equal(plan.kind, 'custom');
  assert.equal(plan.port, 8080);
});