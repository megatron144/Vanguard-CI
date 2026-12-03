import React, { useState } from 'react';
import { Check, Copy, ShieldAlert, ShieldCheck } from 'lucide-react';

const SEVERITY_BADGE = {
  CRITICAL: 'bg-rose-500/20 text-rose-300 ring-rose-500/40',
  HIGH: 'bg-orange-500/20 text-orange-300 ring-orange-500/40',
  MEDIUM: 'bg-amber-500/20 text-amber-300 ring-amber-500/40',
  LOW: 'bg-sky-500/20 text-sky-300 ring-sky-500/40',
  CLEAN: 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/40'
};

export default function FindingsView({ scan, submittedCode }) {
  const [copiedIdx, setCopiedIdx] = useState(null);

  if (!scan) return null;

  const findings = scan.findings || [];
  const offendingLines = new Set(findings.map((f) => f.line));
  const codeLines = submittedCode ? submittedCode.split(/\r?\n/) : [];

  const copyPatch = async (patchText, idx) => {
    try {
      await navigator.clipboard.writeText(patchText);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <section
      aria-label="Findings View"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {scan.severity === 'CLEAN' ? (
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
          ) : (
            <ShieldAlert className="h-5 w-5 text-rose-400" />
          )}
          <h2 className="text-base font-semibold text-slate-100">
            Security Findings ({findings.length})
          </h2>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${
              SEVERITY_BADGE[scan.severity] || SEVERITY_BADGE.CLEAN
            }`}
          >
            {scan.severity}
          </span>
        </div>

        <div className="text-sm font-medium text-slate-300">
          Health Score:{' '}
          <span className="font-mono font-bold text-cyan-300">{scan.healthScore ?? 100}/100</span>
        </div>
      </div>

      {codeLines.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950">
          <div className="border-b border-slate-800 px-3 py-1.5 text-xs font-mono text-slate-400">
            {scan.input?.filename || 'submitted-input'}
          </div>
          <pre className="p-3 text-xs font-mono leading-relaxed">
            {codeLines.map((lineText, idx) => {
              const lineNum = idx + 1;
              const isHit = offendingLines.has(lineNum);
              return (
                <div
                  key={lineNum}
                  className={`flex gap-3 px-2 rounded ${
                    isHit ? 'bg-rose-500/15 text-rose-200' : 'text-slate-300'
                  }`}
                >
                  <span className="w-8 shrink-0 select-none text-right text-slate-500">
                    {lineNum}
                  </span>
                  <span className="whitespace-pre">{lineText || ' '}</span>
                </div>
              );
            })}
          </pre>
        </div>
      )}

      {findings.length === 0 ? (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-4 text-sm text-emerald-200">
          No CWE-class vulnerabilities detected. Gate passed with Health Score {scan.healthScore}/100.
        </div>
      ) : (
        <div className="space-y-4">
          {findings.map((finding, idx) => (
            <article
              key={`${finding.cwe}-${finding.file}-${finding.line}-${idx}`}
              className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-bold ring-1 ${
                      SEVERITY_BADGE[finding.severity] || SEVERITY_BADGE.LOW
                    }`}
                  >
                    {finding.severity}
                  </span>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-cyan-300">
                    {finding.cwe}
                  </span>
                  <h3 className="text-sm font-semibold text-slate-100">{finding.title}</h3>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  {finding.file}:{finding.line} ({finding.source})
                </span>
              </div>

              {finding.snippet && (
                <pre className="overflow-x-auto rounded bg-slate-900 p-2.5 font-mono text-xs text-rose-300">
                  {finding.snippet}
                </pre>
              )}

              <p className="text-xs leading-relaxed text-slate-300">{finding.remediation}</p>

              {finding.patch && (
                <div className="relative rounded-lg border border-slate-800 bg-slate-900/90">
                  <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5">
                    <span className="text-[11px] font-medium text-slate-400">
                      Suggested Remediation Patch
                    </span>
                    <button
                      type="button"
                      onClick={() => copyPatch(finding.patch, idx)}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
                    >
                      {copiedIdx === idx ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                    {finding.patch.split('\n').map((line, lineIdx) => (
                      <div
                        key={lineIdx}
                        className={
                          line.startsWith('+') && !line.startsWith('+++')
                            ? 'text-emerald-300'
                            : line.startsWith('-') && !line.startsWith('---')
                            ? 'text-rose-300'
                            : 'text-slate-400'
                        }
                      >
                        {line}
                      </div>
                    ))}
                  </pre>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
