import React from 'react';
import { Activity, Cpu, Database, Layers, Zap } from 'lucide-react';

function HealthGauge({ score }) {
  const clamped = Math.max(0, Math.min(100, Number(score ?? 100)));
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const strokeColor =
    clamped >= 80 ? '#34d399' : clamped >= 50 ? '#fbbf24' : '#fb7185';

  return (
    <div className="relative flex h-16 w-16 items-center justify-center">
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64" aria-hidden="true">
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="#1e293b"
          strokeWidth="6"
        />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute font-mono text-xs font-bold text-slate-100">{clamped}</span>
    </div>
  );
}

export default function TelemetryCards({ stats }) {
  const cachePct = stats ? Math.round((stats.cacheHitRate || 0) * 100) : 0;

  let llmLabel = 'Degraded (No Key)';
  let llmBadgeClass = 'bg-amber-500/15 text-amber-300 ring-amber-500/30';
  if (stats?.chaosLlmOutage) {
    llmLabel = 'Chaos-forced outage';
    llmBadgeClass = 'bg-rose-500/15 text-rose-300 ring-rose-500/30';
  } else if (stats?.llmAvailable) {
    llmLabel = 'Available';
    llmBadgeClass = 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30';
  }

  return (
    <section aria-label="System Telemetry" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>Cache Hit Rate</span>
          <Zap className="h-4 w-4 text-cyan-400" />
        </div>
        <div className="mt-2 text-2xl font-bold text-slate-100">{cachePct}%</div>
        <div className="mt-1 text-xs text-slate-400">
          {stats?.totalScans ?? 0} total scans
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>LLM &amp; Fallbacks</span>
          <Cpu className="h-4 w-4 text-amber-400" />
        </div>
        <div className="mt-2 text-2xl font-bold text-slate-100">
          {stats?.fallbackCount ?? 0}
        </div>
        <div className="mt-1.5">
          <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${llmBadgeClass}`}>
            {llmLabel}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div>
          <div className="text-xs text-slate-400">Avg Health Score</div>
          <div className="mt-1 text-xl font-bold text-slate-100">
            {stats?.avgHealthScore ?? 100}
            <span className="text-xs font-normal text-slate-400">/100</span>
          </div>
        </div>
        <HealthGauge score={stats?.avgHealthScore ?? 100} />
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>Queue Depth</span>
          <Layers className="h-4 w-4 text-indigo-400" />
        </div>
        <div className="mt-2 text-2xl font-bold text-slate-100">{stats?.queueDepth ?? 0}</div>
        <div className="mt-1 text-xs text-slate-400">BullMQ waiting/active</div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>Infrastructure</span>
          <Database className="h-4 w-4 text-emerald-400" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${
              stats?.mongoUp
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                : 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
            }`}
          >
            <Activity className="h-3 w-3" /> Mongo {stats?.mongoUp ? 'Up' : 'Down'}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${
              stats?.redisUp
                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
            }`}
          >
            <Activity className="h-3 w-3" /> Redis {stats?.redisUp ? 'Up' : 'In-Process'}
          </span>
        </div>
      </div>
    </section>
  );
}
