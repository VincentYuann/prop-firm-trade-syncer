import { useRef, useState } from 'react';
import type { AppState } from '../types';
import { fmtUsd } from '../utils/format';
import { AlertBanner } from './ui/AlertBanner';
import { Button } from './ui/Button';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { ResizableBottomPane } from './ui/ResizableBottomPane';

interface ConnectionsViewProps {
  state: AppState;
  onAddConnection: () => Promise<boolean> | void;
  onRefreshAll: () => Promise<boolean> | void;
  onRefreshConnection: (connectionKey: string, forceBrowser?: boolean) => Promise<boolean> | void;
  onRemoveConnection: (connectionKey: string) => Promise<boolean> | void;
  onLoadCredentials: (connectionKey: string) => Promise<{ username: string; password: string } | null>;
  onSaveCredentials: (connectionKey: string, username: string, password: string) => Promise<boolean> | void;
  onClearCredentials: (connectionKey: string) => Promise<boolean> | void;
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
  onLoadCredentials,
  onSaveCredentials,
  onClearCredentials,
}: ConnectionsViewProps) {
  const { connection, connections, accounts, logs } = state;
  const [editingCredKey, setEditingCredKey] = useState<string | null>(null);
  const [credUser, setCredUser] = useState('');
  const [credPass, setCredPass] = useState('');
  const [showCredPass, setShowCredPass] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<
    { type: 'remove'; key: string; label: string } | { type: 'clear-creds'; key: string; label: string } | null
  >(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);

  const openCredentialsEditor = (conn: AppState['connections'][number]) => {
    setEditingCredKey(conn.key);
    setCredUser(conn.username ?? '');
    setCredPass('');
    setShowCredPass(false);
    if (conn.hasSavedCredentials) {
      void onLoadCredentials(conn.key).then((saved) => {
        if (!saved) return;
        setCredUser((prev) => saved.username || prev);
        setCredPass(saved.password ?? '');
      });
    }
  };

  const closeCredentialsEditor = () => {
    setEditingCredKey(null);
    setShowCredPass(false);
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <div className="flex-1 min-h-0 overflow-auto p-6">
        <div className="w-full flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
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
                    <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-dark-border">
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
                          onClick={() => {
                            if (editingCredKey === conn.key) {
                              closeCredentialsEditor();
                            } else {
                              openCredentialsEditor(conn);
                            }
                          }}
                          className={conn.hasSavedCredentials ? 'border-profit/50 text-profit' : ''}
                          title={
                            conn.hasSavedCredentials
                              ? 'Auto-login credentials saved (click to view, update, or clear)'
                              : 'Save credentials for auto-login on token expiry'
                          }
                          aria-label="Configure auto-login credentials"
                        >
                          <span className="material-symbols-outlined text-[13px]" aria-hidden="true">
                            key
                          </span>
                          <span>{conn.hasSavedCredentials ? 'Auto' : 'Key'}</span>
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={conn.authConnecting}
                          aria-busy={conn.authConnecting}
                          onClick={() => void onRefreshConnection(conn.key)}
                          title="Re-validate token (opens browser login only if expired)"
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
                          onClick={() => {
                            setPendingConfirm({
                              type: 'remove',
                              key: conn.key,
                              label: conn.username || getClusterLabel(conn.wsUrl),
                            });
                            confirmDialogRef.current?.showModal();
                          }}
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

                    {editingCredKey === conn.key && (
                      <form
                        className="p-3 border-b border-dark-border bg-dark-bg flex flex-col gap-2"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!credUser.trim() || !credPass) return;
                          const ok = await onSaveCredentials(conn.key, credUser.trim(), credPass);
                          if (ok !== false) {
                            closeCredentialsEditor();
                            setCredPass('');
                          }
                        }}
                      >
                        <div className="text-[12px] text-dark-on-muted">
                          Saved locally in <code className="font-mono text-dark-on-surface">.credentials.json</code> for automatic re-login when your token expires.
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            required
                            value={credUser}
                            onChange={(e) => setCredUser(e.target.value)}
                            placeholder="Tradovate username"
                            aria-label="Tradovate username"
                            className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border text-[12px] text-dark-on-surface"
                          />
                          <div className="relative flex items-center">
                            <input
                              type={showCredPass ? 'text' : 'password'}
                              required
                              value={credPass}
                              onChange={(e) => setCredPass(e.target.value)}
                              placeholder="Tradovate password"
                              aria-label="Tradovate password"
                              className="w-full pl-2.5 pr-8 py-1 rounded bg-dark-surface border border-dark-border text-[12px] text-dark-on-surface"
                            />
                            <button
                              type="button"
                              onClick={() => setShowCredPass((prev) => !prev)}
                              aria-label={showCredPass ? 'Hide password' : 'Show password'}
                              title={showCredPass ? 'Hide password' : 'Show password'}
                              className="absolute right-1.5 inline-flex items-center justify-center p-0.5 text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
                            >
                              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                {showCredPass ? 'visibility_off' : 'visibility'}
                              </span>
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {conn.hasSavedCredentials && (
                              <>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="xs"
                                  disabled={conn.authConnecting}
                                  onClick={() => {
                                    closeCredentialsEditor();
                                    void onRefreshConnection(conn.key, true);
                                  }}
                                >
                                  Test Auto-Login
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  className="text-loss hover:text-loss"
                                  onClick={() => {
                                    setPendingConfirm({
                                      type: 'clear-creds',
                                      key: conn.key,
                                      label: conn.username || conn.key,
                                    });
                                    confirmDialogRef.current?.showModal();
                                  }}
                                >
                                  Clear saved
                                </Button>
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={closeCredentialsEditor}
                            >
                              Cancel
                            </Button>
                            <Button type="submit" variant="primary" size="xs">
                              Save Auto-Login
                            </Button>
                          </div>
                        </div>
                      </form>
                    )}

                    {conn.lastError && (() => {
                      const isCredError =
                        /auto-login failed|saved credentials|saved username or password/i.test(conn.lastError);
                      return (
                        <div className="p-3 border-b border-dark-border bg-dark-bg">
                          <AlertBanner
                            actionLabel={isCredError ? 'Update Credentials' : 'Refresh'}
                            actionDisabled={conn.authConnecting}
                            onAction={() => {
                              if (isCredError) {
                                openCredentialsEditor(conn);
                              } else {
                                void onRefreshConnection(conn.key);
                              }
                            }}
                          >
                            {conn.lastError}
                          </AlertBanner>
                        </div>
                      );
                    })()}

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

      <ConfirmDialog
        dialogRef={confirmDialogRef}
        titleId="conn-confirm-title"
        title={pendingConfirm?.type === 'remove' ? 'Remove Tradovate Connection' : 'Clear Saved Credentials'}
        description={
          pendingConfirm?.type === 'remove'
            ? `This will disconnect ${pendingConfirm.label}, remove its saved credentials, and delete its browser session.`
            : `This will delete the saved auto-login credentials for ${pendingConfirm?.label ?? ''}.`
        }
        confirmLabel={pendingConfirm?.type === 'remove' ? 'Remove' : 'Clear Credentials'}
        confirmTone="danger"
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => {
          if (!pendingConfirm) return;
          if (pendingConfirm.type === 'remove') {
            void onRemoveConnection(pendingConfirm.key);
          } else {
            void Promise.resolve(onClearCredentials(pendingConfirm.key)).then(() => closeCredentialsEditor());
          }
        }}
      />
    </div>
  );
}
