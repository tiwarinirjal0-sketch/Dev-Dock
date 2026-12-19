import test from 'node:test';
import assert from 'node:assert/strict';
import AppError, { ValidationError, DeploymentLimitError } from '../../src/error/App.error.js';
import DatabaseError from '../../src/error/Database.error.js';

test('AppError carries status, code, and operational metadata', () => {
  const error = new AppError('failed', { statusCode: 418, code: 'TEST_ERROR' });
  assert.equal(error.statusCode, 418);
  assert.equal(error.code, 'TEST_ERROR');
  assert.equal(error.isOperational, true);
});

test('ValidationError uses HTTP 400', () => {
  const error = new ValidationError('Invalid input', [{ field: 'email', message: 'required' }]);
  assert.equal(error.statusCode, 400);
  assert.equal(error.code, 'VALIDATION_ERROR');
  assert.equal(error.details[0].field, 'email');
});

test('DeploymentLimitError reports the configured limit', () => {
  const error = new DeploymentLimitError(3);
  assert.equal(error.statusCode, 429);
  assert.equal(error.code, 'DEPLOYMENT_LIMIT_REACHED');
  assert.equal(error.limit, 3);
});

test('DatabaseError uses service unavailable', () => {
  const error = new DatabaseError('database down', new Error('connection refused'));
  assert.equal(error.statusCode, 503);
  assert.equal(error.code, 'DATABASE_ERROR');
  assert.equal(error.cause.message, 'connection refused');
});
