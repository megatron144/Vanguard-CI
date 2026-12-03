import { Router } from 'express';
import { isMongoUp } from '../db.js';
import { isRedisUp } from '../redis.js';
import { isInProcessFallbackActive } from '../queue.js';
import { config } from '../config.js';
import { register } from '../metrics.js';

export const healthRouter = Router();

healthRouter.get('/healthz', (_req, res) => {
  const mongoUp = isMongoUp();
  const redisUp = isRedisUp();
  const inProcessFallback = isInProcessFallbackActive();
  const healthy = mongoUp && (redisUp || inProcessFallback);

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    mongoUp,
    redisUp,
    inProcessFallback,
    embeddedWorker: config.EMBEDDED_WORKER
  });
});

healthRouter.get('/metrics', async (_req, res, next) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    next(err);
  }
});
