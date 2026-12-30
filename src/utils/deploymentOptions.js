import { ValidationError } from '../error/App.error.js';

export const MAX_ENV_VARS = 50;
export const MAX_ENV_VALUE_BYTES = 4096;
export const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const MIN_PORT = 1024;
export const MAX_PORT = 65535;

const COMMAND_MAX = 500;
const ROOT_MAX = 200;
const HEALTH_PATH_MAX = 200;

function invalid(message, field) {
  return new ValidationError(message, [{ field, message }]);
}

function readField(body, field) {
  const value = body?.[field];
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) throw invalid(`${field} must be a single value`, field);
  if (typeof value !== 'string') throw invalid(`${field} must be a string`, field);
  return value;
}

function parseCommand(body, field, label) {
  const value = readField(body, field).trim();
  if (!value) return undefined;
  if (value.length > COMMAND_MAX) throw invalid(`${label} must be ${COMMAND_MAX} characters or fewer`, field);
  if (/[\0\r\n]/.test(value)) throw invalid(`${label} must be a single line without control characters`, field);
  return value;
}

export function normalizeRootDir(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw invalid('Root directory must be a string', 'rootDir');
  let dir = value.trim();
  if (!dir || dir === '.') return '';
  if (dir.includes('\\') || dir.includes('\0')) throw invalid('Root directory must use forward slashes', 'rootDir');
  if (dir.startsWith('/') || /^[a-zA-Z]:/.test(dir)) throw invalid('Root directory must be relative to the archive root', 'rootDir');
  dir = dir.replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!dir) return '';
  const segments = dir.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw invalid('Root directory contains an invalid path segment', 'rootDir');
  }
  if (dir.length > ROOT_MAX) throw invalid(`Root directory must be ${ROOT_MAX} characters or fewer`, 'rootDir');
  return dir;
}

function parsePort(value) {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) throw invalid('Port must be a single number', 'port');
  const raw = typeof value === 'number' ? String(value) : String(value).trim();
  if (!raw) return undefined;
  if (!/^\d+$/.test(raw)) throw invalid('Port must be a whole number', 'port');
  const port = Number(raw);
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    throw invalid(`Port must be between ${MIN_PORT} and ${MAX_PORT} (unprivileged containers)`, 'port');
  }
  return port;
}

function parseHealthPath(value) {
  if (value === undefined || value === null) return '/';
  if (Array.isArray(value)) throw invalid('Health check path must be a single value', 'healthPath');
  const raw = String(value).trim();
  if (!raw) return '/';
  if (raw.length > HEALTH_PATH_MAX) throw invalid(`Health check path must be ${HEALTH_PATH_MAX} characters or fewer`, 'healthPath');
  if (!raw.startsWith('/') || /[\s\0]/.test(raw)) {
    throw invalid('Health check path must start with / and contain no whitespace', 'healthPath');
  }
  return raw;
}

function parseEnvValue(value, key) {
  if (typeof value !== 'string') throw invalid(`Value for ${key} must be a string`, 'env');
  if (Buffer.byteLength(value, 'utf8') > MAX_ENV_VALUE_BYTES) {
    throw invalid(`Value for ${key} exceeds ${MAX_ENV_VALUE_BYTES} bytes`, 'env');
  }
  if (value.includes('\0')) throw invalid(`Value for ${key} contains a null byte`, 'env');
  return value;
}

export function parseEnvInput(raw) {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) throw invalid('Environment variables must be sent as a JSON string', 'env');
  if (typeof raw === 'object') return validateEnvEntries(Object.entries(raw).map(([key, value]) => ({ key, value, build: false })));
  if (typeof raw !== 'string') throw invalid('Environment variables must be sent as JSON', 'env');
  if (!raw.trim()) return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalid('Environment variables must be valid JSON', 'env');
  }

  if (parsed === null) return [];
  if (Array.isArray(parsed)) return validateEnvEntries(parsed);
  if (typeof parsed === 'object') {
    return validateEnvEntries(Object.entries(parsed).map(([key, value]) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return { key, value: value.value, build: Boolean(value.build) };
      }
      return { key, value, build: false };
    }));
  }
  throw invalid('Environment variables must be a list of { key, value } entries', 'env');
}

function validateEnvEntries(entries) {
  if (!Array.isArray(entries)) throw invalid('Environment variables must be a list', 'env');
  if (entries.length > MAX_ENV_VARS) throw invalid(`At most ${MAX_ENV_VARS} environment variables are allowed`, 'env');

  const seen = new Set();
  const result = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw invalid('Each environment variable must be an object with key and value', 'env');
    }
    if (typeof entry.key !== 'string' || !ENV_KEY_PATTERN.test(entry.key) || entry.key.length > 128) {
      throw invalid(`Invalid environment variable name at entry ${index + 1}`, 'env');
    }
    if (entry.key === 'PORT') throw invalid('PORT is managed by DevDock and cannot be set as an environment variable', 'env');
    if (seen.has(entry.key)) throw invalid(`Duplicate environment variable: ${entry.key}`, 'env');
    seen.add(entry.key);
    const value = parseEnvValue(entry.value, entry.key);
    if (entry.build !== undefined && typeof entry.build !== 'boolean') {
      throw invalid(`The build flag for ${entry.key} must be true or false`, 'env');
    }
    result.push({ key: entry.key, value, build: Boolean(entry.build) });
  }
  return result;
}

export function parseDeploymentOptions(body = {}) {
  const rootDir = normalizeRootDir(readField(body, 'rootDir'));
  const port = parsePort(body.port);
  const healthPath = parseHealthPath(body.healthPath);
  const installCommand = parseCommand(body, 'installCommand', 'Install command');
  const buildCommand = parseCommand(body, 'buildCommand', 'Build command');
  const startCommand = parseCommand(body, 'startCommand', 'Start command');
  const envEntries = parseEnvInput(body.env);

  const options = {
    rootDir,
    port,
    healthPath,
    installCommand,
    buildCommand,
    startCommand,
    envEntries,
  };
  return options;
}
