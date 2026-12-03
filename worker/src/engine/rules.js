import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let cachedRuleset = null;

export function getRulesPath() {
  const candidates = [
    process.env.VANGUARD_RULES_PATH,
    path.resolve(__dirname, '../../../shared/rules.json'),
    path.resolve(__dirname, '../../shared/rules.json'),
    '/app/shared/rules.json'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Unable to locate shared/rules.json in: ${candidates.join(', ')}`);
}

export function loadRules() {
  if (cachedRuleset) {
    return cachedRuleset;
  }
  const rulesPath = getRulesPath();
  const raw = fs.readFileSync(rulesPath, 'utf8');
  cachedRuleset = JSON.parse(raw);
  return cachedRuleset;
}

export function resetRulesCache() {
  cachedRuleset = null;
}
