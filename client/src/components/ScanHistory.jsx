import React from 'react';
import { Clock, History } from 'lucide-react';

const SEVERITY_PILL = {
  CRITICAL: 'bg-rose-500/20 text-rose-300 ring-rose-500/40',
  HIGH: 'bg-orange-500/20 text-orange-300 ring-orange-500/40',
  MEDIUM: 'bg-amber-500/20 text-amber-300 ring-amber-500/40',
  LOW: 'bg-sky-500/20 text-sky-300 ring-sky-500/40',
  CLEAN: 'bg-emerald-500/20 text-emerald-300 ring-emerald-500/40'
};

export default function ScanHistory({ scans, activeScanId, onSelect }) {
  return (
    <section
      aria-label="Scan History"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg"
    >
      <div className="mb-3 flex items-center gap-2">
        <History className="h-4 w-4 text-cyan-400" />
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Recent Scans
        </h2>
      </div>

      {scans.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-400">
          No scans recorded yet. Submit a snippet, diff, or GitHub repo above.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2 pr-3 font-medium">Target</th>
                <th className="py-2 pr-3 font-medium">Severity</th>
                <th className="py-2 pr-3 font-medium">Mode</th>
                <th className="py-2 pr-3 font-medium">Model</th>
                <th className="py-2 pr-3 font-medium">Duration</th>
                <th className="py-2 font-medium">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {scans.map((item) => {
                const durationMs =
                  item.completedAt && item.createdAt
                    ? Math.max(0, new Date(item.completedAt) - new Date(item.createdAt))
                    : null;
                const isSelected = item._id === activeScanId;

                return (
                  <tr
                    key={item._id}
                    onClick={() => onSelect(item._id)}
                    className={`cursor-pointer transition hover:bg-slate-800/50 ${
                      isSelected ? 'bg-cyan-950/25' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-mono text-slate-200">
                      {item.input?.filename || item.input?.repoUrl || item.input?.type}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                          SEVERITY_PILL[item.severity] || SEVERITY_PILL.CLEAN
                        }`}
                      >
                        {item.severity}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-300">{item.mode}</td>
                    <td className="py-2.5 pr-3 font-mono text-slate-400">{item.model || '—'}</td>
                    <td className="py-2.5 pr-3 text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {durationMs !== null ? `${durationMs} ms` : item.status}
                      </span>
                    </td>
                    <td className="py-2.5 font-mono font-semibold text-cyan-300">
                      {item.healthScore ?? 100}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
