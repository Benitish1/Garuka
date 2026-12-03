import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { HttpError } from './lib/errors.js';
import { authRouter } from './routes/auth.js';
import { claimsRouter } from './routes/claims.js';
import { flagsRouter } from './routes/flags.js';
import { foundRouter } from './routes/found.js';
import { lostRouter } from './routes/lost.js';
import { matchesRouter } from './routes/matches.js';
import { meRouter } from './routes/me.js';
import { notificationsRouter } from './routes/notifications.js';
import { photosRouter } from './routes/photos.js';
import { stationsRouter } from './routes/stations.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());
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
