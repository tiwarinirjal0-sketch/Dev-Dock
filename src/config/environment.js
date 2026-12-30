import AppError from '../error/App.error.js';
import { assertEncryptionKey } from '../utils/secrets.js';

export function validateEnvironment() {
  const production = process.env.NODE_ENV === 'production';
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  const jwtSecret = process.env.JWT_SECRET_KEY;
  const corsOrigins = (process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  const required = [];

  assertEncryptionKey();

  if (!mongoUri) required.push('MONGO_URI');
  if (!jwtSecret) required.push('JWT_SECRET_KEY');
  if (production && (!jwtSecret || jwtSecret.length < 32)) {
    throw new AppError('JWT_SECRET_KEY must contain at least 32 characters in production', {
      code: 'CONFIG_ERROR',
      statusCode: 500,
      isOperational: true,
    });
  }
  if (!process.env.BASE_DOMAIN && production) required.push('BASE_DOMAIN');
  if (production && corsOrigins.length === 0) required.push('CORS_ORIGINS');
  if (required.length) {
    throw new AppError(`Missing required environment variables: ${required.join(', ')}`, {
      code: 'CONFIG_ERROR',
      statusCode: 500,
      isOperational: true,
    });
  }

  if (process.env.PUBLIC_SCHEME && !['http', 'https'].includes(process.env.PUBLIC_SCHEME)) {
    throw new AppError('PUBLIC_SCHEME must be http or https', { code: 'CONFIG_ERROR', statusCode: 500 });
  }

  return {
    isProduction: production,
    mongoUri,
    redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
    port: Number(process.env.PORT || 5000),
    corsOrigins,
  };
}
