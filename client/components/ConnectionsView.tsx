import type { AppState } from '../types';

interface ConnectionsViewProps {
  state: AppState;
  onConnect: () => void;
}

export function ConnectionsView({ state, onConnect }: ConnectionsViewProps) {
  const { connection, logs } = state;

  return (
    <div className="p-6 max-w-4xl flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-[18px] font-semibold">Tradovate Connection &amp; Session</h2>
          <p className="text-[13px] text-dark-on-muted">
            Captures your browser Bearer token via Playwright and maintains the persistent WebSocket stream.
          </p>
        </div>
        <button
          type="button"
          disabled={connection.authConnecting}
          onClick={onConnect}
          className="inline-flex items-center gap-2 px-4 py-2 rounded bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue text-[13px] font-semibold disabled:opacity-50 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">cable</span>
          <span>
            {connection.authConnecting
              ? 'Opening Browser Login...'
              : connection.wsConnected
                ? 'Reconnect / Refresh Token'
                : 'Connect Tradovate'}
          </span>
        </button>
      </div>

      {connection.lastError && (
        <div className="p-3 rounded bg-flatten-red/15 border border-loss/40 text-[13px] text-loss">
          {connection.lastError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-2">
          <span className="text-[12px] text-dark-on-muted">WebSocket Status</span>
          <span className={`font-mono text-[14px] font-semibold ${connection.wsConnected ? 'text-profit' : 'text-loss'}`}>
            {connection.wsConnected ? 'Connected (2.5s heartbeat)' : 'Disconnected'}
          </span>
          <span className="font-mono text-[12px] text-dark-on-muted break-all">
            {connection.wsUrl ?? 'No WS URL captured yet'}
          </span>
        </div>

        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-2">
          <span className="text-[12px] text-dark-on-muted">Session User &amp; Token</span>
          <span className="font-mono text-[14px] font-semibold text-dark-on-surface">
            {connection.username ? `${connection.username} (id=${connection.userId})` : 'Not signed in'}
          </span>
          <span className="font-mono text-[12px] text-dark-on-muted">
            Expires: {connection.expirationTime ? new Date(connection.expirationTime).toLocaleString() : '—'}
          </span>
        </div>
      </div>

      <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-2">
        <h3 className="font-headline text-[14px] font-semibold">Live Event &amp; Sync Log</h3>
        <div className="max-h-64 overflow-y-auto p-3 rounded bg-dark-bg border border-dark-border font-mono text-[12px] flex flex-col gap-1">
          {logs.length === 0 ? (
            <span className="text-dark-on-muted">No events recorded yet.</span>
          ) : (
            logs.map((entry, idx) => (
              <div key={`${entry.time}-${idx}`} className="flex gap-3">
                <span className="text-dark-on-muted shrink-0">{entry.time}</span>
                <span className="text-dark-on-surface">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
