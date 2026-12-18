import { useEffect, useState } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { CalendarView } from './components/CalendarView';
import { CockpitView } from './components/CockpitView';
import { ConnectionsView } from './components/ConnectionsView';
import { RiskView } from './components/RiskView';
import { Sidebar } from './components/Sidebar';
import { AlertBanner } from './components/ui/AlertBanner';
import type { AppState, NavTab, RiskConfig } from './types';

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
  dryRun: true,
  failsafe: true,
  risk: {
    dllEnabled: true,
    dllLimit: 1000,
    dptEnabled: true,
    dptTarget: 1500,
    intradayLocked: false,
    sessionLocked: false,
    lockReason: '',
  },
  logs: [],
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
  const [localWsConnected, setLocalWsConnected] = useState<boolean>(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    typeof window !== 'undefined' && window.localStorage.getItem('tradosynco-theme') === 'light'
      ? 'light'
      : 'dark',
  );

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('tradosynco-theme', theme);
    } catch {
    }
  }, [theme]);

  useEffect(() => {
    let cancelled = false;

    fetch('/api/state')
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`Failed to load state (${r.status})`);
        }
        return (await r.json()) as AppState;
      })
      .then((data: AppState) => {
        if (!cancelled) setState(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setApiError(err instanceof Error ? err.message : 'Unable to reach local SyncDesk server.');
        }
      });

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connectWs = () => {
      if (cancelled) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.onopen = () => {
        if (!cancelled) {
          setLocalWsConnected(true);
        }
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as { type: string; data: AppState };
          if (msg.type === 'state' && msg.data) {
            setState(msg.data);
          }
        } catch {
        }
      };
      ws.onclose = () => {
        if (!cancelled) {
          setLocalWsConnected(false);
          reconnectTimer = setTimeout(connectWs, 3000);
        }
      };
    };

    connectWs();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  async function postJson(url: string, body: unknown = {}): Promise<boolean> {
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
        }
        return true;
      }

      let message = `Request failed (${res.status})`;
      try {
        const errBody = (await res.json()) as { error?: string; message?: string };
        if (errBody.error) message = errBody.error;
        else if (errBody.message) message = errBody.message;
      } catch {
      }
      setApiError(message);
      return false;
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Network error communicating with local server.');
      return false;
    }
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
            {!localWsConnected && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-flatten-red/15 border border-loss/40 font-mono text-[11px] font-semibold text-loss"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-loss" aria-hidden="true" />
                Local /ws Disconnected
              </span>
            )}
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

        {(apiError || !localWsConnected) && (
          <div className="px-4 md:px-6 pt-3 shrink-0 flex flex-col gap-2">
            {apiError && (
              <AlertBanner actionLabel="Dismiss" onAction={() => setApiError(null)}>
                {apiError}
              </AlertBanner>
            )}
            {!localWsConnected && (
              <AlertBanner>
                Lost connection to local SyncDesk server (/ws). Reconnecting...
              </AlertBanner>
            )}
          </div>
        )}

        {activeTab === 'cockpit' && (
          <CockpitView
            state={state}
            onSelectGroup={(groupId) => postJson('/api/groups/select', { groupId })}
            onCreateGroup={(name) => postJson('/api/groups', { name })}
            onDeleteGroup={(groupId) => postJson('/api/groups/delete', { groupId })}
            onToggleDryRun={(dryRun) => postJson('/api/sync/config', { dryRun })}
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
              onUpdateRisk={(patch: Partial<RiskConfig>) => postJson('/api/risk', patch)}
              onUpdateAutoLiq={(payload) => postJson('/api/risk/autoliq', payload)}
              onLockAccounts={(locks) => postJson('/api/risk/lock-accounts', { locks })}
              onToggleFailsafe={(failsafe) => postJson('/api/sync/config', { failsafe })}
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
