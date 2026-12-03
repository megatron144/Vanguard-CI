import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { setChaosLlmFlag } from '../cache.js';

const chaosSchema = z.object({
  llmOutage: z.boolean()
});

function requireAdminAuth(req, res, next) {
  if (!config.ADMIN_TOKEN) {
    return res.status(503).json({ error: 'ADMIN_TOKEN is not configured' });
  }
  const auth = req.header('Authorization') || '';
  if (!auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing Bearer token' });
  }
  const provided = Buffer.from(auth.slice(7).trim(), 'utf8');
  const expected = Buffer.from(config.ADMIN_TOKEN, 'utf8');
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return res.status(403).json({ error: 'Invalid admin token' });
  }
  return next();
}

export const adminRouter = Router();

adminRouter.post('/chaos', requireAdminAuth, async (req, res, next) => {
  try {
    const parsed = chaosSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid request body', details: parsed.error.flatten() });
    }
    const enabled = await setChaosLlmFlag(parsed.data.llmOutage);
    return res.json({ ok: true, llmOutage: enabled });
  } catch (err) {
    return next(err);
  }
});
