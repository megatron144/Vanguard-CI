import test from 'node:test';
import assert from 'node:assert/strict';
import { CircuitBreaker, callGeminiAudit } from '../src/llm/gemini.js';
import { runLlmAudit, mergeLlmFindings } from '../src/llm/router.js';

const baseStaticFinding = {
  cwe: 'CWE-78',
  title: 'OS Command Injection',
  severity: 'CRITICAL',
  file: 'a.js',
  line: 1,
  snippet: 'exec("ls " + req.query.d)',
  source: 'static',
  remediation: 'Use execFile',
  patch: ''
};

const entries = [{ file: 'a.js', line: 1, text: 'exec("ls " + req.query.d)' }];

test('Fallback to deterministic_fallback when GEMINI_API_KEY is missing', async () => {
  const res = await runLlmAudit({
    entries,
    staticFindings: [baseStaticFinding],
    runtimeConfig: {
      GEMINI_API_KEY: '',
      GEMINI_MODEL_FLASH: 'gemini-2.5-flash',
      GEMINI_MODEL_PRO: 'gemini-2.5-pro',
      LLM_TIMEOUT_MS: 500,
      COMPLEXITY_PRO_THRESHOLD: 60
    }
  });
  assert.equal(res.mode, 'deterministic_fallback');
  assert.equal(res.model, null);
  assert.match(res.fallbackReason, /GEMINI_API_KEY/i);
  assert.equal(res.findings.length, 1);
});

test('Fallback on LLM timeout via AbortController', async () => {
  const slowFetch = (_url, { signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  const breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 30000 });
  const res = await runLlmAudit({
    entries,
    staticFindings: [baseStaticFinding],
    runtimeConfig: {
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL_FLASH: 'gemini-2.5-flash',
      GEMINI_MODEL_PRO: 'gemini-2.5-pro',
      LLM_TIMEOUT_MS: 30,
      COMPLEXITY_PRO_THRESHOLD: 60
    },
    breaker,
    callAudit: (opts) => callGeminiAudit({ ...opts, fetchFn: slowFetch })
  });

  assert.equal(res.mode, 'deterministic_fallback');
  assert.equal(res.fallbackReason, 'llm_timeout');
  assert.equal(res.severity, 'CRITICAL');
});

test('Fallback on invalid JSON from Gemini', async () => {
  const badJsonFetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ text: 'not valid json {{{' }] } }]
    })
  });

  const breaker = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 30000 });
  const res = await runLlmAudit({
    entries,
    staticFindings: [baseStaticFinding],
    runtimeConfig: {
      GEMINI_API_KEY: 'test-key',
      GEMINI_MODEL_FLASH: 'gemini-2.5-flash',
      GEMINI_MODEL_PRO: 'gemini-2.5-pro',
      LLM_TIMEOUT_MS: 1000,
      COMPLEXITY_PRO_THRESHOLD: 60
    },
    breaker,
    callAudit: (opts) => callGeminiAudit({ ...opts, fetchFn: badJsonFetch })
  });

  assert.equal(res.mode, 'deterministic_fallback');
  assert.equal(res.fallbackReason, 'gemini_invalid_json');
});

test('Circuit breaker opens after 3 failures for 30s, then transitions to half-open', () => {
  let now = 1000;
  const breaker = new CircuitBreaker({
    failureThreshold: 3,
    resetTimeoutMs: 30000,
    nowFn: () => now
  });

  assert.equal(breaker.canAttempt(), true);
  breaker.recordFailure();
  breaker.recordFailure();
  assert.equal(breaker.getState(), 'CLOSED');
  assert.equal(breaker.canAttempt(), true);

  breaker.recordFailure();
  assert.equal(breaker.getState(), 'OPEN');
  assert.equal(breaker.canAttempt(), false);

  now += 29999;
  assert.equal(breaker.canAttempt(), false);

  now += 1;
  assert.equal(breaker.getState(), 'HALF_OPEN');
  assert.equal(breaker.canAttempt(), true);

  breaker.recordSuccess();
  assert.equal(breaker.getState(), 'CLOSED');
});

test('LLM can refine remediation and add findings but never lower deterministic severity', () => {
  const merged = mergeLlmFindings([baseStaticFinding], {
    refinedRemediations: [
      { cwe: 'CWE-78', file: 'a.js', line: 1, remediation: 'Use execFile with allowlisted dir' }
    ],
    additionalFindings: [
      {
        cwe: 'CWE-20',
        title: 'Missing Input Validation',
        severity: 'MEDIUM',
        file: 'a.js',
        line: 2,
        snippet: 'const dir = req.query.d',
        remediation: 'Validate dir with zod',
        patch: ''
      }
    ]
  });

  assert.equal(merged.length, 2);
  assert.equal(merged[0].severity, 'CRITICAL');
  assert.equal(merged[0].remediation, 'Use execFile with allowlisted dir');
  assert.equal(merged[1].source, 'llm');
});
