import { getPubClient, isRedisUp } from './redis.js';
import { logger } from './logger.js';

export const PROGRESS_CHANNEL = 'vanguard:progress';

export async function publishProgress(scanId, stage, detail) {
  const event = {
    scanId: String(scanId),
    stage,
    at: new Date().toISOString(),
    ...(detail ? { detail } : {})
  };

  const pub = getPubClient();
  if (pub && isRedisUp()) {
    try {
      await pub.publish(PROGRESS_CHANNEL, JSON.stringify(event));
    } catch (err) {
      logger.debug({ err: err.message, scanId, stage }, 'Failed to publish progress event to Redis');
    }
  }
  return event;
}
