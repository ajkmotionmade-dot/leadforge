import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { authRouter } from './routes/auth.js';
import { appRouter } from './routes/app.js';
import { hermesRouter } from './routes/hermes.js';
import { macHelperRouter } from './routes/macHelper.js';
import { requireAppHeader, requireUser } from './auth.js';
import { config } from './config.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Online, Railway's proxy sits in front, so trust it for the visitor's real address (login rate limit).
  app.set('trust proxy', config.online ? 1 : false);

  app.use(
    helmet({
      // Vite's dev server injects inline scripts, so the strict CSP only applies to production builds.
      contentSecurityPolicy: config.isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              imgSrc: ["'self'", 'data:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
              styleSrc: ["'self'", "'unsafe-inline'"],
              connectSrc: ["'self'"],
              scriptSrc: ["'self'"],
              // On your Mac it's plain http, and Safari would otherwise try https://localhost and fail.
              upgradeInsecureRequests: config.secureCookies ? [] : null,
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(cookieParser());
  app.use('/api', express.json({ limit: '5mb' }));

  // Railway checks this to know the app has started.
  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // Hermes uses its own token — no login cookie.
  // The helper on your Mac (runs Hermes for the online site) uses the same token.
  app.use('/api/hermes/helper', macHelperRouter);
  app.use('/api/hermes', hermesRouter);

  app.use('/api/auth', requireAppHeader, authRouter);
  app.use('/api', requireAppHeader, requireUser, appRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Body is not valid JSON' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server' });
  };
  app.use('/api', onError);

  return app;
}
