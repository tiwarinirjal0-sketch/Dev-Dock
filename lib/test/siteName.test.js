import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSiteName } from '../../src/utils/siteName.js';

test('normalizes a valid site name for a subdomain', () => {
  assert.equal(normalizeSiteName('  Nirjal-Docs  '), 'nirjal-docs');
});

test('rejects invalid site name characters and lengths', () => {
  assert.throws(() => normalizeSiteName('ni rjal'), { code: 'VALIDATION_ERROR' });
  assert.throws(() => normalizeSiteName('ab'), { code: 'VALIDATION_ERROR' });
  assert.throws(() => normalizeSiteName('name_1'), { code: 'VALIDATION_ERROR' });
});

test('prevents reserving service subdomains', () => {
  assert.throws(() => normalizeSiteName('api'), /reserved/);
});
