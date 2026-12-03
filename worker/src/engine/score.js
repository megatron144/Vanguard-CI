export const SEVERITY_ORDER = ['CLEAN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const SEVERITY_WEIGHTS = {
  CRITICAL: 25,
  HIGH: 15,
  MEDIUM: 7,
  LOW: 3,
  CLEAN: 0
};

export function compareSeverity(a, b) {
  return SEVERITY_ORDER.indexOf(a) - SEVERITY_ORDER.indexOf(b);
}

export function maxSeverity(findings = []) {
  let highest = 'CLEAN';
  for (const finding of findings) {
    const sev = finding?.severity || 'CLEAN';
    if (compareSeverity(sev, highest) > 0) {
      highest = sev;
    }
  }
  return highest;
}

export function computeHealthScore(findings = []) {
  let penalty = 0;
  for (const finding of findings) {
    penalty += SEVERITY_WEIGHTS[finding?.severity] ?? 0;
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

export function computeSeverityAndScore(findings = []) {
  return {
    severity: maxSeverity(findings),
    healthScore: computeHealthScore(findings)
  };
}
