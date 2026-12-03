import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Shield } from 'lucide-react';
import {
  createScan,
  getScan,
  getStats,
  getStoredApiKey,
  listScans,
  setStoredApiKey
} from './lib/api.js';
import { createVanguardSocket } from './lib/socket.js';
import TelemetryCards from './components/TelemetryCards.jsx';
import ScanConsole from './components/ScanConsole.jsx';
import LiveStepper from './components/LiveStepper.jsx';
import FindingsView from './components/FindingsView.jsx';
import ScanHistory from './components/ScanHistory.jsx';

export default function App() {
  const [apiKey, setApiKey] = useState(getStoredApiKey);
  const [stats, setStats] = useState(null);
  const [scans, setScans] = useState([]);
  const [activeScan, setActiveScan] = useState(null);
  const [submittedCode, setSubmittedCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [socketConnected, setSocketConnected] = useState(false);

  const socketRef = useRef(null);
  const activeScanIdRef = useRef(null);

  const refreshStatsAndHistory = useCallback(async () => {
    try {
      const [statsData, historyData] = await Promise.all([getStats(), listScans()]);
      setStats(statsData);
      setScans(historyData.scans || []);
    } catch {
      // keep previous telemetry during transient disconnect
    }
  }, []);

  useEffect(() => {
    refreshStatsAndHistory();
    const timer = setInterval(refreshStatsAndHistory, 5000);
    return () => clearInterval(timer);
  }, [refreshStatsAndHistory]);

  useEffect(() => {
    const socket = createVanguardSocket();
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      if (activeScanIdRef.current) {
        socket.emit('subscribe', { scanId: activeScanIdRef.current });
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on('progress', async (event) => {
      if (!event?.scanId || event.scanId !== activeScanIdRef.current) return;

      setActiveScan((prev) => {
        if (!prev || prev._id !== event.scanId) return prev;
        const stages = [...(prev.stages || [])];
        if (!stages.some((s) => s.name === event.stage)) {
          stages.push({ name: event.stage, at: event.at, detail: event.detail });
        }
        return { ...prev, status: event.stage, stages };
      });

      if (event.stage === 'completed' || event.stage === 'failed') {
        try {
          const full = await getScan(event.scanId);
          setActiveScan(full);
          refreshStatsAndHistory();
        } catch {
          // ignore transient fetch error
        }
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [refreshStatsAndHistory]);

  // Fallback polling every 1.5s when socket is disconnected and scan is in flight
  useEffect(() => {
    if (!activeScan?._id) return undefined;
    if (activeScan.status === 'completed' || activeScan.status === 'failed') return undefined;
    if (socketConnected) return undefined;

    const timer = setInterval(async () => {
      try {
        const updated = await getScan(activeScan._id);
        setActiveScan(updated);
        if (updated.status === 'completed' || updated.status === 'failed') {
          refreshStatsAndHistory();
        }
      } catch {
        // ignore transient poll error
      }
    }, 1500);

    return () => clearInterval(timer);
  }, [activeScan?._id, activeScan?.status, socketConnected, refreshStatsAndHistory]);

  const handleApiKeyChange = (nextKey) => {
    setApiKey(nextKey);
    setStoredApiKey(nextKey);
  };

  const handleSubmitScan = async (payload, rawCode) => {
    setError('');
    setSubmitting(true);
    setSubmittedCode(rawCode || '');

    try {
      const { scanId } = await createScan(payload);
      activeScanIdRef.current = scanId;
      if (socketRef.current?.connected) {
        socketRef.current.emit('subscribe', { scanId });
      }
      const initial = await getScan(scanId);
      setActiveScan(initial);
      refreshStatsAndHistory();
    } catch (err) {
      setError(err.message || 'Failed submitting scan');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectScan = async (scanId) => {
    setError('');
    setSubmittedCode('');
    activeScanIdRef.current = scanId;
    try {
      const scan = await getScan(scanId);
      setActiveScan(scan);
      if (socketRef.current?.connected && scan.status !== 'completed' && scan.status !== 'failed') {
        socketRef.current.emit('subscribe', { scanId });
      }
    } catch (err) {
      setError(err.message || 'Failed loading scan');
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-500/15 ring-1 ring-cyan-500/40">
              <Shield className="h-5 w-5 text-cyan-400" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">Vanguard-CI</h1>
              <p className="text-xs text-slate-400">
                Multi-Tenant AI &amp; Static CWE Security Gatekeeper
              </p>
            </div>
          </div>
          <span className="rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs text-slate-300">
            Zero CI Stalls • SHA-256 Diff Cache
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <TelemetryCards stats={stats} />

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-sm text-rose-200"
          >
            {error}
          </div>
        )}

        <ScanConsole
          onSubmit={handleSubmitScan}
          submitting={submitting}
          apiKey={apiKey}
          onApiKeyChange={handleApiKeyChange}
        />

        <LiveStepper scan={activeScan} socketConnected={socketConnected} />
        <FindingsView scan={activeScan} submittedCode={submittedCode} />
        <ScanHistory scans={scans} activeScanId={activeScan?._id} onSelect={handleSelectScan} />
      </main>
    </div>
  );
}
