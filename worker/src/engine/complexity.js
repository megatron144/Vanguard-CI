const BRANCHING_RE = /\b(if|else|switch|case|for|while|catch|elif)\b|&&|\|\||\?/g;
const TAINT_RE = /(req\.(body|query|params|headers|cookies)|process\.argv|input\s*\(|sys\.argv|\$_(GET|POST|REQUEST|COOKIE))/i;

function computeMaxNesting(lines) {
  let depth = 0;
  let maxDepth = 0;
  for (const line of lines) {
    for (const ch of line) {
      if (ch === '{') {
        depth += 1;
        if (depth > maxDepth) maxDepth = depth;
      } else if (ch === '}') {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  // Fallback for indentation-based languages (e.g. Python)
  if (maxDepth === 0) {
    for (const line of lines) {
      if (!line.trim()) continue;
      const spaces = line.match(/^(\s*)/)?.[1]?.length || 0;
      const indentDepth = Math.floor(spaces / 2);
      if (indentDepth > maxDepth) maxDepth = indentDepth;
    }
  }
  return maxDepth;
}

export function computeComplexity(slices = [], findings = [], proThreshold = 60) {
  const combinedLines = [];
  for (const slice of slices) {
    const content = typeof slice === 'string' ? slice : slice.content || '';
    combinedLines.push(...content.split(/\r?\n/));
  }

  const nonEmptyLines = combinedLines.filter((l) => l.trim().length > 0);
  const loc = nonEmptyLines.length;

  let branchCount = 0;
  for (const line of nonEmptyLines) {
    const matches = line.match(BRANCHING_RE);
    if (matches) branchCount += matches.length;
  }

  const nestingDepth = computeMaxNesting(nonEmptyLines);

  // Count taint hints within 15 lines of a finding sink (or general taint lines if no findings)
  let taintHints = 0;
  if (findings.length > 0) {
    const countedLines = new Set();
    for (const f of findings) {
      const targetIdx = Math.max(0, (f.line || 1) - 1);
      const start = Math.max(0, targetIdx - 15);
      const end = Math.min(combinedLines.length - 1, targetIdx + 15);
      for (let i = start; i <= end; i += 1) {
        if (!countedLines.has(i) && TAINT_RE.test(combinedLines[i] || '')) {
          taintHints += 1;
          countedLines.add(i);
        }
      }
    }
  } else {
    for (const line of nonEmptyLines) {
      if (TAINT_RE.test(line)) taintHints += 1;
    }
  }

  // Normalize into 0..100 score
  const locScore = Math.min(30, loc * 0.25);
  const branchScore = Math.min(25, branchCount * 2.5);
  const nestingScore = Math.min(20, nestingDepth * 4);
  const taintScore = Math.min(25, taintHints * 8);

  const score = Math.min(100, Math.round(locScore + branchScore + nestingScore + taintScore));

  let route = 'flash';
  if (findings.length === 0 && score < 20) {
    route = 'skip';
  } else if (score >= proThreshold) {
    route = 'pro';
  }

  return {
    score,
    route,
    metrics: {
      loc,
      branchCount,
      nestingDepth,
      taintHints
    }
  };
}
