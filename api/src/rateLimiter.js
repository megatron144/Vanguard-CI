import crypto from 'node:crypto';
import { getRedisClient, isRedisUp } from './redis.js';

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = window
  if oldest[2] then
    retryMs = math.max(1, (tonumber(oldest[2]) + window) - now)
  end
  return {0, 0, retryMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, limit - (count + 1), 0}
`;

export function createRateLimiter({
  windowMs = 60000,
  getRedis = getRedisClient,
  checkRedisUp = isRedisUp,
  nowFn = () => Date.now()
} = {}) {
  const memoryWindows = new Map();

  function checkInMemory(key, limit, now) {
    const cutoff = now - windowMs;
    const timestamps = (memoryWindows.get(key) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= limit) {
      memoryWindows.set(key, timestamps);
      const retryAfterMs = Math.max(1, timestamps[0] + windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000)
      };
    }

    timestamps.push(now);
    memoryWindows.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, limit - timestamps.length),
      retryAfterSec: 0
    };
  }

  async function check(key, limit) {
    const now = nowFn();
    const redis = getRedis();

    if (redis && checkRedisUp()) {
      try {
        const redisKey = `vanguard:ratelimit:${key}`;
        const member = `${now}-${crypto.randomBytes(6).toString('hex')}`;
        const res = await redis.eval(
          SLIDING_WINDOW_LUA,
          1,
          redisKey,
          String(now),
          String(windowMs),
          String(limit),
          member
        );
        const allowed = Number(res[0]) === 1;
        const remaining = Number(res[1]) || 0;
        const retryMs = Number(res[2]) || 0;
        return {
          allowed,
          remaining,
          retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil(retryMs / 1000))
        };
      } catch {
        return checkInMemory(key, limit, now);
      }
    }

    return checkInMemory(key, limit, now);
  }

  return { check, _memoryWindows: memoryWindows };
}

export const rateLimiter = createRateLimiter();
