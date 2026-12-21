import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isProduction } from './config.js';
import { uploadDir } from './db/index.js';
import { router } from './routes/api.js';
import { notFound, errorHandler } from './middleware/errors.js';
import { clientOrigins } from './clientOrigins.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDistDir = path.resolve(here, '..', '..', 'client', 'dist');

export const app = express();
app.disable('x-powered-by');
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false
}));
app.use(cors({
  origin: clientOrigins,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(uploadDir, {
  setHeaders: (res, filePath) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (filePath.toLowerCase().endsWith('.svg')) {
      res.setHeader('Content-Security-Policy', 'sandbox');
    }
  }
}));
app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'CivicGaps API' }));
app.use('/api', router);

if ((isProduction() || process.env.SERVE_CLIENT === 'true') && fs.existsSync(path.join(clientDistDir, 'index.html'))) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

app.use(notFound);
app.use(errorHandler);
