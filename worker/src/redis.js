import Redis from 'ioredis';
import { config } from './config.js';
import { logger } from './logger.js';

let redisClient = null;
let pubClient = null;
let redisUp = false;
let warnedDown = false;

export function isRedisUp() {
  return redisUp;
}

export function getRedisClient() {
  return redisClient;
}

export function getPubClient() {
  return pubClient;
}

export async function initRedis(url = config.REDIS_URL) {
  if (!url) {
    if (!warnedDown) {
      logger.warn('REDIS_URL not set; worker running without Redis');
      warnedDown = true;
    }
    return null;
  }

  const opts = {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times) {
      return Math.min(times * 500, 5000);
    }
  };

  redisClient = new Redis(url, opts);
  pubClient = new Redis(url, opts);

  redisClient.on('ready', () => {
    if (!redisUp) {
      logger.info('Worker Redis connection ready');
    }
    redisUp = true;
    warnedDown = false;
  });

  redisClient.on('error', (err) => {
    if (redisUp || !warnedDown) {
      logger.warn({ err: err.message }, 'Worker Redis unavailable');
      warnedDown = true;
    }
    redisUp = false;
  });

  redisClient.on('close', () => {
    if (redisUp) {
      logger.warn('Worker Redis connection closed');
      warnedDown = true;
    }
    redisUp = false;
  });

  pubClient.on('error', (err) => {
    logger.debug({ err: err.message }, 'Worker Redis pub client error');
  });

  try {
    await Promise.all([redisClient.connect(), pubClient.connect()]);
    await redisClient.ping();
    redisUp = true;
    warnedDown = false;
  } catch (err) {
    redisUp = false;
    if (!warnedDown) {
      logger.warn({ err: err.message }, 'Worker could not reach Redis at startup');
      warnedDown = true;
    }
  }

  return redisClient;
}

export async function closeRedis() {
  const clients = [redisClient, pubClient].filter(Boolean);
  await Promise.allSettled(clients.map((c) => c.quit()));
  redisClient = null;
  pubClient = null;
  redisUp = false;
}
