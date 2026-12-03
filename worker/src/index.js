import http from 'node:http';
import mongoose from 'mongoose';
import { config } from './config.js';
import { logger } from './logger.js';
import { register } from './metrics.js';
import { initRedis, closeRedis, isRedisUp } from './redis.js';
import { startBullWorker } from './queue.js';

let server = null;
let bullHandles = null;

function createMetricsServer() {
  return http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/healthz') {
      const mongoReady = mongoose.connection.readyState === 1;
      const redisReady = isRedisUp();
      const healthy = mongoReady && redisReady;
      res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: healthy ? 'ok' : 'degraded',
          mongoUp: mongoReady,
          redisUp: redisReady
        })
      );
      return;
    }

    if (req.method === 'GET' && req.url === '/metrics') {
      const body = await register.metrics();
      res.writeHead(200, { 'Content-Type': register.contentType });
      res.end(body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });
}

async function boot() {
  await mongoose.connect(config.MONGO_URI);
  logger.info('Worker connected to MongoDB');

  const redis = await initRedis(config.REDIS_URL);
  if (redis) {
    bullHandles = startBullWorker(redis);
  } else {
    logger.warn('Worker started without active Redis connection');
  }

  server = createMetricsServer();
  server.listen(config.WORKER_METRICS_PORT, () => {
    logger.info({ port: config.WORKER_METRICS_PORT }, 'Worker metrics/health server listening');
  });
}

async function shutdown(signal) {
  logger.info({ signal }, 'Worker shutting down gracefully');
  if (bullHandles?.depthTimer) clearInterval(bullHandles.depthTimer);
  if (bullHandles?.worker) await bullHandles.worker.close();
  if (bullHandles?.queue) await bullHandles.queue.close();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeRedis();
  await mongoose.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

boot().catch((err) => {
  logger.error({ err: err.message }, 'Worker failed to boot');
  process.exit(1);
});
