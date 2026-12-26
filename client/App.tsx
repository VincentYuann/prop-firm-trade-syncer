import { useEffect, useRef, useState } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { CalendarView } from './components/CalendarView';
import { CockpitView } from './components/CockpitView';
import { ConnectionsView } from './components/ConnectionsView';
import { RiskView } from './components/RiskView';
import { Sidebar } from './components/Sidebar';
import type { AppState, NavTab } from './types';

const INITIAL_STATE: AppState = {
  connection: {
    hasToken: false,
    wsConnected: false,
    authConnecting: false,
    env: null,
    wsUrl: null,
    restBaseUrl: null,
    username: null,
    userId: null,
    expirationTime: null,
    lastError: null,
  },
  connections: [],
  accounts: [],
  positions: [],
  orders: [],
  groups: [{ id: 'default', name: 'default', leaderAccountId: null, followers: {} }],
  activeGroupId: 'default',
  failsafe: true,
  risk: {
    dllEnabled: false,
    dllLimit: 0,
    dptEnabled: false,
    dptTarget: 0,
    intradayLocked: false,
    sessionLocked: false,
    lockReason: '',
  },
  logs: [],
  alerts: [],
};

const TAB_LABELS: Record<NavTab, string> = {
  cockpit: 'Cockpit',
  analytics: 'Analytics',
  connections: 'Connections',
  risk: 'Risk Management',
  calendar: 'Economic Calendar',
};

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('cockpit');
  const [state, setState] = useState<AppState>(INITIAL_STATE);
  const [apiError, setApiError] = useState<string | null>(null);
  const [localWsConnected, setLocalWsConnected] = useState<boolean>(false);
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('tradesync-theme') ?? window.localStorage.getItem('tradosynco-theme')) === 'light'
      ? 'light'
      : 'dark',
  );
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem('tradesync-alerts') !== 'off';
  });
  const alertsEnabledRef = useRef(alertsEnabled);

  useEffect(() => {
    alertsEnabledRef.current = alertsEnabled;
    try {
      window.localStorage.setItem('tradesync-alerts', alertsEnabled ? 'on' : 'off');
    } catch {
    }
  }, [alertsEnabled]);

  const toggleDesktopAlerts = async () => {
    if (typeof Notification === 'undefined') return;
    if (notifPermission === 'granted') {
      setAlertsEnabled((prev) => !prev);
      return;
    }
    if (notifPermission === 'denied') return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result === 'granted') {
        setAlertsEnabled(true);
      }
    } catch {
      setNotifPermission(Notification.permission);
    }
  };

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('tradesync-theme', theme);
    } catch {
    }
  }, [theme]);

  const retryConnectionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;

    const loadInitialState = () => {
      fetch('/api/state')
        .then(async (r) => {
          if (!r.ok) {
            throw new Error(`Failed to load state (${r.status})`);
          }
          return (await r.json()) as AppState;
        })
        .then((data: AppState) => {
          if (!cancelled) {
            setState(data);
            setApiError(null);
          }
        })
        .catch(() => {
          // Local WS status strip already surfaces backend reachability.
        });
    };

    loadInitialState();

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectWs = () => {
      if (cancelled) return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.onopen = () => {
        if (!cancelled) {
          setLocalWsConnected(true);
          setRetryingConnection(false);
          setApiError(null);
        }
      };
      ws.onmessage = (evt) => {
        if (typeof evt.data !== 'string') return;
        try {
          const parsed: unknown = JSON.parse(evt.data);
          if (typeof parsed === 'object' && parsed !== null && 'type' in parsed && 'data' in parsed) {
            if (parsed.type === 'state' && typeof parsed.data === 'object' && parsed.data !== null) {
              setState(parsed.data as AppState);
            } else if (parsed.type === 'alert' && typeof parsed.data === 'object' && parsed.data !== null) {
              const alert = parsed.data as { id?: string; title?: string; message?: string };
              if (
                alertsEnabledRef.current &&
                typeof Notification !== 'undefined' &&
                Notification.permission === 'granted' &&
                alert.title &&
                alert.message
              ) {
                try {
                  new Notification(alert.title, {
                    body: alert.message,
                    tag: alert.id,
                  });
                } catch {
                }
              }
            }
          }
        } catch {
        }
      };
      ws.onclose = () => {
        if (!cancelled) {
          setLocalWsConnected(false);
          setRetryingConnection(false);
          reconnectTimer = setTimeout(connectWs, 3000);
        }
      };
    };

    retryConnectionRef.current = () => {
      setRetryingConnection(true);
      loadInitialState();
      connectWs();
    };

    connectWs();

    return () => {
      cancelled = true;
      retryConnectionRef.current = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  async function postJsonState(url: string, body: unknown = {}): Promise<AppState | null> {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setApiError(null);
        const data = (await res.json()) as AppState & { started?: boolean };
        if (!data.started && data.connection) {
          setState(data);
          return data;
        }
        return state;
      }

      let message = `Request failed (${res.status})`;
      let hasJsonError = false;
      try {
        const errBody = (await res.json()) as { error?: string; message?: string };
        if (errBody.error) {
          message = errBody.error;
          hasJsonError = true;
        } else if (errBody.message) {
          message = errBody.message;
          hasJsonError = true;
        }
      } catch {
      }
      if (!localWsConnected && !hasJsonError) {
        return null;
      }
      setApiError(message);
      return null;
    } catch (err) {
      if (localWsConnected) {
        setApiError(err instanceof Error ? err.message : 'Network error communicating with local server.');
      }
      return null;
    }
  }

  async function postJson(url: string, body: unknown = {}): Promise<boolean> {
    return (await postJsonState(url, body)) !== null;
  }

  return (
    <div className="h-screen overflow-hidden flex bg-dark-bg text-dark-on-surface font-body">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setMobileNavOpen(false);
        }}
        sessionLocked={state.risk.sessionLocked}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <header className="h-12 shrink-0 px-4 md:px-6 bg-dark-bg border-b border-dark-border flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              className="md:hidden w-8 h-8 rounded bg-dark-surface border border-dark-border flex items-center justify-center text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">menu</span>
            </button>
            <span className="text-[13px] text-dark-on-muted hidden md:inline">/</span>
            {activeTab === 'cockpit' ? (
              <h1 className="font-headline text-[15px] font-semibold text-dark-on-surface truncate">
                {TAB_LABELS[activeTab]}
              </h1>
            ) : (
              <span className="font-headline text-[15px] font-semibold text-dark-on-surface truncate">
                {TAB_LABELS[activeTab]}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void toggleDesktopAlerts()}
              disabled={notifPermission === 'unsupported' || notifPermission === 'denied'}
              aria-pressed={notifPermission === 'granted' && alertsEnabled}
              title={
                notifPermission === 'granted'
                  ? alertsEnabled
                    ? 'Desktop pop-up alerts are ON (click to mute)'
                    : 'Desktop pop-up alerts are muted (click to turn back on)'
                  : notifPermission === 'denied'
                    ? 'Desktop notifications are blocked in your browser settings'
                    : 'Enable Windows/macOS pop-up alerts while trading on TradingView'
              }
              className={`inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded border text-[12px] font-medium cursor-pointer transition-colors disabled:opacity-50 ${
                notifPermission === 'granted' && alertsEnabled
                  ? 'bg-profit-bg/30 border-profit/40 text-profit hover:bg-profit-bg/45'
                  : 'bg-dark-surface border-dark-border hover:bg-dark-surface-high text-dark-on-muted hover:text-dark-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                {notifPermission === 'granted' && alertsEnabled ? 'notifications_active' : 'notifications_off'}
              </span>
              <span className="hidden sm:inline">
                {notifPermission === 'granted'
                  ? alertsEnabled
                    ? 'Alerts On'
                    : 'Alerts Off'
                  : notifPermission === 'denied'
                    ? 'Alerts Blocked'
                    : 'Alerts'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-medium text-dark-on-muted hover:text-dark-on-surface cursor-pointer transition-colors"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                {theme === 'dark' ? 'light_mode' : 'dark_mode'}
              </span>
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </header>

        {!localWsConnected && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 px-4 md:px-6 py-2 bg-dark-surface border-b border-loss/40 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0 text-[12px]">
              <span className="w-2 h-2 rounded-full bg-loss shrink-0" aria-hidden="true" />
              <span className="font-semibold text-loss shrink-0">Local server offline</span>
              <span className="text-dark-on-muted truncate">
                TradeSync backend (127.0.0.1:3847) is not responding — Tradovate logins and sync resume automatically once it is running.
              </span>
            </div>
            <button
              type="button"
              disabled={retryingConnection}
              onClick={() => retryConnectionRef.current?.()}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded bg-dark-surface-high border border-dark-border hover:border-loss/50 text-[12px] font-medium text-dark-on-surface disabled:opacity-50 cursor-pointer transition-colors shrink-0"
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">refresh</span>
              {retryingConnection ? 'Retrying...' : 'Retry now'}
            </button>
          </div>
        )}

        {localWsConnected && apiError && (
          <div
            role="alert"
            className="shrink-0 px-4 md:px-6 py-2 bg-dark-surface border-b border-loss/40 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0 text-[12px]">
              <span className="material-symbols-outlined text-[16px] text-loss shrink-0" aria-hidden="true">
                error
              </span>
              <span className="text-dark-on-surface truncate">{apiError}</span>
            </div>
            <button
              type="button"
              onClick={() => setApiError(null)}
              className="inline-flex items-center h-7 px-2.5 rounded bg-dark-surface-high border border-dark-border hover:border-loss/50 text-[12px] font-medium text-dark-on-surface cursor-pointer transition-colors shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'cockpit' && (
          <CockpitView
            state={state}
            onSelectGroup={(groupId) => postJson('/api/groups/select', { groupId })}
            onCreateGroup={(name) => postJson('/api/groups', { name })}
            onDeleteGroup={(groupId) => postJson('/api/groups/delete', { groupId })}
            onChangeLeader={(leaderAccountId) => postJson('/api/sync/config', { leaderAccountId })}
            onToggleFollower={(accountId, enabled) =>
              postJson('/api/sync/config', { followerUpdate: { accountId, enabled } })
            }
            onChangeRatio={(accountId, ratio) =>
              postJson('/api/sync/config', { followerUpdate: { accountId, ratio } })
            }
            onUnfollowAll={() => postJson('/api/sync/config', { unfollowAll: true })}
            onCancelAllOrders={() => postJson('/api/orders/cancel-all')}
            onFlattenAccount={(accountId) => postJson('/api/orders/flatten', { accountId })}
            onFlattenAll={() => postJson('/api/orders/flatten-all')}
            onSaveNickname={(accountId, nickname) =>
              postJson('/api/accounts/nickname', { accountId, nickname })
            }
            onDismissAlert={(id) => postJson('/api/alerts/dismiss', id ? { id } : {})}
            onCheckAccountLimits={async (accountId) => {
              try {
                const res = await fetch(`/api/accounts/limits?accountId=${accountId}`);
                if (!res.ok) return null;
                return (await res.json()) as {
                  accountId: number;
                  limits: Array<{
                    active: boolean;
                    totalBy?: string;
                    longLimit?: number | null;
                    shortLimit?: number | null;
                    exposedLimit?: number | null;
                    maxOpeningOrderQty?: number | null;
                    maxClosingOrderQty?: number | null;
                  }>;
                };
              } catch {
                return null;
              }
            }}
            onNavigateConnections={() => setActiveTab('connections')}
          />
        )}

        {activeTab === 'analytics' && (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <AnalyticsView accounts={state.accounts} hasConnections={state.connections.length > 0} />
          </div>
        )}

        {activeTab === 'risk' && (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <RiskView
              state={state}
              onUpdateAutoLiq={(payload) => postJsonState('/api/risk/autoliq', payload)}
              onLockAccounts={(locks) => postJson('/api/risk/lock-accounts', { locks })}
            />
          </div>
        )}

        {activeTab === 'connections' && (
          <ConnectionsView
            state={state}
            onAddConnection={() => postJson('/api/auth/connect', { mode: 'add' })}
            onRefreshAll={() => postJson('/api/auth/refresh-all')}
            onRefreshConnection={(connectionKey, forceBrowser) =>
              postJson('/api/auth/connect', { mode: 'refresh', connectionKey, forceBrowser })
            }
            onRemoveConnection={(connectionKey) =>
              postJson('/api/auth/remove', { connectionKey })
            }
            onLoadCredentials={async (connectionKey) => {
              try {
                const res = await fetch(`/api/auth/credentials?connectionKey=${encodeURIComponent(connectionKey)}`);
                if (!res.ok) return null;
                return (await res.json()) as { username: string; password: string };
              } catch {
                return null;
              }
            }}
            onSaveCredentials={(connectionKey, username, password) =>
              postJson('/api/auth/credentials', { connectionKey, username, password })
            }
            onClearCredentials={(connectionKey) =>
              postJson('/api/auth/credentials', { connectionKey, clear: true })
            }
          />
        )}

        {activeTab === 'calendar' && (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <CalendarView />
          </div>
        )}
      </div>
    </div>
  );
}
