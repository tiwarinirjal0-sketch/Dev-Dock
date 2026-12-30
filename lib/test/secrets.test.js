import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptEnv,
  encryptEnv,
  parseEncryptionKey,
  redactValues,
} from '../../src/utils/secrets.js';

const KEY_HEX = '0123456789abcdef'.repeat(4);
const KEY_BASE64 = Buffer.alloc(32, 7).toString('base64');

test('parses 64-character hex and base64 32-byte encryption keys', () => {
  assert.deepEqual(parseEncryptionKey(KEY_HEX), Buffer.from(KEY_HEX, 'hex'));
  assert.deepEqual(parseEncryptionKey(KEY_BASE64), Buffer.alloc(32, 7));
});

test('rejects missing, malformed, or wrong-size encryption keys', () => {
  assert.throws(() => parseEncryptionKey(''), /ENV_ENCRYPTION_KEY is required/);
  assert.throws(() => parseEncryptionKey(undefined), /ENV_ENCRYPTION_KEY is required/);
  assert.throws(() => parseEncryptionKey('not-valid!!!'), /64 hex characters/);
  assert.throws(() => parseEncryptionKey(Buffer.alloc(16).toString('base64')), /32 bytes/);
});

test('encrypts and decrypts environment entries with AES-256-GCM', () => {
  const key = parseEncryptionKey(KEY_HEX);
  const entries = [
    { key: 'DATABASE_URL', value: 'postgres://user:pass@db/app', build: false },
    { key: 'VITE_API_URL', value: 'https://api.example.com', build: true },
  ];
  const secret = encryptEnv(entries, key);
  assert.equal(secret.alg, 'aes-256-gcm');
  assert.ok(secret.iv && secret.tag && secret.data);
  assert.ok(!secret.data.includes('DATABASE_URL'));
  assert.ok(!JSON.stringify(secret).includes('postgres://'));
  assert.deepEqual(decryptEnv(secret, key), entries);

  const second = encryptEnv(entries, key);
  assert.notEqual(second.data, secret.data);
});

test('encryptEnv returns null for an empty list', () => {
  assert.equal(encryptEnv([], parseEncryptionKey(KEY_HEX)), null);
  assert.deepEqual(decryptEnv(null, parseEncryptionKey(KEY_HEX)), []);
});

test('decryptEnv fails clearly with a wrong key or tampered payload', () => {
  const key = parseEncryptionKey(KEY_HEX);
  const secret = encryptEnv([{ key: 'A', value: 'secret', build: false }], key);
  const wrongKey = parseEncryptionKey('f'.repeat(64));
  assert.throws(() => decryptEnv(secret, wrongKey), /could not be decrypted/i);
  assert.throws(
    () => decryptEnv({ ...secret, data: Buffer.from('tampered').toString('base64') }, key),
    /could not be decrypted/i,
  );
});

test('redactValues removes known secret values longest first', () => {
  const text = 'error: token abc123 and abc123456789 leaked';
  assert.equal(
    redactValues(text, ['abc123', 'abc123456789', '', null, 'abc123456789']),
    'error: token [redacted] and [redacted] leaked',
  );
  assert.equal(redactValues('', ['secret']), '');
});
