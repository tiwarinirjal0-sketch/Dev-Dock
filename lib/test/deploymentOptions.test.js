import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ENV_VARS,
  normalizeRootDir,
  parseDeploymentOptions,
  parseEnvInput,
} from '../../src/utils/deploymentOptions.js';

test('parses defaults when optional deployment fields are absent', () => {
  assert.deepEqual(parseDeploymentOptions({}), {
    rootDir: '',
    port: undefined,
    healthPath: '/',
    installCommand: undefined,
    buildCommand: undefined,
    startCommand: undefined,
    envEntries: [],
  });
});

test('parses and normalizes valid deployment options', () => {
  const options = parseDeploymentOptions({
    rootDir: ' ./apps/web/ ',
    port: '8080',
    healthPath: '/healthz',
    installCommand: ' pnpm install ',
    buildCommand: ' pnpm build ',
    startCommand: ' pnpm start ',
    env: JSON.stringify([
      { key: 'NODE_ENV', value: 'production', build: false },
      { key: 'VITE_API_URL', value: 'https://api.example.com', build: true },
    ]),
  });
  assert.equal(options.rootDir, 'apps/web');
  assert.equal(options.port, 8080);
  assert.equal(options.healthPath, '/healthz');
  assert.equal(options.installCommand, 'pnpm install');
  assert.equal(options.buildCommand, 'pnpm build');
  assert.equal(options.startCommand, 'pnpm start');
  assert.deepEqual(options.envEntries, [
    { key: 'NODE_ENV', value: 'production', build: false },
    { key: 'VITE_API_URL', value: 'https://api.example.com', build: true },
  ]);
});

test('normalizes root directories and rejects traversal or absolute paths', () => {
  assert.equal(normalizeRootDir(''), '');
  assert.equal(normalizeRootDir('.'), '');
  assert.equal(normalizeRootDir('./src/'), 'src');
  for (const bad of ['../outside', 'a/../../b', '/etc', 'C:/app', 'a\\b', 'a//b']) {
    assert.throws(() => normalizeRootDir(bad), { code: 'VALIDATION_ERROR' }, bad);
  }
});

test('validates ports within the unprivileged range', () => {
  assert.equal(parseDeploymentOptions({ port: '1024' }).port, 1024);
  assert.equal(parseDeploymentOptions({ port: 65535 }).port, 65535);
  for (const bad of ['80', '1023', '65536', 'abc', '80.5', '-1']) {
    assert.throws(() => parseDeploymentOptions({ port: bad }), { code: 'VALIDATION_ERROR' }, String(bad));
  }
});

test('validates health check paths', () => {
  assert.equal(parseDeploymentOptions({ healthPath: '' }).healthPath, '/');
  assert.equal(parseDeploymentOptions({ healthPath: '/ready?full=1' }).healthPath, '/ready?full=1');
  for (const bad of ['health', '/bad path', '/line\nbreak']) {
    assert.throws(() => parseDeploymentOptions({ healthPath: bad }), { code: 'VALIDATION_ERROR' });
  }
});

test('rejects multi-line or oversized commands and non-string fields', () => {
  assert.throws(() => parseDeploymentOptions({ buildCommand: 'npm ci\nrm -rf /' }), /single line/);
  assert.throws(() => parseDeploymentOptions({ startCommand: 'x'.repeat(501) }), /500 characters/);
  assert.throws(() => parseDeploymentOptions({ port: ['3000', '4000'] }), /single number/);
  assert.throws(() => parseDeploymentOptions({ rootDir: 42 }), /must be a string/);
});

test('accepts JSON env lists and objects with build flags', () => {
  assert.deepEqual(
    parseEnvInput(JSON.stringify({ FOO: 'bar', VITE_URL: { value: 'https://x', build: true } })),
    [
      { key: 'FOO', value: 'bar', build: false },
      { key: 'VITE_URL', value: 'https://x', build: true },
    ],
  );
  assert.deepEqual(parseEnvInput(''), []);
  assert.deepEqual(parseEnvInput('null'), []);
});

test('rejects invalid environment entries', () => {
  assert.throws(() => parseEnvInput('not-json'), /valid JSON/);
  assert.throws(() => parseEnvInput('42'), /list/);
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'PORT', value: '3000' }])),
    /PORT is managed by DevDock/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'BAD-KEY', value: 'x' }])),
    /Invalid environment variable name/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: '1' }, { key: 'A', value: '2' }])),
    /Duplicate environment variable/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: 123 }])),
    /must be a string/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: 'x'.repeat(4097) }])),
    /exceeds 4096 bytes/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: 'x', build: 'yes' }])),
    /build flag/,
  );
  const tooMany = Array.from({ length: MAX_ENV_VARS + 1 }, (_, i) => ({ key: `K${i}`, value: 'v' }));
  assert.throws(() => parseEnvInput(JSON.stringify(tooMany)), /At most 50 environment variables/);
});
