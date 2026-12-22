import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const serverDir = path.resolve(here, '..');
export const serverEnvPath = path.join(serverDir, '.env');
export const rootEnvPath = path.resolve(serverDir, '..', '.env');

if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

// Allow GOOGLE_API_KEY alias when GEMINI_API_KEY is unset
if (!process.env.GEMINI_API_KEY?.trim() && process.env.GOOGLE_API_KEY?.trim()) {
  process.env.GEMINI_API_KEY = process.env.GOOGLE_API_KEY.trim();
}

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
