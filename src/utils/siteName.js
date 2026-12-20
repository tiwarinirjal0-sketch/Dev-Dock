import { ValidationError } from '../error/App.error.js';

const RESERVED_SITE_NAMES = new Set([
  'admin', 'api', 'app', 'assets', 'auth', 'dashboard', 'mail', 'status', 'support', 'www',
]);

export function normalizeSiteName(value) {
  const siteName = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^(?=.{3,40}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(siteName)) {
    throw new ValidationError('Site name must be 3–40 characters using lowercase letters, numbers, and hyphens');
  }
  if (RESERVED_SITE_NAMES.has(siteName)) {
    throw new ValidationError('That site name is reserved. Choose another name');
  }
  return siteName;
}
