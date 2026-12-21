import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '..', '.env') });

const INSECURE_DEFAULTS = new Set([
  'replace-this-with-a-long-random-secret',
  'local-demo-only-change-this-secret'
]);

const DEV_FALLBACK_SECRET = 'civicgaps-local-dev-secret-change-in-production';
let warnedFallback = false;

export function isProduction() {
  return process.env.NODE_ENV === 'production';
}

export function getJwtSecret() {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && !INSECURE_DEFAULTS.has(configured)) {
    if (isProduction() && configured.length < 16) {
      throw new Error('JWT_SECRET must be at least 16 characters long in production.');
    }
    return configured;
  }
  if (isProduction()) {
    throw new Error('JWT_SECRET is missing or uses an insecure placeholder in production.');
  }
  if (!warnedFallback && process.env.NODE_ENV !== 'test') {
    warnedFallback = true;
    console.warn('Using local development JWT fallback secret. Set JWT_SECRET in server/.env before deploying.');
  }
  return DEV_FALLBACK_SECRET;
}
