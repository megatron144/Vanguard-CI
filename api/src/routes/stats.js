import { Router } from 'express';
import { config } from '../config.js';
import { Scan } from '../models/Scan.js';
import { getChaosLlmFlag } from '../cache.js';
import { getQueueDepth } from '../queue.js';
import { isRedisUp } from '../redis.js';
import { isMongoUp } from '../db.js';

export const statsRouter = Router();

statsRouter.get('/', async (_req, res, next) => {
  try {
    const [totalScans, cacheHitCount, fallbackCount, avgAgg, chaosLlmOutage] = await Promise.all([
      Scan.countDocuments({}),
      Scan.countDocuments({ cacheHit: true }),
      Scan.countDocuments({ mode: 'deterministic_fallback' }),
      Scan.aggregate([
        { $match: { status: 'completed' } },
        { $group: { _id: null, avg: { $avg: '$healthScore' } } }
      ]),
      getChaosLlmFlag()
    ]);

    const cacheHitRate = totalScans > 0 ? Number((cacheHitCount / totalScans).toFixed(4)) : 0;
    const avgHealthScore =
      avgAgg.length > 0 && typeof avgAgg[0].avg === 'number'
        ? Number(avgAgg[0].avg.toFixed(1))
        : 100;

    return res.json({
      totalScans,
      cacheHitRate,
      fallbackCount,
      avgHealthScore,
      queueDepth: getQueueDepth(),
      llmAvailable: Boolean(config.GEMINI_API_KEY) && !chaosLlmOutage,
      chaosLlmOutage,
      redisUp: isRedisUp(),
      mongoUp: isMongoUp()
    });
  } catch (err) {
    return next(err);
  }
});
