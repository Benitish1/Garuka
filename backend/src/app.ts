import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import multer from 'multer';
import { config } from './config.js';
import { HttpError } from './lib/errors.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { claimsRouter } from './routes/claims.js';
import { flagsRouter } from './routes/flags.js';
import { foundRouter } from './routes/found.js';
import { lostRouter } from './routes/lost.js';
import { matchesRouter } from './routes/matches.js';
import { meRouter } from './routes/me.js';
import { notificationsRouter } from './routes/notifications.js';
import { photosRouter } from './routes/photos.js';
import { stationRouter } from './routes/station.js';
import { stationsRouter } from './routes/stations.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        // The admin page shows protected photos by fetching them with the token and using blob: URLs.
        // In development the API runs on plain http (LAN address), so requests must not be upgraded to https.
        directives: {
          'img-src': ["'self'", 'data:', 'blob:'],
          'upgrade-insecure-requests': config.NODE_ENV === 'production' ? [] : null,
        },
      },
    }),
  );
  app.use(cors());
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/auth', authRouter);
  app.use('/me', meRouter);
  app.use('/lost', lostRouter);
  app.use('/found', foundRouter);
  app.use('/photos', photosRouter);
  app.use('/stations', stationsRouter);
  app.use('/matches', matchesRouter);
  app.use('/claims', claimsRouter);
  app.use('/flags', flagsRouter);
  app.use('/notifications', notificationsRouter);
  app.use('/station', stationRouter);
  app.use('/admin/api', adminRouter);
  // FR-39: the admin web dashboard, plain HTML and JavaScript served by the API.
  app.use('/admin', express.static(path.resolve(import.meta.dirname, '../admin'), { index: 'index.html' }));

  app.use((_req, _res, next) => next(new HttpError(404, 'not_found')));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.code, message: err.message, details: err.details });
    }
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'photo_too_large' : 'invalid_photo' });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'invalid_json' });
    }
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });
  return app;
}
