import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnvironment } from '../../src/config/environment.js';

const VALID_KEY = 'a'.repeat(64);

function withEnv(overrides, fn) {
  const previous = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('environment validator accepts development defaults', () => {
  withEnv({
    NODE_ENV: 'development',
    MONGO_URI: 'mongodb://127.0.0.1:27017/test',
    JWT_SECRET_KEY: 'development-secret',
    ENV_ENCRYPTION_KEY: VALID_KEY,
  }, () => {
    const config = validateEnvironment();
    assert.equal(config.isProduction, false);
    assert.equal(config.port, 5000);
  });
});

test('environment validator requires an encryption key', () => {
  withEnv({
    NODE_ENV: 'development',
    MONGO_URI: 'mongodb://127.0.0.1:27017/test',
    JWT_SECRET_KEY: 'development-secret',
    ENV_ENCRYPTION_KEY: undefined,
  }, () => {
    assert.throws(() => validateEnvironment(), /ENV_ENCRYPTION_KEY is required/);
  });
});

test('environment validator rejects a malformed encryption key', () => {
  withEnv({
    NODE_ENV: 'development',
    MONGO_URI: 'mongodb://127.0.0.1:27017/test',
    JWT_SECRET_KEY: 'development-secret',
    ENV_ENCRYPTION_KEY: 'not-a-valid-key',
  }, () => {
    assert.throws(() => validateEnvironment(), /ENV_ENCRYPTION_KEY/);
  });
});

test('environment validator rejects a weak production JWT secret', () => {
  withEnv({
    NODE_ENV: 'production',
    MONGO_URI: 'mongodb://mongo:27017/devdock',
    JWT_SECRET_KEY: 'short',
    ENV_ENCRYPTION_KEY: VALID_KEY,
    BASE_DOMAIN: 'example.com',
  }, () => {
    assert.throws(() => validateEnvironment(), /32 characters/);
  });
});
