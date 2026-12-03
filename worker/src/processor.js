import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { config } from './config.js';
import { logger } from './logger.js';
import {
  scansTotal,
  llmRoutingTotal,
  scanDurationSeconds
} from './metrics.js';
import { writeCache, isChaosLlmOutage } from './cache.js';
import { publishProgress } from './progress.js';
import { scanCode } from './engine/scanner.js';
import { executeInSandbox } from './sandbox/index.js';
import { fetchRepo } from './repo/fetchRepo.js';
import { runLlmAudit } from './llm/router.js';
import { compareSeverity } from './engine/score.js';

const findingSchema = new mongoose.Schema(
  {
    cwe: String,
    title: String,
    severity: { type: String, enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] },
    file: String,
    line: Number,
    snippet: String,
    source: { type: String, enum: ['static', 'llm'] },
    remediation: String,
    patch: String
  },
  { _id: false }
);

const stageSchema = new mongoose.Schema(
  {
    name: String,
    at: Date,
    ms: Number,
    detail: String
  },
  { _id: false }
);

const scanSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', required: true },
  source: { type: String, enum: ['webhook', 'manual', 'jenkins'], required: true },
  input: {
    type: { type: String, enum: ['snippet', 'diff', 'repo'], required: true },
    repoUrl: String,
    prRef: String,
    filename: String,
    sizeBytes: Number
  },
  diffHash: { type: String, required: true },
  status: {
    type: String,
    enum: ['queued', 'sandbox_init', 'static_cwe', 'llm_audit', 'completed', 'failed'],
    default: 'queued'
  },
  mode: {
    type: String,
    enum: ['deterministic', 'llm_assisted', 'deterministic_fallback', 'cache_hit'],
    default: 'deterministic'
  },
  model: { type: String, enum: ['flash', 'pro', null], default: null },
  severity: {
    type: String,
    enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'CLEAN'],
    default: 'CLEAN'
  },
  healthScore: { type: Number, default: 100 },
  findings: [findingSchema],
  stages: [stageSchema],
  cacheHit: { type: Boolean, default: false },
  fallbackReason: String,
  error: String,
  createdAt: { type: Date, default: Date.now },
  completedAt: Date
});

scanSchema.index({ tenantId: 1, createdAt: -1 });
scanSchema.index({ diffHash: 1 });

export function getScanModel() {
  return mongoose.models.Scan || mongoose.model('Scan', scanSchema);
}

async function postGithubStatusIfConfigured({ githubContext, githubToken, state, description }) {
  if (!githubToken || !githubContext?.owner || !githubContext?.repo || !githubContext?.sha) {
    return;
  }
  const url = `https://api.github.com/repos/${encodeURIComponent(
    githubContext.owner
  )}/${encodeURIComponent(githubContext.repo)}/statuses/${encodeURIComponent(githubContext.sha)}`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Vanguard-CI',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        state,
        context: 'vanguard-ci/security-gate',
        description: String(description).slice(0, 140)
      })
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'Failed updating GitHub commit status');
  }
}

export async function processScan(jobData, deps = {}) {
  const {
    ScanModel = getScanModel(),
    emitProgress = publishProgress,
    cachePut = writeCache,
    checkChaos = isChaosLlmOutage,
    metrics = { scansTotal, llmRoutingTotal, scanDurationSeconds },
    runtimeConfig = config,
    onComplete = null
  } = deps;

  const { scanId, diffHash, input, source, githubContext } = jobData;
  const startedAt = Date.now();
  let stageStart = startedAt;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vanguard-scan-'));

  const recordStage = async (name, detail) => {
    const now = new Date();
    const ms = Date.now() - stageStart;
    stageStart = Date.now();

    const update = {
      status: name,
      $push: { stages: { name, at: now, ms, ...(detail ? { detail } : {}) } }
    };
    await ScanModel.findByIdAndUpdate(scanId, update);
    await emitProgress(scanId, name, detail);
  };

  try {
    // 1. sandbox_init
    let repoFiles = [];
    if (input.type === 'repo') {
      const repoData = await fetchRepo(input.repoUrl, tempDir, {
        maxRepoMb: runtimeConfig.MAX_REPO_MB,
        maxFiles: runtimeConfig.MAX_FILES
      });
      repoFiles = repoData.files;
    } else if (input.type === 'diff') {
      fs.writeFileSync(path.join(tempDir, 'patch.diff'), input.content || '', 'utf8');
    } else {
      const safeName = path.basename(input.filename || 'snippet.js') || 'snippet.js';
      fs.writeFileSync(path.join(tempDir, safeName), input.content || '', 'utf8');
    }

    const sandboxResult = await executeInSandbox({
      targetDir: tempDir,
      sandboxMode: runtimeConfig.SANDBOX_MODE,
      sandboxImage: runtimeConfig.SANDBOX_IMAGE,
      timeoutMs: runtimeConfig.SANDBOX_TIMEOUT_MS
    });

    await recordStage('sandbox_init', sandboxResult.fallbackDetail || `sandbox: ${sandboxResult.driver}`);

    // 2. static_cwe
    const staticResult = scanCode({
      type: input.type,
      content: input.content || '',
      filename: input.filename || 'snippet.js',
      files: repoFiles
    });
    await recordStage('static_cwe', `findings: ${staticResult.findings.length}`);

    // 3. llm_audit
    const llmResult = await runLlmAudit({
      entries: staticResult.entries,
      staticFindings: staticResult.findings,
      runtimeConfig,
      isChaosEnabled: checkChaos
    });

    if (llmResult.mode === 'llm_assisted' && llmResult.model) {
      metrics.llmRoutingTotal.inc({ model: llmResult.model });
    } else if (llmResult.mode === 'deterministic_fallback') {
      metrics.llmRoutingTotal.inc({ model: 'deterministic_fallback' });
    }

    await recordStage(
      'llm_audit',
      llmResult.fallbackReason
        ? `fallback: ${llmResult.fallbackReason}`
        : `mode: ${llmResult.mode}${llmResult.model ? ` (${llmResult.model})` : ''}`
    );

    // 4. completed
    const completedAt = new Date();
    const totalMs = Date.now() - startedAt;
    const finalStage = { name: 'completed', at: completedAt, ms: Date.now() - stageStart };

    const updated = await ScanModel.findByIdAndUpdate(
      scanId,
      {
        status: 'completed',
        mode: llmResult.mode,
        model: llmResult.model,
        severity: llmResult.severity,
        healthScore: llmResult.healthScore,
        findings: llmResult.findings,
        fallbackReason: llmResult.fallbackReason,
        completedAt,
        $push: { stages: finalStage }
      },
      { new: true }
    );

    await cachePut(diffHash, {
      severity: llmResult.severity,
      healthScore: llmResult.healthScore,
      findings: llmResult.findings,
      mode: llmResult.mode,
      model: llmResult.model
    });

    const metricStatus = llmResult.mode === 'deterministic_fallback' ? 'fallback' : 'completed';
    metrics.scansTotal.inc({ status: metricStatus, severity: llmResult.severity });
    metrics.scanDurationSeconds.observe(totalMs / 1000);

    await emitProgress(scanId, 'completed', `severity: ${llmResult.severity}`);

    if (onComplete) {
      await onComplete(updated);
    } else if (source === 'webhook' && githubContext) {
      const blocked = compareSeverity(llmResult.severity, 'HIGH') >= 0;
      await postGithubStatusIfConfigured({
        githubContext,
        githubToken: runtimeConfig.GITHUB_TOKEN,
        state: blocked ? 'failure' : 'success',
        description: blocked
          ? `Blocked: ${llmResult.severity} security finding (score ${llmResult.healthScore}/100)`
          : `Passed: ${llmResult.severity} (score ${llmResult.healthScore}/100)`
      });
    }

    return updated;
  } catch (err) {
    const failedAt = new Date();
    const failStage = { name: 'failed', at: failedAt, ms: Date.now() - stageStart, detail: err.message };

    await ScanModel.findByIdAndUpdate(scanId, {
      status: 'failed',
      error: err.message,
      completedAt: failedAt,
      $push: { stages: failStage }
    }).catch(() => {});

    metrics.scansTotal.inc({ status: 'failed', severity: 'UNKNOWN' });
    await emitProgress(scanId, 'failed', err.message).catch(() => {});

    if (source === 'webhook' && githubContext) {
      await postGithubStatusIfConfigured({
        githubContext,
        githubToken: runtimeConfig.GITHUB_TOKEN,
        state: 'error',
        description: `Vanguard scan failed: ${err.message}`
      });
    }

    throw err;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
