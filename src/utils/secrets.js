import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import AppError from '../error/App.error.js';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

function configError(message) {
  return new AppError(message, { code: 'CONFIG_ERROR', statusCode: 500, isOperational: true });
}

export function parseEncryptionKey(value = process.env.ENV_ENCRYPTION_KEY) {
  if (typeof value !== 'string' || !value.trim()) {
    throw configError('ENV_ENCRYPTION_KEY is required (64 hex characters or base64-encoded 32 bytes)');
  }
  const raw = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');

  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw configError('ENV_ENCRYPTION_KEY must be 64 hex characters or base64-encoded 32 bytes');
  }
  const key = Buffer.from(normalized, 'base64');
  if (key.length !== 32) {
    throw configError('ENV_ENCRYPTION_KEY must decode to exactly 32 bytes');
  }
  return key;
}

export function assertEncryptionKey() {
  return parseEncryptionKey();
}

export function encryptEnv(entries, key = parseEncryptionKey()) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(entries), 'utf8'),
    cipher.final(),
  ]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
    alg: ALGORITHM,
  };
}

export function decryptEnv(secret, key = parseEncryptionKey()) {
  if (!secret || !secret.data) return [];
  try {
    const iv = Buffer.from(secret.iv, 'base64');
    const tag = Buffer.from(secret.tag, 'base64');
    const data = Buffer.from(secret.data, 'base64');
    if (iv.length !== IV_BYTES || tag.length !== 16) throw new Error('Invalid encrypted payload');
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    const entries = JSON.parse(decrypted);
    if (!Array.isArray(entries)) throw new Error('Invalid environment payload');
    return entries;
  } catch {
    throw configError('Saved deployment environment could not be decrypted. Check ENV_ENCRYPTION_KEY.');
  }
}

export function redactValues(text, values = []) {
  if (typeof text !== 'string' || !text) return '';
  const unique = [...new Set(values.filter((value) => typeof value === 'string' && value.length > 0))]
    .sort((a, b) => b.length - a.length);
  let result = text;
  for (const value of unique) {
    result = result.split(value).join('[redacted]');
  }
  return result;
}
