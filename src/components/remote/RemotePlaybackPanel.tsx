import { useEffect } from 'react';
import { useT } from '../../i18n';
import { useRemoteBridgeStore } from '../../stores/remote-bridge-store';

/**
 * RemotePlaybackPanel — sidebar panel for mobile remote control.
 * Shows pairing code, connection status, and connected clients.
 * Backend: remoteBridge.js (already ported).
 */
export function RemotePlaybackPanel() {
  const t = useT();
  const visible = useRemoteBridgeStore(s => s.visible);
  const status = useRemoteBridgeStore(s => s.status);
  const loading = useRemoteBridgeStore(s => s.loading);
  const toggle = useRemoteBridgeStore(s => s.toggle);
  const fetchStatus = useRemoteBridgeStore(s => s.fetchStatus);
  const start = useRemoteBridgeStore(s => s.start);
  const stop = useRemoteBridgeStore(s => s.stop);

  useEffect(() => { if (visible) void fetchStatus(); }, [visible, fetchStatus]);

  if (!visible) return null;

  const pairCode = status?.pairCode?.code || '------';
  const isRunning = status?.running || false;

  return (
    <div className="absolute right-0 top-0 bottom-0 z-20 w-72 bg-cb-bg-1 text-cb-fg-1 border-l border-cb-line-1 flex flex-col shadow-cb-pop overflow-hidden" style={{ WebkitAppRegion: "no-drag" }}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-cb-line-0">
        <div className="flex items-center gap-2">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-indigo-400">
            <rect x="5" y="2" width="14" height="20" rx="2" ry="2" /><line x1="12" y1="18" x2="12.01" y2="18" />
          </svg>
          <span className="text-[12px] font-semibold text-cb-fg-0">Remote Control</span>
          {isRunning && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[8px] font-bold text-emerald-300 border border-emerald-500/20">
              live
            </span>
          )}
        </div>
        <button onClick={toggle} className="text-cb-fg-2 hover:text-cb-fg-0 transition-colors p-1" aria-label="Close remote control">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {!status && <div role="status">{t('remote.statusUnavailable')}</div>}
        {/* Pairing Code */}
        <div className="p-4 rounded-cb-2 border border-cb-line-1 bg-cb-bg-2 text-center">
          <div className="text-[9px] text-cb-fg-2 uppercase tracking-wider mb-2">Pairing Code</div>
          <div className="text-[28px] font-mono font-bold text-cb-accent tracking-[0.3em]">
            {pairCode}
          </div>
          <div className="text-[9px] text-cb-fg-2 mt-2">
            Enter this code on your mobile device to connect
          </div>
        </div>

        {/* Connection Status */}
        <div className="grid grid-cols-2 gap-2">
          <div className="p-2.5 rounded-cb-2 border border-cb-line-1 bg-cb-bg-2 text-center">
            <div className="text-[18px] font-bold text-cb-fg-0">{status?.connectedClients ?? 0}</div>
            <div className="text-[8px] text-cb-fg-2 uppercase tracking-wider">Connected</div>
          </div>
          <div className="p-2.5 rounded-cb-2 border border-cb-line-1 bg-cb-bg-2 text-center">
            <div className="text-[18px] font-bold text-cb-fg-0">{status?.authenticatedClients ?? 0}</div>
            <div className="text-[8px] text-cb-fg-2 uppercase tracking-wider">Authenticated</div>
          </div>
        </div>

        {/* Server Info */}
        {isRunning && status && (
          <div className="p-2.5 rounded-cb-2 border border-cb-line-1 bg-cb-bg-2">
            <div className="text-[9px] text-cb-fg-2 space-y-1">
              <div className="flex justify-between">
                <span>Port</span>
                <span className="text-cb-fg-0 font-mono">{status.port}</span>
              </div>
              <div className="flex justify-between">
                <span>Bind</span>
                <span className="text-cb-fg-0 font-mono">{status.bindAddr}</span>
              </div>
              <div className="flex justify-between">
                <span>Tokens</span>
                <span className="text-cb-fg-0 font-mono">{status.tokenCount}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-3 py-2 border-t border-cb-line-0 space-y-2">
        <button
          onClick={() => isRunning ? stop() : start()}
          disabled={loading || !status}
          className={`w-full py-1.5 rounded-lg text-[10px] font-medium transition-colors disabled:opacity-40 ${
            isRunning
              ? 'bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/20'
              : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/20'
          }`}
        >
          {loading ? 'Loading...' : isRunning ? 'Stop Server' : 'Start Server'}
        </button>
        <button
          onClick={() => fetchStatus()}
          className="w-full py-1.5 rounded-cb-1 text-[9px] font-medium bg-cb-bg-3 hover:bg-cb-accent-wash text-cb-fg-1 hover:text-cb-fg-0 transition-colors"
        >
          Refresh Status
        </button>
      </div>
    </div>
  );
}
