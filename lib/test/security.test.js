import test from 'node:test';
import assert from 'node:assert/strict';
import { safeEntryPath } from '../../services/projectDetector.js';
import path from 'node:path';
import {
  normalizeRootDir,
  parseDeploymentOptions,
  parseEnvInput,
} from '../../src/utils/deploymentOptions.js';
import { normalizeSiteName } from '../../src/utils/siteName.js';
import { parseEncryptionKey, encryptEnv, decryptEnv, redactValues } from '../../src/utils/secrets.js';
import { validateEnvironment } from '../../src/config/environment.js';

// ---------------------------------------------------------------------------
// ZIP path-traversal security (defense in depth for hostile uploads)
// ---------------------------------------------------------------------------

test('rejects every ZIP path-traversal variant', () => {
  const root = path.resolve('/tmp/dewdock-project');
  const bad = [
    '../outside.txt',
    'src/../../outside.txt',
    'a/../../../etc/passwd',
    '/etc/passwd',
    '/absolute/path',
    'C:/Windows/System32/config',
    'D:\\evil.exe',
    'src\\outside.txt',
    'src\\..\\outside',
    '',
    '.',
    '..',
    './..',
    '..\\..',
  ];
  for (const entry of bad) {
    assert.throws(
      () => safeEntryPath(root, entry),
      /invalid path|escapes project directory/,
      `should reject ${JSON.stringify(entry)}`,
    );
  }
});

test('rejects ZIP entries that resolve outside via symlink-like segments', () => {
  const root = path.resolve('/tmp/dewdock-project');
  const bad = ['src/./../outside', 'src/././../../escape', 'a/../b/../../c'];
  for (const entry of bad) {
    assert.throws(
      () => safeEntryPath(root, entry),
      /invalid path|escapes project directory/,
      `should reject ${JSON.stringify(entry)}`,
    );
  }
});

test('accepts deeply nested but safe paths', () => {
  const root = path.resolve('/tmp/dewdock-project');
  const good = [
    'a/b/c/d/index.js',
    'package.json',
    'src/components/Button.jsx',
    'apps/web/package.json',
    'dist/index.html',
  ];
  for (const entry of good) {
    const result = safeEntryPath(root, entry);
    assert.ok(result.target.startsWith(`${root}${path.sep}`), `${entry} should stay inside root`);
    assert.ok(!result.target.includes('..'), `${entry} should not contain ..`);
  }
});

// ---------------------------------------------------------------------------
// Deployment option validation security
// ---------------------------------------------------------------------------

test('rejects root directory traversal and absolute paths', () => {
  for (const bad of [
    '../outside',
    'a/../../b',
    '/etc',
    'C:/app',
    'a\\b',
    'a//b',
    'src/../../etc',
    '..',
  ]) {
    assert.throws(
      () => normalizeRootDir(bad),
      { code: 'VALIDATION_ERROR' },
      `should reject rootDir ${JSON.stringify(bad)}`,
    );
  }
});

test('normalizes safe root directories', () => {
  assert.equal(normalizeRootDir(''), '');
  assert.equal(normalizeRootDir('.'), '');
  assert.equal(normalizeRootDir('./src/'), 'src');
  assert.equal(normalizeRootDir('apps/web'), 'apps/web');
  assert.equal(normalizeRootDir('  ./apps/web/  '), 'apps/web');
});

test('rejects ports outside the unprivileged range', () => {
  assert.equal(parseDeploymentOptions({ port: '1024' }).port, 1024);
  assert.equal(parseDeploymentOptions({ port: 65535 }).port, 65535);
  for (const bad of ['80', '1023', '65536', 'abc', '80.5', '-1', '0', '99999']) {
    assert.throws(
      () => parseDeploymentOptions({ port: bad }),
      { code: 'VALIDATION_ERROR' },
      `should reject port ${JSON.stringify(bad)}`,
    );
  }
});

test('rejects malformed health check paths', () => {
  assert.equal(parseDeploymentOptions({ healthPath: '' }).healthPath, '/');
  assert.equal(parseDeploymentOptions({ healthPath: '/healthz' }).healthPath, '/healthz');
  assert.equal(parseDeploymentOptions({ healthPath: '/ready?full=1' }).healthPath, '/ready?full=1');
  for (const bad of ['health', '/bad path', '/line\nbreak', '/tab\tbreak', '\\\\windows']) {
    assert.throws(
      () => parseDeploymentOptions({ healthPath: bad }),
      { code: 'VALIDATION_ERROR' },
      `should reject healthPath ${JSON.stringify(bad)}`,
    );
  }
});

test('rejects multi-line, oversized, and non-string commands', () => {
  assert.throws(
    () => parseDeploymentOptions({ buildCommand: 'npm ci\nrm -rf /' }),
    /single line/,
  );
  assert.throws(
    () => parseDeploymentOptions({ startCommand: 'x'.repeat(501) }),
    /500 characters/,
  );
  assert.throws(
    () => parseDeploymentOptions({ port: ['3000', '4000'] }),
    /single number/,
  );
  assert.throws(() => parseDeploymentOptions({ rootDir: 42 }), /must be a string/);
  assert.throws(() => parseDeploymentOptions({ env: ['not-an-array-of-objects'] }), /JSON string/);
});

// ---------------------------------------------------------------------------
// Environment variable validation security
// ---------------------------------------------------------------------------

test('rejects PORT as an environment variable', () => {
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'PORT', value: '3000' }])),
    /PORT is managed by DevDock/,
  );
});

test('rejects invalid env keys and duplicates', () => {
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'BAD-KEY', value: 'x' }])),
    /Invalid environment variable name/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: '123BAD', value: 'x' }])),
    /Invalid environment variable name/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: '1' }, { key: 'A', value: '2' }])),
    /Duplicate environment variable/,
  );
});

test('rejects non-string and oversized env values', () => {
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: 123 }])),
    /must be a string/,
  );
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: 'x'.repeat(4097) }])),
    /exceeds 4096 bytes/,
  );
});

test('rejects invalid build flag values and too many env vars', () => {
  assert.throws(
    () => parseEnvInput(JSON.stringify([{ key: 'A', value: 'x', build: 'yes' }])),
    /build flag/,
  );
  const tooMany = Array.from({ length: 51 }, (_, i) => ({ key: `K${i}`, value: 'v' }));
  assert.throws(
    () => parseEnvInput(JSON.stringify(tooMany)),
    /At most 50 environment variables/,
  );
});

test('rejects malformed JSON env input', () => {
  assert.throws(() => parseEnvInput('not-json'), /valid JSON/);
  assert.throws(() => parseEnvInput('42'), /list/);
});

// ---------------------------------------------------------------------------
// Site name validation security
// ---------------------------------------------------------------------------

test('normalizes valid site names', () => {
  assert.equal(normalizeSiteName('  Nirjal-Docs  '), 'nirjal-docs');
  assert.equal(normalizeSiteName('a-b-c'), 'a-b-c');
});

test('rejects invalid site names', () => {
  for (const bad of ['ni rjal', 'ab', 'name_1', '-leading', 'trailing-', 'a'.repeat(41)]) {
    assert.throws(
      () => normalizeSiteName(bad),
      { code: 'VALIDATION_ERROR' },
      `should reject site name ${JSON.stringify(bad)}`,
    );
  }
});

test('blocks reserved service subdomains', () => {
  const reserved = ['admin', 'api', 'app', 'assets', 'auth', 'dashboard', 'mail', 'status', 'support', 'www'];
  for (const name of reserved) {
    assert.throws(
      () => normalizeSiteName(name),
      /reserved/,
      `should block reserved site name ${name}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Encryption security
// ---------------------------------------------------------------------------

const VALID_KEY = '0123456789abcdef'.repeat(4);

test('parses valid hex and base64 encryption keys, rejects invalid ones', () => {
  const key = parseEncryptionKey(VALID_KEY);
  assert.equal(key.length, 32);
  assert.throws(() => parseEncryptionKey(''), /ENV_ENCRYPTION_KEY is required/);
  assert.throws(() => parseEncryptionKey(undefined), /ENV_ENCRYPTION_KEY is required/);
  assert.throws(() => parseEncryptionKey('not-valid!!!'), /64 hex characters/);
  assert.throws(() => parseEncryptionKey('f'.repeat(62)), /32 bytes/);
});

test('encrypts and decrypts env entries with AES-256-GCM', () => {
  const key = parseEncryptionKey(VALID_KEY);
  const entries = [
    { key: 'DATABASE_URL', value: 'postgres://user:pass@db/app', build: false },
    { key: 'VITE_API_URL', value: 'https://api.example.com', build: true },
  ];
  const secret = encryptEnv(entries, key);
  assert.equal(secret.alg, 'aes-256-gcm');
  assert.ok(secret.iv && secret.tag && secret.data);
  assert.ok(!JSON.stringify(secret).includes('postgres://'));
  assert.ok(!JSON.stringify(secret).includes('DATABASE_URL'));
  assert.deepEqual(decryptEnv(secret, key), entries);
  // Encryption is randomized: same input, different output.
  const second = encryptEnv(entries, key);
  assert.notEqual(second.data, secret.data);
});

test('returns null for empty env list and handles null decrypt', () => {
  const key = parseEncryptionKey(VALID_KEY);
  assert.equal(encryptEnv([], key), null);
  assert.deepEqual(decryptEnv(null, key), []);
  assert.deepEqual(decryptEnv(undefined, key), []);
});

test('fails clearly with a wrong key or tampered payload', () => {
  const key = parseEncryptionKey(VALID_KEY);
  const secret = encryptEnv([{ key: 'A', value: 'secret', build: false }], key);
  const wrongKey = parseEncryptionKey('f'.repeat(64));
  assert.throws(() => decryptEnv(secret, wrongKey), /could not be decrypted/i);
  assert.throws(
    () => decryptEnv({ ...secret, data: Buffer.from('tampered').toString('base64') }, key),
    /could not be decrypted/i,
  );
});

test('redactValues removes known secrets longest-first', () => {
  const text = 'error: token abc123 and abc123456789 leaked';
  assert.equal(
    redactValues(text, ['abc123', 'abc123456789', '', null, 'abc123456789']),
    'error: token [redacted] and [redacted] leaked',
  );
  assert.equal(redactValues('', ['secret']), '');
  assert.equal(redactValues('no secrets here', []), 'no secrets here');
});

// ---------------------------------------------------------------------------
// Environment validation (production readiness)
// ---------------------------------------------------------------------------

test('accepts development environment defaults', () => {
  const prev = {};
  for (const k of ['NODE_ENV', 'MONGO_URI', 'JWT_SECRET_KEY', 'ENV_ENCRYPTION_KEY']) {
    prev[k] = process.env[k];
    delete process.env[k];
  }
  try {
    process.env.NODE_ENV = 'development';
    process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/test';
    process.env.JWT_SECRET_KEY = 'development-secret';
    process.env.ENV_ENCRYPTION_KEY = VALID_KEY;
    const config = validateEnvironment();
    assert.equal(config.isProduction, false);
    assert.equal(config.port, 5000);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('rejects missing encryption key', () => {
  const prev = {};
  for (const k of ['NODE_ENV', 'MONGO_URI', 'JWT_SECRET_KEY', 'ENV_ENCRYPTION_KEY']) {
    prev[k] = process.env[k];
    delete process.env[k];
  }
  try {
    process.env.NODE_ENV = 'development';
    process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/test';
    process.env.JWT_SECRET_KEY = 'development-secret';
    assert.throws(() => validateEnvironment(), /ENV_ENCRYPTION_KEY is required/);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('rejects weak production JWT secret', () => {
  const prev = {};
  for (const k of ['NODE_ENV', 'MONGO_URI', 'JWT_SECRET_KEY', 'ENV_ENCRYPTION_KEY', 'BASE_DOMAIN']) {
    prev[k] = process.env[k];
    delete process.env[k];
  }
  try {
    process.env.NODE_ENV = 'production';
    process.env.MONGO_URI = 'mongodb://mongo:27017/devdock';
    process.env.JWT_SECRET_KEY = 'short';
    process.env.ENV_ENCRYPTION_KEY = VALID_KEY;
    process.env.BASE_DOMAIN = 'example.com';
    assert.throws(() => validateEnvironment(), /32 characters/);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
