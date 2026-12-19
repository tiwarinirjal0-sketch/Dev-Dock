import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnvironment } from '../../src/config/environment.js';

test('environment validator accepts development defaults', () => {
  process.env.NODE_ENV = 'development';
  process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/test';
  process.env.JWT_SECRET_KEY = 'development-secret';
  const config = validateEnvironment();
  assert.equal(config.isProduction, false);
  assert.equal(config.port, 5000);
});

test('environment validator rejects a weak production JWT secret', () => {
  process.env.NODE_ENV = 'production';
  process.env.MONGO_URI = 'mongodb://mongo:27017/devdock';
  process.env.JWT_SECRET_KEY = 'short';
  process.env.BASE_DOMAIN = 'example.com';
  assert.throws(() => validateEnvironment(), /32 characters/);
});
