import { config } from '../config.js';
import { computeComplexity } from '../engine/complexity.js';
import { computeSeverityAndScore } from '../engine/score.js';
import { callGeminiAudit, geminiBreaker } from './gemini.js';

export function buildContextSlices(entries = [], findings = [], radius = 20) {
  if (!entries.length) return [];

  // Group entries by file
  const byFile = new Map();
  for (const e of entries) {
    if (!byFile.has(e.file)) byFile.set(e.file, []);
    byFile.get(e.file).push(e);
  }

  if (findings.length === 0) {
    const slices = [];
    for (const [file, fileEntries] of byFile.entries()) {
      slices.push({
        file,
        startLine: fileEntries[0]?.line || 1,
        endLine: fileEntries[fileEntries.length - 1]?.line || 1,
        content: fileEntries
          .slice(0, 80)
          .map((e) => `${e.line}: ${e.text}`)
          .join('\n')
      });
      if (slices.length >= 5) break;
    }
    return slices;
  }

  const slices = [];
  const seenRanges = new Set();

  for (const f of findings) {
    const fileEntries = byFile.get(f.file) || entries;
    const minLine = Math.max(1, (f.line || 1) - radius);
    const maxLine = (f.line || 1) + radius;
    const sliceEntries = fileEntries.filter((e) => e.line >= minLine && e.line <= maxLine);
    if (sliceEntries.length === 0) continue;

    const startLine = sliceEntries[0].line;
    const endLine = sliceEntries[sliceEntries.length - 1].line;
    const key = `${f.file}:${startLine}:${endLine}`;
    if (seenRanges.has(key)) continue;
    seenRanges.add(key);

    slices.push({
      file: f.file,
      startLine,
      endLine,
      content: sliceEntries.map((e) => `${e.line}: ${e.text}`).join('\n')
    });
  }

  return slices;
}

export function mergeLlmFindings(staticFindings, llmOutput) {
  // Deep copy static findings; NEVER lower severity of deterministic findings
  const merged = staticFindings.map((f) => ({ ...f }));

  for (const refined of llmOutput?.refinedRemediations || []) {
    const target = merged.find(
      (f) => f.cwe === refined.cwe && f.file === refined.file && f.line === refined.line
    );
    if (target && refined.remediation) {
      target.remediation = refined.remediation;
    }
  }

  const existingKeys = new Set(merged.map((f) => `${f.cwe}:${f.file}:${f.line}`));
  for (const extra of llmOutput?.additionalFindings || []) {
    const key = `${extra.cwe}:${extra.file}:${extra.line}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    merged.push({
      cwe: extra.cwe,
      title: extra.title,
      severity: extra.severity,
      file: extra.file,
      line: extra.line,
      snippet: extra.snippet || '',
      source: 'llm',
      remediation: extra.remediation,
      patch: extra.patch || ''
    });
  }

  return merged;
}

export async function runLlmAudit({
  entries,
  staticFindings,
  runtimeConfig = config,
  isChaosEnabled = async () => false,
  breaker = geminiBreaker,
  callAudit = callGeminiAudit
}) {
  const slices = buildContextSlices(entries, staticFindings, 20);
  const complexity = computeComplexity(
    slices,
    staticFindings,
    runtimeConfig.COMPLEXITY_PRO_THRESHOLD
  );

  // Skip LLM if clean AND low complexity
  if (complexity.route === 'skip') {
    const { severity, healthScore } = computeSeverityAndScore(staticFindings);
    return {
      mode: 'deterministic',
      model: null,
      findings: staticFindings,
      severity,
      healthScore,
      complexity,
      fallbackReason: null,
      llmInvoked: false
    };
  }

  const modelTier = complexity.route; // 'flash' | 'pro'
  const modelName =
    modelTier === 'pro' ? runtimeConfig.GEMINI_MODEL_PRO : runtimeConfig.GEMINI_MODEL_FLASH;

  const fallback = (reason) => {
    const { severity, healthScore } = computeSeverityAndScore(staticFindings);
    return {
      mode: 'deterministic_fallback',
      model: null,
      findings: staticFindings,
      severity,
      healthScore,
      complexity,
      fallbackReason: reason,
      llmInvoked: false
    };
  };

  if (!runtimeConfig.GEMINI_API_KEY) {
    return fallback('GEMINI_API_KEY is not configured');
  }

  if (await isChaosEnabled()) {
    return fallback('Chaos LLM outage enabled');
  }

  if (!breaker.canAttempt()) {
    return fallback('LLM circuit breaker is OPEN');
  }

  try {
    const llmOutput = await callAudit({
      modelName,
      apiKey: runtimeConfig.GEMINI_API_KEY,
      timeoutMs: runtimeConfig.LLM_TIMEOUT_MS,
      slices,
      staticFindings
    });
    breaker.recordSuccess();

    const mergedFindings = mergeLlmFindings(staticFindings, llmOutput);
    const { severity, healthScore } = computeSeverityAndScore(mergedFindings);

    return {
      mode: 'llm_assisted',
      model: modelTier,
      findings: mergedFindings,
      severity,
      healthScore,
      complexity,
      fallbackReason: null,
      llmInvoked: true
    };
  } catch (err) {
    breaker.recordFailure();
    return fallback(err?.message || 'LLM request failed');
  }
}
