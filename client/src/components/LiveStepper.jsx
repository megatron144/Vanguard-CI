import React from 'react';
import { AlertTriangle, CheckCircle2, Circle, Loader2, XCircle, Wifi, WifiOff } from 'lucide-react';

const ORDERED_STAGES = [
  { id: 'queued', label: 'Queued' },
  { id: 'sandbox_init', label: 'Sandbox Init' },
  { id: 'static_cwe', label: 'Static CWE' },
  { id: 'llm_audit', label: 'LLM Audit' },
  { id: 'completed', label: 'Completed' }
];

export default function LiveStepper({ scan, socketConnected }) {
  if (!scan) return null;

  const stagesByName = new Map((scan.stages || []).map((s) => [s.name, s]));
  const isFailed = scan.status === 'failed';
  const currentIdx = ORDERED_STAGES.findIndex((s) => s.id === scan.status);

  return (
    <section
      aria-label="Live Scan Pipeline"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Pipeline Execution
          </h2>
          <span className="font-mono text-xs text-slate-400">#{scan._id?.slice(-8)}</span>
          {scan.cacheHit && (
            <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-medium text-cyan-300 ring-1 ring-cyan-500/30">
              SHA-256 Cache Hit
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {scan.mode === 'deterministic_fallback' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/40">
              <AlertTriangle className="h-3.5 w-3.5" />
              Deterministic Fallback
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs ${
              socketConnected
                ? 'bg-emerald-500/10 text-emerald-300'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            {socketConnected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {socketConnected ? 'Live WS' : 'Polling 1.5s'}
          </span>
        </div>
      </div>

      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-5">
        {ORDERED_STAGES.map((step, idx) => {
          const recorded = stagesByName.get(step.id);
          const done = Boolean(recorded) || (scan.status === 'completed' && idx <= 4);
          const active = !isFailed && scan.status !== 'completed' && idx === currentIdx + 1;

          return (
            <li
              key={step.id}
              className={`rounded-lg border p-3 transition ${
                isFailed && idx === currentIdx
                  ? 'border-rose-500/50 bg-rose-950/20'
                  : done
                  ? 'border-emerald-500/30 bg-emerald-950/15'
                  : active
                  ? 'border-cyan-500/40 bg-cyan-950/20'
                  : 'border-slate-800 bg-slate-950/50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">{step.label}</span>
                {isFailed && idx === currentIdx ? (
                  <XCircle className="h-4 w-4 text-rose-400" />
                ) : done ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : active ? (
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                ) : (
                  <Circle className="h-4 w-4 text-slate-600" />
                )}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-400">
                {recorded?.ms !== undefined ? `${recorded.ms} ms` : active ? 'running...' : 'pending'}
              </div>
              {recorded?.detail && (
                <div className="mt-1 truncate text-[11px] font-mono text-slate-300" title={recorded.detail}>
                  {recorded.detail}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {scan.mode === 'deterministic_fallback' && scan.fallbackReason && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
          LLM bypassed ({scan.fallbackReason}). Completed reliably via deterministic CWE engine.
        </div>
      )}

      {scan.status === 'failed' && scan.error && (
        <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
          Scan failed: {scan.error}
        </div>
      )}
    </section>
  );
}
