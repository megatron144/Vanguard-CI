import fs from 'node:fs';
import path from 'node:path';
import { loadRules } from '../engine/rules.js';

function walkDir(dir, baseDir = dir, acc = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(full, baseDir, acc);
    } else if (entry.isFile()) {
      acc.push({
        file: path.relative(baseDir, full).replaceAll(path.sep, '/'),
        fullPath: full
      });
    }
  }
  return acc;
}

export async function runInlineSandbox({ targetDir }) {
  const ruleset = loadRules();
  const files = walkDir(targetDir);
  const candidates = [];

  for (const f of files) {
    const content = fs.readFileSync(f.fullPath, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i];
      for (const rule of ruleset.rules || []) {
        const matched = (rule.patterns || []).some((p) => new RegExp(p, 'i').test(lineText));
        if (matched) {
          candidates.push({
            ruleId: rule.id,
            cwe: rule.cwe,
            file: f.file,
            line: i + 1,
            text: lineText
          });
        }
      }
    }
  }

  return {
    driver: 'inline',
    candidates
  };
}
