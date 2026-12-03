import { config } from './config.js';
import { getRedisClient, isRedisUp } from './redis.js';
import { logger } from './logger.js';

const memoryCache = new Map();

export async function writeCache(diffHash, result, ttlSeconds = config.CACHE_TTL_SECONDS) {
  const key = `vanguard:cache:${diffHash}`;
  const payload = JSON.stringify({
    severity: result.severity,
    healthScore: result.healthScore,
    findings: result.findings,
    mode: result.mode,
    model: result.model
  });

  const redis = getRedisClient();
  if (redis && isRedisUp()) {
    try {
      await redis.set(key, payload, 'EX', ttlSeconds);
      return;
    } catch (err) {
      logger.warn({ err: err.message }, 'Failed writing result to Redis cache, falling back to memory');
    }
  }

  memoryCache.set(key, {
    value: payload,
    expiresAt: Date.now() + ttlSeconds * 1000
  });
}

export async function isChaosLlmOutage() {
  const redis = getRedisClient();
  if (redis && isRedisUp()) {
    try {
      const val = await redis.get('vanguard:chaos:llm');
      return val === '1' || val === 'true';
    } catch {
      return false;
    }
  }
  return false;
}
