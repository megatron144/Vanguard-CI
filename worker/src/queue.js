import { Worker, Queue } from 'bullmq';
import { config } from './config.js';
import { logger } from './logger.js';
import { queueDepthGauge } from './metrics.js';
import { processScan } from './processor.js';

export const QUEUE_NAME = 'vanguard-audits';

export function startBullWorker(redisConnection) {
  const queue = new Queue(QUEUE_NAME, { connection: redisConnection });

  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      logger.info({ jobId: job.id, scanId: job.data?.scanId }, 'Processing scan job');
      return processScan(job.data);
    },
    {
      connection: redisConnection,
      concurrency: config.WORKER_CONCURRENCY
    }
  );

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id, scanId: job.data?.scanId }, 'Scan job completed');
  });

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, scanId: job?.data?.scanId, err: err?.message },
      'Scan job failed'
    );
  });

  const depthTimer = setInterval(async () => {
    try {
      const counts = await queue.getJobCounts('waiting', 'active', 'delayed');
      const total = (counts.waiting || 0) + (counts.active || 0) + (counts.delayed || 0);
      queueDepthGauge.set(total);
    } catch (err) {
      logger.debug({ err: err.message }, 'Failed refreshing BullMQ queue depth');
    }
  }, 5000);
  depthTimer.unref();

  return { worker, queue, depthTimer };
}
