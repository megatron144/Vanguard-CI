import { z } from 'zod';
import { config } from '../config.js';

export const llmResponseSchema = z.object({
  additionalFindings: z
    .array(
      z.object({
        cwe: z.string().min(1),
        title: z.string().min(1),
        severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
        file: z.string().min(1),
        line: z.number().int().positive(),
        snippet: z.string().default(''),
        remediation: z.string().min(1),
        patch: z.string().default('')
      })
    )
    .default([]),
  refinedRemediations: z
    .array(
      z.object({
        cwe: z.string().min(1),
        file: z.string().min(1),
        line: z.number().int().positive(),
        remediation: z.string().min(1)
      })
    )
    .default([])
});

export class CircuitBreaker {
  constructor({ failureThreshold = 3, resetTimeoutMs = 30000, nowFn = () => Date.now() } = {}) {
    this.failureThreshold = failureThreshold;
    this.resetTimeoutMs = resetTimeoutMs;
    this.nowFn = nowFn;
    this.failures = 0;
    this.state = 'CLOSED'; // CLOSED | OPEN | HALF_OPEN
    this.openedAt = 0;
  }

  canAttempt() {
    if (this.state === 'CLOSED') {
      return true;
    }
    if (this.state === 'OPEN') {
      if (this.nowFn() - this.openedAt >= this.resetTimeoutMs) {
        this.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }
    // HALF_OPEN allows a single probe
    return true;
  }

  recordSuccess() {
    this.failures = 0;
    this.state = 'CLOSED';
  }

  recordFailure() {
    this.failures += 1;
    if (this.state === 'HALF_OPEN' || this.failures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.openedAt = this.nowFn();
    }
  }

  getState() {
    // Refresh OPEN -> HALF_OPEN view if timeout elapsed
    if (this.state === 'OPEN' && this.nowFn() - this.openedAt >= this.resetTimeoutMs) {
      return 'HALF_OPEN';
    }
    return this.state;
  }
}

export const geminiBreaker = new CircuitBreaker({ failureThreshold: 3, resetTimeoutMs: 30000 });

export function buildAuditPrompt(slices, staticFindings) {
  const schemaDescription = `{
  "additionalFindings": [
    {
      "cwe": "CWE-XXX",
      "title": "Short title",
      "severity": "CRITICAL | HIGH | MEDIUM | LOW",
      "file": "filename",
      "line": 1,
      "snippet": "offending code line",
      "remediation": "actionable remediation",
      "patch": "unified before/after patch"
    }
  ],
  "refinedRemediations": [
    {
      "cwe": "CWE-XXX",
      "file": "filename",
      "line": 1,
      "remediation": "improved context-specific remediation"
    }
  ]
}`;

  return [
    'You are Vanguard-CI, a senior application security auditor.',
    'Analyze ONLY the provided code slices and existing static findings.',
    'Do NOT lower the severity of any static finding.',
    'Return strictly valid JSON matching this schema (no markdown fences):',
    schemaDescription,
    '',
    'Static findings already confirmed:',
    JSON.stringify(
      staticFindings.map((f) => ({
        cwe: f.cwe,
        severity: f.severity,
        file: f.file,
        line: f.line,
        snippet: f.snippet
      })),
      null,
      2
    ),
    '',
    'Code slices:',
    JSON.stringify(slices, null, 2)
  ].join('\n');
}

export async function callGeminiAudit({
  modelName,
  apiKey = config.GEMINI_API_KEY,
  timeoutMs = config.LLM_TIMEOUT_MS,
  slices,
  staticFindings,
  fetchFn = globalThis.fetch
}) {
  if (!apiKey) {
    throw new Error('missing_api_key');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('llm_timeout')), timeoutMs);

  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: buildAuditPrompt(slices, staticFindings) }]
          }
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1
        }
      }),
      signal: controller.signal
    });

    if (!res.ok) {
      throw new Error(`gemini_http_${res.status}`);
    }

    const body = await res.json();
    const text = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== 'string' || !text.trim()) {
      throw new Error('gemini_empty_response');
    }

    let parsedJson;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new Error('gemini_invalid_json');
    }

    const validated = llmResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new Error('gemini_schema_mismatch');
    }

    return validated.data;
  } catch (err) {
    if (err?.name === 'AbortError' || err?.message === 'llm_timeout') {
      throw new Error('llm_timeout');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
