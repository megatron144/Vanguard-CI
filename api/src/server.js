import http from 'node:http';
import { config } from './config.js';
import { logger } from './logger.js';
import { connectMongo, closeMongo } from './db.js';
import { initRedis, closeRedis } from './redis.js';
import { initQueue, closeQueue } from './queue.js';
import { initSocket, closeSocket } from './socket.js';
import { createApp } from './app.js';

let httpServer = null;

async function boot() {
  await connectMongo(config.MONGO_URI);
  await initRedis(config.REDIS_URL);
  initQueue();

  const app = createApp();
  httpServer = http.createServer(app);
  initSocket(httpServer);

  httpServer.listen(config.PORT, () => {
    logger.info({ port: config.PORT, embeddedWorker: config.EMBEDDED_WORKER }, 'Vanguard-CI API listening');
  });
}

async function shutdown(signal) {
  logger.info({ signal }, 'API shutting down gracefully');
  await closeSocket();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await closeQueue();
  await closeRedis();
  await closeMongo();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

boot().catch((err) => {
  logger.error({ err: err.message }, 'API failed to start');
  process.exit(1);
});
