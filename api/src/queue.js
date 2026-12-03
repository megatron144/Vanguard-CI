import { Queue } from 'bullmq';
import { config } from './config.js';
import { logger } from './logger.js';
import { getRedisClient, isRedisUp, redisEvents } from './redis.js';
import { queueDepthGauge } from './metrics.js';
import {
  initEmbeddedWorker,
  enqueueEmbeddedScan,
  getEmbeddedQueueDepth
} from './embeddedWorker.js';

export const QUEUE_NAME = 'vanguard-audits';

let bullQueue = null;
let depthTimer = null;
let lastQueueDepth = 0;

export function isInProcessFallbackActive() {
  return config.EMBEDDED_WORKER || !isRedisUp();
}

export function getQueueDepth() {
  if (isInProcessFallbackActive()) {
    return getEmbeddedQueueDepth();
  }
  return lastQueueDepth;
}

function createBullQueueIfNeeded() {
  if (config.EMBEDDED_WORKER) return null;
  const redis = getRedisClient();
  if (!redis || !isRedisUp()) return null;

  if (!bullQueue) {
    bullQueue = new Queue(QUEUE_NAME, {
      connection: redis,
      defaultJobOptions: {
        attempts: 2,
        backoff: {
          type: 'exponential',
          delay: 2000
        },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 86400 }
      }
    });
  }
  return bullQueue;
}

export function initQueue() {
  initEmbeddedWorker();
  createBullQueueIfNeeded();

  redisEvents.on('transition', ({ redisUp }) => {
    if (redisUp) {
      createBullQueueIfNeeded();
    }
  });

  if (!depthTimer) {
    depthTimer = setInterval(async () => {
      if (isInProcessFallbackActive() || !bullQueue) {
        lastQueueDepth = getEmbeddedQueueDepth();
        queueDepthGauge.set(lastQueueDepth);
        return;
      }
      try {
        const counts = await bullQueue.getJobCounts('waiting', 'active', 'delayed');
        lastQueueDepth = (counts.waiting || 0) + (counts.active || 0) + (counts.delayed || 0);
        queueDepthGauge.set(lastQueueDepth);
      } catch (err) {
        logger.debug({ err: err.message }, 'Failed refreshing BullMQ queue depth');
      }
    }, 5000);
    depthTimer.unref();
  }
}

export async function enqueueScanJob(jobData) {
  if (config.EMBEDDED_WORKER || !isRedisUp()) {
    enqueueEmbeddedScan(jobData);
    return { mode: 'embedded' };
  }

  try {
    const queue = createBullQueueIfNeeded();
    if (!queue) {
      enqueueEmbeddedScan(jobData);
      return { mode: 'embedded' };
    }
    await queue.add('audit', jobData);
    return { mode: 'bullmq' };
  } catch (err) {
    logger.warn({ err: err.message }, 'BullMQ enqueue failed; executing via in-process runner');
    enqueueEmbeddedScan(jobData);
    return { mode: 'embedded' };
  }
}

export async function closeQueue() {
  if (depthTimer) {
    clearInterval(depthTimer);
    depthTimer = null;
  }
  if (bullQueue) {
    await bullQueue.close();
    bullQueue = null;
  }
}
