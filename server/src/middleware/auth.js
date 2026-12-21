import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config.js';
import { db } from '../db/index.js';
import { fail } from './errors.js';

function verifyAndLoadUser(token) {
  const payload = jwt.verify(token, getJwtSecret());
  const user = db.prepare('SELECT id, role, department_id FROM users WHERE id = ?').get(payload.id);
  if (!user) return null;
  return user;
}

export function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, getJwtSecret(), { expiresIn: '7d' });
}

export function authenticate(req, _res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return next(fail(401, 'AUTH_REQUIRED', 'Sign in to continue.'));
  try {
    const user = verifyAndLoadUser(token);
    if (!user) return next(fail(401, 'SESSION_EXPIRED', 'Your session is no longer valid. Please sign in again.'));
    req.auth = user;
    next();
  } catch {
    next(fail(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.'));
  }
}

export function optionalAuthenticate(req, _res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
  if (!token) return next();
  try {
    const user = verifyAndLoadUser(token);
    if (!user) return next(fail(401, 'SESSION_EXPIRED', 'Your session is no longer valid. Please sign in again.'));
    req.auth = user;
    next();
  } catch {
    next(fail(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.'));
  }
}

export function allow(...roles) {
  return (req, _res, next) => {
    if (!req.auth) return next(fail(401, 'AUTH_REQUIRED', 'Sign in to continue.'));
    if (!roles.includes(req.auth.role)) return next(fail(403, 'FORBIDDEN', 'You do not have permission to do that.'));
    next();
  };
}
