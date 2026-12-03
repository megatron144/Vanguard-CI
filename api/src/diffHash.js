import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedRulesVersion = null;

export function getRulesVersion() {
  if (cachedRulesVersion) return cachedRulesVersion;

  const candidates = [
    process.env.VANGUARD_RULES_PATH,
    path.resolve(__dirname, '../../shared/rules.json'),
    '/app/shared/rules.json'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      cachedRulesVersion = String(parsed.version || '1.0.0');
      return cachedRulesVersion;
    }
  }
  cachedRulesVersion = '1.0.0';
  return cachedRulesVersion;
}

export function normalizeDiffContent(rawContent = '') {
  const lf = String(rawContent).replace(/\r\n/g, '\n');
  const lines = lf.split('\n');
  const out = [];

  for (const line of lines) {
    const trimmedRight = line.replace(/[ \t]+$/, '');
    // Drop git index header lines (e.g., "index 1a2b3c4..5d6e7f8 100644")
    if (/^index\s+[0-9a-f]{4,}\.\.[0-9a-f]{4,}(?:\s+\d+)?$/i.test(trimmedRight)) {
      continue;
    }
    // Strip timestamps appended after tab on --- / +++ unified diff headers
    if (/^(---|\+\+\+)\s+/.test(trimmedRight)) {
      out.push(trimmedRight.split('\t')[0].replace(/[ \t]+$/, ''));
      continue;
    }
    out.push(trimmedRight);
  }

  return out.join('\n').trim();
}

export function computeDiffHash(tenantId, rawContent, rulesVersion = getRulesVersion()) {
  const normalized = normalizeDiffContent(rawContent);
  return crypto
    .createHash('sha256')
    .update(`${rulesVersion}|${String(tenantId)}|${normalized}`)
    .digest('hex');
}
