import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';
import { config } from './config.js';
import { logger } from './logger.js';
import { healthRouter } from './routes/health.js';
import { webhooksRouter } from './routes/webhooks.js';
import { scansRouter } from './routes/scans.js';
import { statsRouter } from './routes/stats.js';
import { adminRouter } from './routes/admin.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (config.CORS_ORIGINS.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true
    })
  );

  app.use(
    pinoHttp({
      logger,
      autoLogging: {
        ignore: (req) => req.url === '/healthz' || req.url === '/metrics'
      }
    })
  );

  // Health and metrics
  app.use(healthRouter);

  // GitHub webhooks require raw body BEFORE express.json()
  app.use('/api/v1/webhooks', webhooksRouter);

  // Strict 1 MB JSON body limit for API routes
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/v1/scans', scansRouter);
  app.use('/api/v1/stats', statsRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) {
      logger.error({ err: err.message }, 'Unhandled API error');
    }
    res.status(status).json({ error: err.message || 'Internal server error' });
  });

  return app;
}
