import { config } from './config.js';
import { getRedisClient, isRedisUp } from './redis.js';
import { cacheHitsTotal, cacheMissesTotal } from './metrics.js';
import { logger } from './logger.js';

const memoryCache = new Map();
let memoryChaosFlag = false;

export async function getCachedScan(diffHash, deps = {}) {
  const {
    redis = getRedisClient(),
    redisAvailable = isRedisUp(),
    hitsCounter = cacheHitsTotal,
    missesCounter = cacheMissesTotal
  } = deps;

  const key = `vanguard:cache:${diffHash}`;

  if (redis && redisAvailable) {
    try {
      const raw = await redis.get(key);
      if (raw) {
        hitsCounter.inc();
        return JSON.parse(raw);
      }
      missesCounter.inc();
      return null;
    } catch (err) {
      logger.warn({ err: err.message }, 'Redis cache read failed; checking memory fallback');
    }
  }

  const entry = memoryCache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    hitsCounter.inc();
    return entry.value;
  }
  if (entry) {
    memoryCache.delete(key);
  }

  missesCounter.inc();
  return null;
}

export async function setCachedScan(
  diffHash,
  value,
  ttlSeconds = config.CACHE_TTL_SECONDS,
  deps = {}
) {
  const { redis = getRedisClient(), redisAvailable = isRedisUp() } = deps;
  const key = `vanguard:cache:${diffHash}`;
  const serialized = JSON.stringify(value);

  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000
  });

  if (redis && redisAvailable) {
    try {
      await redis.set(key, serialized, 'EX', ttlSeconds);
    } catch (err) {
      logger.warn({ err: err.message }, 'Redis cache write failed; stored in memory fallback');
    }
  }
}

export async function getChaosLlmFlag(deps = {}) {
  const { redis = getRedisClient(), redisAvailable = isRedisUp() } = deps;
  if (redis && redisAvailable) {
    try {
      const val = await redis.get('vanguard:chaos:llm');
      return val === '1' || val === 'true';
    } catch {
      return memoryChaosFlag;
    }
  }
  return memoryChaosFlag;
}

export async function setChaosLlmFlag(enabled, deps = {}) {
  const { redis = getRedisClient(), redisAvailable = isRedisUp() } = deps;
  memoryChaosFlag = Boolean(enabled);
  if (redis && redisAvailable) {
    try {
      if (memoryChaosFlag) {
        await redis.set('vanguard:chaos:llm', '1');
      } else {
        await redis.del('vanguard:chaos:llm');
      }
    } catch (err) {
      logger.warn({ err: err.message }, 'Failed setting chaos flag in Redis; stored in memory');
    }
  }
  return memoryChaosFlag;
}

export function clearMemoryCache() {
  memoryCache.clear();
  memoryChaosFlag = false;
}
