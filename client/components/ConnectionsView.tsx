import type { AppState } from '../types';
import { fmtUsd } from '../utils/format';
import { AlertBanner } from './ui/AlertBanner';
import { Button } from './ui/Button';
import { ResizableBottomPane } from './ui/ResizableBottomPane';

interface ConnectionsViewProps {
  state: AppState;
  onAddConnection: () => Promise<boolean> | void;
  onRefreshAll: () => Promise<boolean> | void;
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
  onRefreshAll,
  onRefreshConnection,
  onRemoveConnection,
}: ConnectionsViewProps) {
  const { connection, connections, accounts, logs } = state;

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-auto p-6">
        <div className="w-full flex flex-col gap-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.4px] font-semibold">Connections</h1>
              <p className="text-[13px] text-dark-on-muted">
                Each Tradovate login streams its sub-accounts over a dedicated WebSocket.
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {connections.length > 0 && (
                <Button
                  variant="secondary"
                  size="md"
                  disabled={connection.authConnecting}
                  aria-busy={connection.authConnecting}
                  onClick={() => void onRefreshAll()}
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    refresh
                  </span>
                  <span>Refresh All</span>
                </Button>
              )}

              <Button
                variant="primary"
                size="md"
                disabled={connection.authConnecting}
                aria-busy={connection.authConnecting}
                onClick={() => void onAddConnection()}
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  add
                </span>
                <span>
                  {connection.authConnecting ? 'Waiting for sign-in...' : 'Add Connection'}
                </span>
              </Button>
            </div>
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
                No active Tradovate logins. Click <strong>Add Connection</strong> to sign in and load your accounts.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {connections.map((conn) => {
                const connAccounts = accounts.filter((a) => conn.accountIds.includes(a.id));

                return (
                  <article
                    key={conn.key}
                    className="rounded-md bg-dark-surface border border-dark-border overflow-hidden"
                  >
                    <div className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-dark-border">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 p-1.5 rounded bg-dark-surface-high border border-dark-border flex items-center justify-center shrink-0">
                          <span
                            className={`material-symbols-outlined text-[15px] ${
                              conn.wsConnected ? 'text-profit' : 'text-dark-on-muted'
                            }`}
                            aria-hidden="true"
                          >
                            cable
                          </span>
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h2 className="font-headline text-[15px] font-semibold text-dark-on-surface truncate">
                              {conn.username ?? 'Tradovate Session'}
                            </h2>
                            <span className="px-1.5 py-0.5 rounded bg-dark-surface-high border border-dark-border text-[11px] font-semibold uppercase text-dark-on-muted">
                              {conn.env}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold ${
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
                              {conn.wsConnected ? 'Live' : 'Off'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={conn.authConnecting}
                          aria-busy={conn.authConnecting}
                          onClick={() => void onRefreshConnection(conn.key)}
                          title="Refresh session token"
                          aria-label="Refresh session"
                        >
                          <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                            refresh
                          </span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={conn.authConnecting}
                          onClick={() => void onRemoveConnection(conn.key)}
                          className="text-loss hover:text-loss hover:bg-flatten-red/15"
                          title="Remove connection"
                          aria-label="Remove connection"
                        >
                          <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                            delete
                          </span>
                        </Button>
                      </div>
                    </div>

                    <div className="px-4 py-1.5 bg-dark-bg/50 border-b border-dark-border flex flex-wrap items-center justify-between gap-2 text-[12px] text-dark-on-muted">
                      <span>{getClusterLabel(conn.wsUrl)}</span>
                      <span className="tabular-nums">Expires {formatExpiry(conn.expirationTime)}</span>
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

                    <div className="bg-dark-bg divide-y divide-dark-border/60">
                      {connAccounts.length === 0 ? (
                        <div className="px-4 py-3 text-[12px] text-dark-on-muted">No accounts loaded.</div>
                      ) : (
                        connAccounts.map((acc) => (
                          <div
                            key={acc.id}
                            className="px-4 py-2 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-[12px] font-semibold text-dark-on-surface truncate">
                                {acc.nickname || acc.name}
                              </span>
                              {acc.nickname && (
                                <span className="font-mono text-[11px] text-dark-on-muted truncate">
                                  {acc.name}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-[12px] font-semibold text-dark-on-surface tabular-nums shrink-0">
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
          <h2 className="font-headline text-[15px] font-semibold text-dark-on-surface">
            Connection &amp; Sync Log ({logs.length})
          </h2>
        }
      >
        <div
          role="log"
          aria-live="polite"
          className="flex-1 overflow-y-auto px-6 py-2.5 text-[12px] flex flex-col gap-1"
        >
          {logs.length === 0 ? (
            <span className="text-dark-on-muted">No events recorded yet.</span>
          ) : (
            logs.map((entry, idx) => (
              <div key={`${entry.time}-${idx}`} className="flex gap-3">
                <span className="font-mono text-dark-on-muted shrink-0 tabular-nums">{entry.time}</span>
                <span className="text-dark-on-surface">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </ResizableBottomPane>
    </div>
  );
}
