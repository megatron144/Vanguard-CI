import crypto from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { config } from '../config.js';
import { Tenant } from '../models/Tenant.js';
import { Scan } from '../models/Scan.js';
import { computeDiffHash } from '../diffHash.js';
import { getCachedScan } from '../cache.js';
import { rateLimiter } from '../rateLimiter.js';
import { enqueueScanJob } from '../queue.js';
import { scansTotal } from '../metrics.js';

export const GITHUB_REPO_URL_RE =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/;

export function isValidGithubRepoUrl(url) {
  if (typeof url !== 'string') return false;
  const match = url.trim().match(GITHUB_REPO_URL_RE);
  if (!match) return false;
  return match[1] !== '.' && match[1] !== '..' && match[2] !== '.' && match[2] !== '..';
}

const createScanSchema = z.object({
  type: z.enum(['snippet', 'diff', 'repo']),
  content: z.string().optional(),
  repoUrl: z.string().optional(),
  filename: z.string().max(255).optional(),
  source: z.enum(['manual', 'jenkins']).optional()
});

const DEMO_MAX_BYTES = 200 * 1024;

async function authenticateTenant(req, res, next) {
  try {
    const rawKey = req.header('X-Vanguard-Key');
    if (rawKey) {
      const apiKeyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
      const tenant = await Tenant.findOne({ apiKeyHash });
      if (!tenant) {
        return res.status(401).json({ error: 'Invalid X-Vanguard-Key' });
      }
      req.tenant = tenant;
      req.isDemoUnauth = false;
      return next();
    }

    if (!config.DEMO_MODE) {
      return res.status(401).json({ error: 'Missing X-Vanguard-Key header' });
    }

    const demoTenant = await Tenant.findOne({ slug: 'demo' });
    if (!demoTenant) {
      return res.status(503).json({ error: 'Demo tenant is not seeded yet' });
    }

    req.tenant = demoTenant;
    req.isDemoUnauth = true;
    return next();
  } catch (err) {
    return next(err);
  }
}

export const scansRouter = Router();

scansRouter.use(authenticateTenant);

scansRouter.post('/', async (req, res, next) => {
  try {
    if (req.isDemoUnauth) {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      const rl = await rateLimiter.check(`demo:${ip}`, config.DEMO_RATE_LIMIT);
      if (!rl.allowed) {
        res.set('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({ error: 'Demo rate limit exceeded' });
      }
    }

    const parsed = createScanSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const { type, content, repoUrl, filename, source } = parsed.data;
    const scanSource = source || 'manual';

    if (type === 'repo') {
      if (!repoUrl || !isValidGithubRepoUrl(repoUrl)) {
        return res.status(400).json({
          error: 'Invalid repoUrl: only https://github.com/<owner>/<repo> URLs are permitted'
        });
      }
    } else {
      if (!content || !content.trim()) {
        return res.status(400).json({ error: 'content is required for snippet and diff scans' });
      }
      const byteLength = Buffer.byteLength(content, 'utf8');
      if (req.isDemoUnauth && byteLength > DEMO_MAX_BYTES) {
        return res.status(413).json({ error: 'Demo mode caps snippet/diff size at 200 KB' });
      }
    }

    const hashInput = type === 'repo' ? repoUrl.trim() : content;
    const sizeBytes = Buffer.byteLength(hashInput, 'utf8');
    const diffHash = computeDiffHash(req.tenant._id, hashInput);
    const cached = await getCachedScan(diffHash);

    if (cached) {
      const now = new Date();
      const scan = await Scan.create({
        tenantId: req.tenant._id,
        source: scanSource,
        input: {
          type,
          ...(repoUrl ? { repoUrl: repoUrl.trim() } : {}),
          ...(filename ? { filename } : {}),
          sizeBytes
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
      return res.status(202).json({ scanId: String(scan._id), cacheHit: true });
    }

    const scan = await Scan.create({
      tenantId: req.tenant._id,
      source: scanSource,
      input: {
        type,
        ...(repoUrl ? { repoUrl: repoUrl.trim() } : {}),
        ...(filename ? { filename } : {}),
        sizeBytes
      },
      diffHash,
      status: 'queued',
      stages: [{ name: 'queued', at: new Date(), ms: 0 }],
      cacheHit: false
    });

    await enqueueScanJob({
      scanId: String(scan._id),
      tenantId: String(req.tenant._id),
      diffHash,
      source: scanSource,
      input: {
        type,
        ...(content ? { content } : {}),
        ...(repoUrl ? { repoUrl: repoUrl.trim() } : {}),
        filename: filename || (type === 'diff' ? 'patch.diff' : 'snippet.js')
      }
    });

    return res.status(202).json({ scanId: String(scan._id), cacheHit: false });
  } catch (err) {
    return next(err);
  }
});

scansRouter.get('/', async (req, res, next) => {
  try {
    const scans = await Scan.find({ tenantId: req.tenant._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return res.json({ scans });
  } catch (err) {
    return next(err);
  }
});

scansRouter.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid scan id' });
    }
    const scan = await Scan.findOne({ _id: id, tenantId: req.tenant._id }).lean();
    if (!scan) {
      return res.status(404).json({ error: 'Scan not found' });
    }
    return res.json(scan);
  } catch (err) {
    return next(err);
  }
});
