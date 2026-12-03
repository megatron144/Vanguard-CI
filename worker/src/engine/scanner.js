import { loadRules } from './rules.js';
import { generatePatch } from './patches.js';
import { computeSeverityAndScore } from './score.js';

const PLACEHOLDER_DENYLIST = [
  'changeme',
  'example',
  'xxxx',
  'placeholder',
  'your_',
  'your-',
  'dummy',
  'sample',
  'test_',
  'replace_me',
  '<your',
  '12345678',
  'password',
  'secret_here',
  'redacted',
  'not-a-secret'
];

export function shannonEntropy(str) {
  if (!str || str.length === 0) return 0;
  const counts = new Map();
  for (const ch of str) {
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function parseUnifiedDiff(diffText) {
  const lines = String(diffText || '').split(/\r?\n/);
  const entries = [];
  let currentFile = 'diff.patch';
  let newLineNum = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];

    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4).split('\t')[0].trim();
      if (target !== '/dev/null') {
        currentFile = target.startsWith('b/') ? target.slice(2) : target;
      }
      continue;
    }

    if (raw.startsWith('--- ')) {
      continue;
    }

    const hunkMatch = raw.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunkMatch) {
      newLineNum = Number.parseInt(hunkMatch[1], 10);
      continue;
    }

    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      entries.push({
        file: currentFile,
        line: newLineNum || 1,
        text: raw.slice(1),
        rawDiffLine: i + 1
      });
      newLineNum += 1;
    } else if (raw.startsWith(' ')) {
      newLineNum += 1;
    }
  }

  return entries;
}

function getWindowText(entries, idx, before = 3, after = 3) {
  const start = Math.max(0, idx - before);
  const end = Math.min(entries.length - 1, idx + after);
  return entries.slice(start, end + 1).map((e) => e.text).join('\n');
}

function hasAnyNegative(rule, text) {
  for (const neg of rule.negatives || []) {
    if (new RegExp(neg, 'i').test(text)) {
      return true;
    }
  }
  return false;
}

function isPureStaticStringArg(callArgText) {
  const trimmed = callArgText.trim();
  // Pure single or double quoted string without concatenation or template interpolation
  if (/^['"][^'"]*['"]\s*(\)|,)/.test(trimmed) && !trimmed.includes('+') && !trimmed.includes('${')) {
    return true;
  }
  // Pure static backtick without ${}
  if (/^`[^`$]*`\s*(\)|,)/.test(trimmed)) {
    return true;
  }
  return false;
}

function validateCWE78(rule, line, entries, idx) {
  const near = getWindowText(entries, idx, 2, 2);
  if (hasAnyNegative(rule, line) || /shell\s*:\s*false|shell\s*=\s*False/i.test(near)) {
    return { valid: false };
  }

  // Reject RegExp.prototype.exec(...) unless receiver is child_process/cp/child/shell/require('child_process')
  if (
    /\.exec\s*\(/.test(line) &&
    !/(?:child_process|cp|child|shell|require\s*\(\s*['"]child_process['"]\s*\))\s*\.\s*exec\s*\(/i.test(
      line
    )
  ) {
    return { valid: false };
  }

  // Python subprocess.* requires shell=True
  if (/subprocess\.(run|Popen|call|check_output)\s*\(/.test(line)) {
    if (!/shell\s*=\s*True/i.test(near)) {
      return { valid: false };
    }
    if (/\[[^\]]*\]/.test(line) && !/\+|f['"]|\.format|%|req\./.test(line)) {
      return { valid: false };
    }
    return { valid: true };
  }

  // Node spawn / spawnSync requires shell: true and dynamic/non-literal args
  if (/\b(spawn|spawnSync)\s*\(/.test(line)) {
    if (!/shell\s*:\s*true/i.test(near)) {
      return { valid: false };
    }
    return { valid: true };
  }

  // Node exec / execSync
  const execMatch = line.match(/(?:child_process|cp|child)?\.?\b(exec|execSync)\s*\((.*)/);
  if (execMatch) {
    const args = execMatch[2] || '';
    if (isPureStaticStringArg(args)) {
      return { valid: false };
    }
    return { valid: true };
  }

  // Python os.system
  const osSysMatch = line.match(/os\.system\s*\((.*)/);
  if (osSysMatch) {
    if (isPureStaticStringArg(osSysMatch[1] || '') && !/f['"]/.test(osSysMatch[1])) {
      return { valid: false };
    }
    return { valid: true };
  }

  // PHP shell_exec / passthru / system
  if (/\b(shell_exec|passthru|system)\s*\(/.test(line)) {
    const phpMatch = line.match(/\b(?:shell_exec|passthru|system)\s*\((.*)/);
    const args = phpMatch?.[1] || '';
    if (/\$|\./.test(args) && !isPureStaticStringArg(args)) {
      return { valid: true };
    }
    return { valid: false };
  }

  // eval() only when clearly tied to shell/process/request input
  if (/\beval\s*\(/.test(line)) {
    if (/(req\.|\$_|child_process|os\.system|subprocess|execSync)/i.test(near)) {
      return { valid: true };
    }
    return { valid: false };
  }

  return { valid: false };
}

function validateCWE89(rule, line, entries, idx) {
  const near = getWindowText(entries, idx, 3, 2);
  if (hasAnyNegative(rule, near)) {
    return { valid: false };
  }

  let valid = false;
  // SQL query/execute/raw with concatenation or template interpolation
  if (/\.(query|execute|raw)\s*\(/.test(line)) {
    const hasConcatOrInterp = /\$\{|[+%]|f['"]|\.format\s*\(/.test(line);
    const hasSqlOrVar = /(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|sql|query)/i.test(near);
    if (hasConcatOrInterp && hasSqlOrVar) {
      valid = true;
    }
  }

  // Mongo $where or $regex with dynamic/request input
  if (/\$where\b/.test(line) || (/\$regex\b/.test(line) && /(req\.|input|user)/i.test(near))) {
    valid = true;
  }

  // Mongo find(req.body) / find({ ...req.query })
  if (/\.(find|findOne|findOneAndUpdate|deleteMany|updateMany)\s*\(\s*(\.\.\.\s*)?(req\.(body|query|params)|\{\s*\.\.\.\s*req\.(body|query))/.test(line)) {
    valid = true;
  }

  if (!valid) {
    return { valid: false };
  }

  const directReqInput = /req\.(body|query|params|headers)/.test(near);
  return {
    valid: true,
    severity: directReqInput ? 'CRITICAL' : rule.severity
  };
}

function validateCWE79(rule, line, entries, idx) {
  const near = getWindowText(entries, idx, 2, 2);
  if (hasAnyNegative(rule, near)) {
    return { valid: false };
  }

  // innerHTML = ...
  const innerMatch = line.match(/\.innerHTML\s*=\s*(.+)/);
  if (innerMatch) {
    const rhs = innerMatch[1].replace(/;$/, '').trim();
    if (/^['"][^'"]*['"]$/.test(rhs) || /^`[^`$]*`$/.test(rhs)) {
      return { valid: false };
    }
    return { valid: true };
  }

  // document.write(...)
  const docWriteMatch = line.match(/document\.write\s*\((.*)/);
  if (docWriteMatch) {
    if (isPureStaticStringArg(docWriteMatch[1] || '')) {
      return { valid: false };
    }
    return { valid: true };
  }

  // dangerouslySetInnerHTML
  if (/dangerouslySetInnerHTML\s*[:=]/.test(line)) {
    if (/\{\{\s*__html\s*:\s*['"][^'"]*['"]\s*\}\}/.test(line)) {
      return { valid: false };
    }
    return { valid: true };
  }

  // res.send / res.write with unescaped req.* or interpolated HTML
  if (/res\.(send|write)\s*\(/.test(line)) {
    if (/req\.(query|body|params)/.test(near) && !/res\.json\s*\(/.test(line)) {
      return { valid: true };
    }
    if (/<[a-z][^>]*>.*\$\{/.test(line)) {
      return { valid: true };
    }
    return { valid: false };
  }

  return { valid: false };
}

function validateCWE798(rule, line) {
  if (hasAnyNegative(rule, line)) {
    return { valid: false };
  }

  if (/AKIA[0-9A-Z]{16}/.test(line)) return { valid: true };
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) return { valid: true };
  if (/gh[pousr]_[A-Za-z0-9]{36,}/.test(line)) return { valid: true };

  const match = line.match(
    /(?:password|passwd|secret|api_key|apikey|api-key|token|auth_token)\s*[:=]\s*['"]([^'"]{8,})['"]/i
  );
  if (!match) {
    return { valid: false };
  }

  const secretVal = match[1];
  const lower = secretVal.toLowerCase();
  if (PLACEHOLDER_DENYLIST.some((p) => lower.includes(p))) {
    return { valid: false };
  }
  if (/(.)\1{5,}/.test(secretVal)) {
    return { valid: false };
  }
  if (shannonEntropy(secretVal) < 3.0) {
    return { valid: false };
  }

  return { valid: true };
}

function validateCWE22(rule, line, entries, idx) {
  const near = getWindowText(entries, idx, 4, 4);
  if (hasAnyNegative(rule, near) || /startsWith\s*\(\s*path\.resolve/i.test(near)) {
    return { valid: false };
  }

  // Ignore simple static paths and __dirname joins with static literals
  if (/path\.(join|resolve)\s*\(\s*__dirname\s*,\s*(['"][^'"]+['"]\s*,?\s*)+\)/.test(line)) {
    return { valid: false };
  }

  // Check for untrusted input or traversal concatenation
  const hasReqInput = /req\.(query|params|body|headers)/.test(near);
  const hasTraversalConcat = /\.\.[/\\]/.test(line) && (/\+|\$\{/.test(line) || hasReqInput);
  const hasDynamicFsOrOpen =
    /(?:fs\.\w+|\bopen)\s*\(([^)]+)\)/.test(line) &&
    (hasReqInput || (/\$\{|\+/.test(line) && !/__dirname|process\.cwd\(\)/.test(line)));
  const hasDynamicPathJoin =
    /path\.(join|resolve)\s*\(/.test(line) && hasReqInput;

  if (hasReqInput && /(fs\.|path\.(join|resolve)|\bopen\s*\()/.test(line)) {
    return { valid: true };
  }
  if (hasTraversalConcat || hasDynamicFsOrOpen || hasDynamicPathJoin) {
    return { valid: true };
  }

  return { valid: false };
}

function validateCWE639(rule, line, entries, idx) {
  if (!/\.(findById|findByIdAndUpdate|findByIdAndDelete|findByPk|findOne)\s*\(/.test(line)) {
    return { valid: false };
  }

  const tightWindow = getWindowText(entries, idx, 3, 2);
  if (!/req\.params\./.test(tightWindow)) {
    return { valid: false };
  }

  const handlerWindow = getWindowText(entries, idx, 8, 8);
  const hasTenantFilter = /\b(tenantId|ownerId|orgId|userId|accountId|workspaceId|createdBy)\b/.test(
    handlerWindow
  );
  if (hasTenantFilter) {
    return { valid: false };
  }

  return { valid: true };
}

const VALIDATORS = {
  'CWE-78': validateCWE78,
  'CWE-89': validateCWE89,
  'CWE-79': validateCWE79,
  'CWE-798': validateCWE798,
  'CWE-22': validateCWE22,
  'CWE-639': validateCWE639
};

export function scanEntries(entries, ruleset = loadRules()) {
  const findings = [];
  const seen = new Set();

  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    const lineText = entry.text || '';
    if (!lineText.trim()) continue;

    for (const rule of ruleset.rules || []) {
      const matchedPattern = (rule.patterns || []).some((pattern) =>
        new RegExp(pattern, 'i').test(lineText)
      );
      if (!matchedPattern) continue;

      const validator = VALIDATORS[rule.cwe];
      const result = validator
        ? validator(rule, lineText, entries, idx)
        : { valid: !hasAnyNegative(rule, lineText) };

      if (!result || !result.valid) continue;

      const dedupKey = `${rule.cwe}:${entry.file}:${entry.line}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const severity = result.severity || rule.severity;
      findings.push({
        cwe: rule.cwe,
        title: rule.title,
        severity,
        file: entry.file,
        line: entry.line,
        snippet: lineText.trim(),
        source: 'static',
        remediation: rule.remediation,
        patch: generatePatch(rule, lineText)
      });
    }
  }

  const { severity, healthScore } = computeSeverityAndScore(findings);
  return { findings, severity, healthScore };
}

export function scanCode({ type = 'snippet', content = '', filename = 'snippet.js', files = [] }, ruleset = loadRules()) {
  let entries = [];

  if (type === 'diff') {
    entries = parseUnifiedDiff(content);
  } else if (Array.isArray(files) && files.length > 0) {
    for (const f of files) {
      const lines = String(f.content || '').split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        entries.push({ file: f.file, line: i + 1, text: lines[i] });
      }
    }
  } else {
    const lines = String(content || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      entries.push({ file: filename || 'snippet.js', line: i + 1, text: lines[i] });
    }
  }

  const result = scanEntries(entries, ruleset);
  return {
    ...result,
    entries
  };
}
