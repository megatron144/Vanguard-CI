import express, { Router } from 'express';
import { config } from '../config.js';
import { Tenant } from '../models/Tenant.js';
import { Scan } from '../models/Scan.js';
import { computeDiffHash } from '../diffHash.js';
import { getCachedScan } from '../cache.js';
import { rateLimiter } from '../rateLimiter.js';
import { enqueueScanJob } from '../queue.js';
import { scansTotal } from '../metrics.js';
import {
  verifyGithubSignature,
  fetchPullRequestDiff,
  postCommitStatus
} from '../github.js';

export const webhooksRouter = Router();

webhooksRouter.post(
  '/github',
  express.raw({ type: '*/*', limit: '5mb' }),
  async (req, res, next) => {
    try {
      const slug = String(req.query.tenant || 'demo').toLowerCase().trim();
      const tenant = await Tenant.findOne({ slug });
      if (!tenant) {
        return res.status(404).json({ error: 'Tenant not found' });
      }

      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : '');
      const signature = req.header('X-Hub-Signature-256');

      if (!verifyGithubSignature(rawBody, signature, tenant.webhookSecret)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }

      const rl = await rateLimiter.check(`webhook:${tenant.slug}`, config.WEBHOOK_RATE_LIMIT);
      if (!rl.allowed) {
        res.set('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'Webhook rate limit exceeded' });
      }

      let payload;
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return res.status(400).json({ error: 'Invalid JSON payload' });
      }

      const event = req.header('X-GitHub-Event');
      if (event === 'ping') {
        return res.status(200).json({ ok: true, pong: true });
      }

      if (event !== 'pull_request') {
        return res.status(202).json({ ignored: true, reason: 'Unsupported GitHub event' });
      }

      const action = payload?.action;
      if (!['opened', 'synchronize', 'reopened'].includes(action)) {
        return res.status(202).json({ ignored: true, reason: `Ignored pull_request action: ${action}` });
      }

      const pr = payload.pull_request;
      const repo = payload.repository;
      if (!pr || !repo) {
        return res.status(400).json({ error: 'Malformed pull_request webhook payload' });
      }

      const owner = repo.owner?.login || repo.full_name?.split('/')[0];
      const repoName = repo.name;
      const sha = pr.head?.sha;
      const repoUrl = repo.html_url || `https://github.com/${owner}/${repoName}`;
      const apiUrl = pr.url;
      const diffUrl = pr.diff_url;

      const diffText = await fetchPullRequestDiff({
        apiUrl,
        diffUrl,
        githubToken: config.GITHUB_TOKEN
      });

      const diffHash = computeDiffHash(tenant._id, diffText);
      const cached = await getCachedScan(diffHash);

      if (cached) {
        const now = new Date();
        const scan = await Scan.create({
          tenantId: tenant._id,
          source: 'webhook',
          input: {
            type: 'diff',
            repoUrl,
            prRef: sha || `pr-${pr.number}`,
            filename: 'pr.diff',
            sizeBytes: Buffer.byteLength(diffText, 'utf8')
          },
          diffHash,
          status: 'completed',
          mode: 'cache_hit',
          model: cached.model || null,
          severity: cached.severity,
          healthScore: cached.healthScore,
          findings: cached.findings || [],
          stages: [
            { name: 'queued', at: now, ms: 0 },
            { name: 'completed', at: now, ms: 0, detail: 'cache_hit' }
          ],
          cacheHit: true,
          completedAt: now
        });

        scansTotal.inc({ status: 'completed', severity: scan.severity });

        if (config.GITHUB_TOKEN && owner && repoName && sha) {
          const blocked = scan.severity === 'CRITICAL' || scan.severity === 'HIGH';
          await postCommitStatus({
            owner,
            repo: repoName,
            sha,
            state: blocked ? 'failure' : 'success',
            description: blocked
              ? `Blocked (cached): ${scan.severity} finding (score ${scan.healthScore}/100)`
              : `Passed (cached): ${scan.severity} (score ${scan.healthScore}/100)`,
            githubToken: config.GITHUB_TOKEN
          });
        }

        return res.status(202).json({ scanId: String(scan._id), cacheHit: true });
      }

      const scan = await Scan.create({
        tenantId: tenant._id,
        source: 'webhook',
        input: {
          type: 'diff',
          repoUrl,
          prRef: sha || `pr-${pr.number}`,
          filename: 'pr.diff',
          sizeBytes: Buffer.byteLength(diffText, 'utf8')
        },
        diffHash,
        status: 'queued',
        stages: [{ name: 'queued', at: new Date(), ms: 0 }],
        cacheHit: false
      });

      if (config.GITHUB_TOKEN && owner && repoName && sha) {
        await postCommitStatus({
          owner,
          repo: repoName,
          sha,
          state: 'pending',
          description: 'Vanguard-CI security scan in progress',
          githubToken: config.GITHUB_TOKEN
        });
      }

      await enqueueScanJob({
        scanId: String(scan._id),
        tenantId: String(tenant._id),
        diffHash,
        source: 'webhook',
        input: {
          type: 'diff',
          content: diffText,
          filename: 'pr.diff',
          repoUrl,
          prRef: sha
        },
        githubContext: owner && repoName && sha ? { owner, repo: repoName, sha } : null
      });

      return res.status(202).json({ scanId: String(scan._id), cacheHit: false });
    } catch (err) {
      return next(err);
    }
  }
);
