import type { AppState } from '../types';
import { fmtUsd } from '../utils/format';
import { AlertBanner } from './ui/AlertBanner';
import { Button } from './ui/Button';
import { ResizableBottomPane } from './ui/ResizableBottomPane';

interface ConnectionsViewProps {
  state: AppState;
  onAddConnection: () => Promise<boolean> | void;
  onRefreshConnection: (connectionKey: string) => Promise<boolean> | void;
  onRemoveConnection: (connectionKey: string) => Promise<boolean> | void;
}

function getClusterLabel(wsUrl: string | null): string {
  if (!wsUrl) return 'Not connected';
  try {
    return new URL(wsUrl).hostname;
  } catch {
    return wsUrl;
  }
}

function formatExpiry(expirationTime: string | null): string {
  if (!expirationTime) return '—';
  const date = new Date(expirationTime);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ConnectionsView({
  state,
  onAddConnection,
  onRefreshConnection,
  onRemoveConnection,
}: ConnectionsViewProps) {
  const { connection, connections, accounts, logs } = state;

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-auto p-6">
        <div className="max-w-5xl flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-headline text-[18px] font-semibold">Connections</h2>
              <p className="text-[13px] text-dark-on-muted">
                Each Tradovate login streams its sub-accounts over a dedicated WebSocket.
              </p>
            </div>

            <Button
              variant="primary"
              size="md"
              disabled={connection.authConnecting}
              aria-busy={connection.authConnecting}
              onClick={() => void onAddConnection()}
              className="shrink-0"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                add
              </span>
              <span>
                {connection.authConnecting ? 'Waiting for sign-in...' : '+ Add Connection'}
              </span>
            </Button>
          </div>

          {connection.lastError && connections.length === 0 && (
            <AlertBanner
              actionLabel="Retry Login"
              actionDisabled={connection.authConnecting}
              onAction={() => void onAddConnection()}
            >
              <strong className="font-semibold">Connection failed:</strong> {connection.lastError}
            </AlertBanner>
          )}

          {connections.length === 0 ? (
            <div className="rounded-md bg-dark-surface border border-dark-border px-5 py-8 text-center">
              <p className="text-[13px] text-dark-on-muted">
                No active Tradovate logins. Click <strong>+ Add Connection</strong> to sign in and load your accounts.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {connections.map((conn) => {
                const connAccounts = accounts.filter((a) => conn.accountIds.includes(a.id));
                const statusLabel = conn.authConnecting
                  ? 'Connecting...'
                  : conn.wsConnected
                    ? 'Connected'
                    : 'Disconnected';

                return (
                  <article
                    key={conn.key}
                    className="rounded-md bg-dark-surface border border-dark-border overflow-hidden"
                  >
                    <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-dark-border">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded bg-dark-surface-high border border-dark-border flex items-center justify-center shrink-0">
                          <span
                            className={`material-symbols-outlined text-[18px] ${
                              conn.wsConnected ? 'text-profit' : 'text-dark-on-muted'
                            }`}
                            aria-hidden="true"
                          >
                            cable
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-mono text-[14px] font-semibold text-dark-on-surface truncate">
                              {conn.username ?? 'Tradovate Session'}
                            </h3>
                            <span className="px-1.5 py-0.5 rounded bg-dark-surface-high border border-dark-border font-mono text-[10px] uppercase text-dark-on-muted">
                              {conn.env}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                conn.wsConnected
                                  ? 'bg-profit-bg/50 text-on-profit-bg'
                                  : 'bg-dark-surface-high text-dark-on-muted'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  conn.wsConnected ? 'bg-profit' : 'bg-dark-on-muted'
                                }`}
                                aria-hidden="true"
                              />
                              {statusLabel}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-dark-on-muted font-mono">
                            <span>Cluster: {getClusterLabel(conn.wsUrl)}</span>
                            <span className="tabular-nums">Expires: {formatExpiry(conn.expirationTime)}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={conn.authConnecting}
                          aria-busy={conn.authConnecting}
                          onClick={() => void onRefreshConnection(conn.key)}
                        >
                          <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                            refresh
                          </span>
                          <span>Refresh</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={conn.authConnecting}
                          onClick={() => void onRemoveConnection(conn.key)}
                          className="text-loss hover:text-loss hover:bg-flatten-red/15"
                        >
                          <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                            delete
                          </span>
                          <span>Remove</span>
                        </Button>
                      </div>
                    </div>

                    {conn.lastError && (
                      <div className="p-3 border-b border-dark-border bg-dark-bg">
                        <AlertBanner
                          actionLabel="Refresh"
                          actionDisabled={conn.authConnecting}
                          onAction={() => void onRefreshConnection(conn.key)}
                        >
                          {conn.lastError}
                        </AlertBanner>
                      </div>
                    )}

                    <div className="px-4 py-2.5 bg-dark-bg flex flex-wrap items-center gap-2">
                      {connAccounts.length === 0 ? (
                        <span className="text-[12px] text-dark-on-muted">No accounts loaded.</span>
                      ) : (
                        connAccounts.map((acc) => (
                          <div
                            key={acc.id}
                            className="inline-flex items-center gap-2 px-2.5 py-1 rounded bg-dark-surface border border-dark-border text-[12px]"
                          >
                            <span className="font-mono text-dark-on-surface">
                              {acc.nickname ? `${acc.nickname} (${acc.name})` : acc.name}
                            </span>
                            <span className="font-mono text-dark-on-muted tabular-nums">
                              {fmtUsd(acc.cashBalance)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ResizableBottomPane
        ariaLabel="Connection and Sync Log"
        splitterLabel="Resize connection sync log"
        defaultHeight={220}
        minHeight={110}
        maxHeight={520}
        headerLeft={
          <h3 className="font-headline text-[13px] font-semibold text-dark-on-surface">
            Connection &amp; Sync Log ({logs.length})
          </h3>
        }
      >
        <div
          role="log"
          aria-live="polite"
          className="flex-1 overflow-y-auto px-6 py-2.5 font-mono text-[12px] flex flex-col gap-1"
        >
          {logs.length === 0 ? (
            <span className="text-dark-on-muted">No events recorded yet.</span>
          ) : (
            logs.map((entry, idx) => (
              <div key={`${entry.time}-${idx}`} className="flex gap-3">
                <span className="text-dark-on-muted shrink-0 tabular-nums">{entry.time}</span>
                <span className="text-dark-on-surface">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </ResizableBottomPane>
    </div>
  );
}
