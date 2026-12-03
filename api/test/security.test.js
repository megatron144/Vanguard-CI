import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyGithubSignature } from '../src/github.js';
import { computeDiffHash, normalizeDiffContent } from '../src/diffHash.js';
import { createRateLimiter } from '../src/rateLimiter.js';
import { isValidGithubRepoUrl } from '../src/routes/scans.js';

// HMAC-SHA256 verification tests
test('HMAC verification accepts valid sha256 signature and rejects invalid/malformed', () => {
  const secret = 'test-webhook-secret-123';
  const body = Buffer.from(JSON.stringify({ zen: 'Keep it logically awesome.' }), 'utf8');
  const validSig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

  assert.equal(verifyGithubSignature(body, validSig, secret), true);
  assert.equal(verifyGithubSignature(body, 'sha256=' + '0'.repeat(64), secret), false);
  assert.equal(verifyGithubSignature(body, 'sha256=short', secret), false);
  assert.equal(verifyGithubSignature(body, '', secret), false);
  assert.equal(verifyGithubSignature(body, validSig, 'wrong-secret'), false);
});

// Diff hash normalization stability
test('Diff-hash normalization ignores CRLF, trailing spaces, git index lines, and timestamps', () => {
  const diffA = [
    'diff --git a/src/a.js b/src/a.js',
    'index 1111111..2222222 100644',
    '--- a/src/a.js\t2026-01-01 00:00:00 +0000',
    '+++ b/src/a.js\t2026-01-01 00:00:01 +0000',
    '@@ -1,2 +1,3 @@',
    '+const x = 1;   ',
    ' const y = 2;'
  ].join('\n');

  const diffB = [
    'diff --git a/src/a.js b/src/a.js',
    'index aaaaaaa..bbbbbbb 100644',
    '--- a/src/a.js\t2026-12-03 12:34:56 +0530',
    '+++ b/src/a.js\t2026-12-03 12:34:57 +0530',
    '@@ -1,2 +1,3 @@',
    '+const x = 1;',
    ' const y = 2;  '
  ].join('\r\n');

  assert.equal(normalizeDiffContent(diffA), normalizeDiffContent(diffB));
  assert.equal(
    computeDiffHash('tenant-1', diffA, '1.0.0'),
    computeDiffHash('tenant-1', diffB, '1.0.0')
  );

  // Tenant isolation & rulesVersion sensitivity
  assert.notEqual(
    computeDiffHash('tenant-1', diffA, '1.0.0'),
    computeDiffHash('tenant-2', diffA, '1.0.0')
  );
  assert.notEqual(
    computeDiffHash('tenant-1', diffA, '1.0.0'),
    computeDiffHash('tenant-1', diffA, '1.0.1')
  );
});

// Sliding-window rate limiter: in-memory fallback
test('Sliding-window rate limiter enforces limit and expires window in-memory', async () => {
  let now = 10_000;
  const limiter = createRateLimiter({
    windowMs: 60_000,
    getRedis: () => null,
    checkRedisUp: () => false,
    nowFn: () => now
  });

  const r1 = await limiter.check('demo:127.0.0.1', 2);
  const r2 = await limiter.check('demo:127.0.0.1', 2);
  const r3 = await limiter.check('demo:127.0.0.1', 2);

  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSec >= 1);

  now += 60_001;
  const r4 = await limiter.check('demo:127.0.0.1', 2);
  assert.equal(r4.allowed, true);
});

// Sliding-window rate limiter: Redis-mocked atomic Lua eval
test('Sliding-window rate limiter uses atomic Redis Lua eval when Redis is up', async () => {
  let now = 50_000;
  const zsets = new Map();

  const mockRedis = {
    async eval(_script, _numKeys, key, nowStr, windowStr, limitStr, member) {
      const ts = Number(nowStr);
      const win = Number(windowStr);
      const limit = Number(limitStr);
      const list = (zsets.get(key) || []).filter((item) => item.score > ts - win);

      if (list.length >= limit) {
        zsets.set(key, list);
        const retryMs = Math.max(1, list[0].score + win - ts);
        return [0, 0, retryMs];
      }

      list.push({ score: ts, member });
      zsets.set(key, list);
      return [1, limit - list.length, 0];
    }
  };

  const limiter = createRateLimiter({
    windowMs: 60_000,
    getRedis: () => mockRedis,
    checkRedisUp: () => true,
    nowFn: () => now
  });

  const a = await limiter.check('webhook:demo', 2);
  const b = await limiter.check('webhook:demo', 2);
  const c = await limiter.check('webhook:demo', 2);

  assert.equal(a.allowed, true);
  assert.equal(b.allowed, true);
  assert.equal(c.allowed, false);
  assert.equal(c.retryAfterSec, 60);

  now += 61_000;
  const d = await limiter.check('webhook:demo', 2);
  assert.equal(d.allowed, true);
});

// SSRF guard
test('SSRF guard allows only https://github.com/<owner>/<repo>', () => {
  assert.equal(isValidGithubRepoUrl('https://github.com/megatron144/Vanguard-CI'), true);
  assert.equal(isValidGithubRepoUrl('https://github.com/megatron144/Vanguard-CI.git'), true);
  assert.equal(isValidGithubRepoUrl('http://github.com/megatron144/Vanguard-CI'), false);
  assert.equal(isValidGithubRepoUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isValidGithubRepoUrl('https://github.com/../etc/passwd'), false);
  assert.equal(isValidGithubRepoUrl('file:///etc/passwd'), false);
  assert.equal(isValidGithubRepoUrl('https://user:pass@github.com/a/b'), false);
});
