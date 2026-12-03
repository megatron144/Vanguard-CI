import { EventEmitter } from 'node:events';
import Redis from 'ioredis';
import { config } from './config.js';
import { logger } from './logger.js';

let client = null;
let subClient = null;
let redisUp = false;
let lastLoggedState = null;

export const redisEvents = new EventEmitter();

function setRedisState(nextUp, reason) {
  const changed = redisUp !== nextUp;
  redisUp = nextUp;
  if (lastLoggedState !== nextUp) {
    lastLoggedState = nextUp;
    if (nextUp) {
      logger.info('Redis connection active');
    } else {
      logger.warn({ reason }, 'Redis unavailable; switching to in-process fallback');
    }
  }
  if (changed) {
    redisEvents.emit('transition', { redisUp: nextUp });
  }
}

export function isRedisUp() {
  return redisUp;
}

export function getRedisClient() {
  return client;
}

export function getSubClient() {
  return subClient;
}

export async function initRedis(url = config.REDIS_URL) {
  if (!url) {
    setRedisState(false, 'REDIS_URL not configured');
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

  client = new Redis(url, opts);
  subClient = new Redis(url, opts);

  client.on('ready', () => setRedisState(true, 'ready'));
  client.on('error', (err) => setRedisState(false, err.message));
  client.on('close', () => setRedisState(false, 'closed'));

  subClient.on('error', (err) => {
    logger.debug({ err: err.message }, 'Redis pub/sub subscriber error');
  });

  try {
    await Promise.all([client.connect(), subClient.connect()]);
    await client.ping();
    setRedisState(true, 'connected');
  } catch (err) {
    setRedisState(false, err.message);
  }

  return client;
}

export async function closeRedis() {
  const clients = [client, subClient].filter(Boolean);
  await Promise.allSettled(clients.map((c) => c.quit()));
  client = null;
  subClient = null;
  redisUp = false;
}
