import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { errorHandler } from './middleware/errors.js';
import { widgetRouter } from './routes/widget.js';
import { adminRouter } from './routes/admin.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(
    helmet({
      // widget.js is loaded as a <script> from other origins, so CORP must be cross-origin
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ['https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    })
  );

  // Widget API is token-authenticated (no cookies), so any origin may call it; widgetAuth enforces the store's origin.
  app.use('/v1', cors({ origin: true, methods: ['GET', 'POST'], allowedHeaders: ['Authorization', 'Content-Type'], maxAge: 600 }));
  app.use('/api/admin', cors({ origin: config.adminOrigins, allowedHeaders: ['Authorization', 'Content-Type'] }));
  app.use(express.json({ limit: '128kb' }));

  app.get('/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.get('/widget.js', (_req, res) => res.sendFile(config.widgetFile, { maxAge: '5m' }));

  app.use('/v1', widgetRouter);
  app.use('/api/admin', adminRouter);
  app.use(['/v1', '/api'], (_req, res) => res.status(404).json({ error: 'not_found', message: 'Not found.' }));

  // Built admin panel (single-container deploys). In dev, run `npm run dev` inside /admin instead.
  const indexHtml = path.join(config.adminDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(config.adminDist, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(indexHtml) : next()));
  }

  app.use(errorHandler);
  return app;
}
