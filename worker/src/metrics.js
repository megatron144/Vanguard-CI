import client from 'prom-client';

export const register = new client.Registry();
client.collectDefaultMetrics({ register });

export const scansTotal = new client.Counter({
  name: 'vanguard_scans_total',
  help: 'Total completed, failed, and deterministic-fallback scans',
  labelNames: ['status', 'severity'],
  registers: [register]
});

export const llmRoutingTotal = new client.Counter({
  name: 'vanguard_llm_routing_total',
  help: 'LLM routing decisions (flash, pro, deterministic_fallback)',
  labelNames: ['model'],
  registers: [register]
});

export const cacheHitsTotal = new client.Counter({
  name: 'vanguard_cache_hits_total',
  help: 'Total SHA-256 diff-hash cache hits',
  registers: [register]
});

export const cacheMissesTotal = new client.Counter({
  name: 'vanguard_cache_misses_total',
  help: 'Total SHA-256 diff-hash cache misses',
  registers: [register]
});

export const queueDepthGauge = new client.Gauge({
  name: 'vanguard_bullmq_queue_depth',
  help: 'Current BullMQ waiting + active + delayed job count',
  registers: [register]
});

export const scanDurationSeconds = new client.Histogram({
  name: 'vanguard_scan_duration_seconds',
  help: 'End-to-end scan processing duration in seconds',
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30],
  registers: [register]
});
