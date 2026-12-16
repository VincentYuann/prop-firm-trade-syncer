import type { AppState } from '../types';
import { fmtUsd } from '../utils/format';
import { AlertBanner } from './ui/AlertBanner';
import { Button } from './ui/Button';
import { ResizableBottomPane } from './ui/ResizableBottomPane';

interface ConnectionsViewProps {
  state: AppState;
  onConnect: () => Promise<boolean> | void;
}

function getClusterLabel(wsUrl: string | null): string {
  if (!wsUrl) return 'Not connected';
  try {
    return new URL(wsUrl).hostname;
  } catch {
    return wsUrl;
  }
}

export function ConnectionsView({ state, onConnect }: ConnectionsViewProps) {
  const { connection, accounts, logs } = state;

  const expiryText = connection.expirationTime
    ? new Date(connection.expirationTime).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Not captured';

  const totalBalance = accounts.reduce((sum, a) => sum + a.cashBalance, 0);

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-auto p-6">
        <div className="max-w-5xl flex flex-col gap-5">
          <div>
            <h2 className="font-headline text-[18px] font-semibold">Connections</h2>
            <p className="text-[13px] text-dark-on-muted">
              One Tradovate login streams all sub-accounts on that cluster over a single WebSocket.
            </p>
          </div>

          {connection.lastError && (
            <AlertBanner
              actionLabel="Retry Login"
              actionDisabled={connection.authConnecting}
              onAction={() => void onConnect()}
            >
              <strong className="font-semibold">Connection failed:</strong> {connection.lastError}
            </AlertBanner>
          )}

          <article className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
            <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-dark-border">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-md bg-dark-surface-high border border-dark-border flex items-center justify-center shrink-0">
                  <span
                    className={`material-symbols-outlined text-[20px] ${
                      connection.wsConnected ? 'text-profit' : 'text-dark-on-muted'
                    }`}
                    aria-hidden="true"
                  >
                    cable
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-mono text-[15px] font-semibold text-dark-on-surface">
                      {connection.username ?? 'No active Tradovate login'}
                    </h3>
                    {connection.env && (
                      <span className="px-2 py-0.5 rounded bg-dark-surface-high border border-dark-border font-mono text-[11px] uppercase text-dark-on-muted">
                        {connection.env}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        connection.wsConnected
                          ? 'bg-profit-bg/50 text-on-profit-bg'
                          : 'bg-dark-surface-high text-dark-on-muted'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          connection.wsConnected ? 'bg-profit' : 'bg-dark-on-muted'
                        }`}
                        aria-hidden="true"
                      />
                      {connection.wsConnected ? 'Connected · 2.5s heartbeat' : 'Disconnected'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12px] text-dark-on-muted">
                    {accounts.length} account{accounts.length === 1 ? '' : 's'} · Total Balance{' '}
                    <span className="font-mono text-dark-on-surface tabular-nums">{fmtUsd(totalBalance)}</span>
                  </p>
                </div>
              </div>

              <Button
                variant="primary"
                size="md"
                disabled={connection.authConnecting}
                aria-busy={connection.authConnecting}
                onClick={() => void onConnect()}
                className="shrink-0"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  {connection.wsConnected ? 'refresh' : 'login'}
                </span>
                <span>
                  {connection.authConnecting
                    ? 'Waiting for browser sign-in...'
                    : connection.wsConnected
                      ? 'Refresh Session'
                      : 'Connect Tradovate'}
                </span>
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-dark-border border-b border-dark-border bg-dark-bg/50">
              <div className="px-5 py-2.5">
                <div className="text-[11px] font-semibold text-dark-on-muted">API Cluster</div>
                <div className="mt-0.5 font-mono text-[12px] text-dark-on-surface truncate">
                  {getClusterLabel(connection.wsUrl)}
                </div>
              </div>
              <div className="px-5 py-2.5">
                <div className="text-[11px] font-semibold text-dark-on-muted">User ID</div>
                <div className="mt-0.5 font-mono text-[12px] text-dark-on-surface tabular-nums">
                  {connection.userId ?? '—'}
                </div>
              </div>
              <div className="px-5 py-2.5">
                <div className="text-[11px] font-semibold text-dark-on-muted">Token Expires</div>
                <div className="mt-0.5 font-mono text-[12px] text-dark-on-surface tabular-nums">{expiryText}</div>
              </div>
            </div>

            <div className="bg-dark-bg">
              {accounts.length === 0 ? (
                <div className="px-5 py-6 text-center text-[13px] text-dark-on-muted">
                  Sign in via <strong>Connect Tradovate</strong> to load your accounts.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-dark-surface/60 border-b border-dark-border">
                      <tr>
                        <th scope="col" className="px-5 py-2 text-[12px] font-semibold text-dark-on-muted">Account</th>
                        <th scope="col" className="px-5 py-2 text-[12px] font-semibold text-dark-on-muted">Nickname</th>
                        <th scope="col" className="px-5 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Day P&amp;L</th>
                        <th scope="col" className="px-5 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-dark-border">
                      {accounts.map((acc) => (
                        <tr key={acc.id} className="hover:bg-dark-surface-high">
                          <td className="px-5 py-2 font-mono text-[12px] text-dark-on-surface">{acc.name}</td>
                          <td className="px-5 py-2 text-[12px] text-dark-on-muted">
                            {acc.nickname || '—'}
                          </td>
                          <td
                            className={`px-5 py-2 font-mono text-[12px] text-right tabular-nums ${
                              acc.realizedPnL >= 0 ? 'text-profit' : 'text-loss'
                            }`}
                          >
                            {fmtUsd(acc.realizedPnL, { showPlus: true })}
                          </td>
                          <td className="px-5 py-2 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                            {fmtUsd(acc.cashBalance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </article>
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
