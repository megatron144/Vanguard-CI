import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from './config.js';
import { logger } from './logger.js';
import { Scan } from './models/Scan.js';
import { setCachedScan, getChaosLlmFlag } from './cache.js';
import { getRedisClient, isRedisUp } from './redis.js';
import {
  scansTotal,
  llmRoutingTotal,
  scanDurationSeconds
} from './metrics.js';
import { postCommitStatus } from './github.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const progressEmitter = new EventEmitter();
const jobQueueEmitter = new EventEmitter();
const pendingJobs = [];
let activeCount = 0;
let initialized = false;
let processScanFn = null;

async function loadProcessScan() {
  if (processScanFn) return processScanFn;

  const candidates = [
    path.resolve(__dirname, '../../worker/src/processor.js'),
    '/app/worker-src/processor.js'
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const mod = await import(pathToFileURL(candidate).href);
      processScanFn = mod.processScan;
      return processScanFn;
    }
  }
  throw new Error(`Could not locate worker processor.js in: ${candidates.join(', ')}`);
}

async function emitProgress(scanId, stage, detail) {
  const event = {
    scanId: String(scanId),
    stage,
    at: new Date().toISOString(),
    ...(detail ? { detail } : {})
  };
  progressEmitter.emit('progress', event);

  const redis = getRedisClient();
  if (redis && isRedisUp()) {
    try {
      await redis.publish('vanguard:progress', JSON.stringify(event));
    } catch {
      // ignore publish failure in fallback
    }
  }
  return event;
}

async function runNext() {
  if (activeCount >= config.WORKER_CONCURRENCY || pendingJobs.length === 0) {
    return;
  }

  const jobData = pendingJobs.shift();
  activeCount += 1;

  try {
    const processScan = await loadProcessScan();
    await processScan(jobData, {
      ScanModel: Scan,
      emitProgress,
      cachePut: setCachedScan,
      checkChaos: getChaosLlmFlag,
      metrics: { scansTotal, llmRoutingTotal, scanDurationSeconds },
      runtimeConfig: {
        ...config,
        SANDBOX_MODE: config.EMBEDDED_WORKER ? 'inline' : config.SANDBOX_MODE
      },
      onComplete: async (scanDoc) => {
        if (jobData.source === 'webhook' && jobData.githubContext && config.GITHUB_TOKEN) {
          const blocked = scanDoc.severity === 'CRITICAL' || scanDoc.severity === 'HIGH';
          await postCommitStatus({
            ...jobData.githubContext,
            state: blocked ? 'failure' : 'success',
            description: blocked
              ? `Blocked: ${scanDoc.severity} finding (score ${scanDoc.healthScore}/100)`
              : `Passed: ${scanDoc.severity} (score ${scanDoc.healthScore}/100)`,
            githubToken: config.GITHUB_TOKEN
          });
        }
      }
    });
  } catch (err) {
    logger.error({ err: err.message, scanId: jobData.scanId }, 'In-process worker scan failed');
  } finally {
    activeCount -= 1;
    setImmediate(runNext);
  }
}

export function initEmbeddedWorker() {
  if (initialized) return;
  initialized = true;
  jobQueueEmitter.on('enqueue', () => {
    setImmediate(runNext);
  });
}

export function enqueueEmbeddedScan(jobData) {
  initEmbeddedWorker();
  pendingJobs.push(jobData);
  jobQueueEmitter.emit('enqueue');
}

export function getEmbeddedQueueDepth() {
  return pendingJobs.length + activeCount;
}
