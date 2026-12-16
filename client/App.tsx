import { useEffect, useState } from 'react';
import { CalendarView } from './components/CalendarView';
import { CockpitView } from './components/CockpitView';
import { ConnectionsView } from './components/ConnectionsView';
import { RiskView } from './components/RiskView';
import { Sidebar } from './components/Sidebar';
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
    accountLocks: {},
  },
  logs: [],
};

const TAB_LABELS: Record<NavTab, string> = {
  cockpit: 'Cockpit',
  connections: 'Connections',
  risk: 'Risk Management',
  calendar: 'Economic Calendar',
};

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('cockpit');
  const [state, setState] = useState<AppState>(INITIAL_STATE);
  const [apiError, setApiError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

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
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as { type: string; data: AppState };
          if (msg.type === 'state' && msg.data) {
            setState(msg.data);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        if (!cancelled) {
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
        // non-JSON error body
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
        wsConnected={state.connection.wsConnected}
        env={state.connection.env}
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
            <h1 className="font-headline text-[15px] font-semibold text-dark-on-surface truncate">
              {TAB_LABELS[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[12px] text-dark-on-muted">
              {state.connection.username ?? 'Local Session'}
            </span>
          </div>
        </header>

        {apiError && (
          <div
            role="alert"
            className="px-4 md:px-6 py-2.5 bg-flatten-red/15 border-b border-loss/40 text-loss flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-[12px] font-medium min-w-0">
              <span className="material-symbols-outlined text-[16px] shrink-0" aria-hidden="true">error</span>
              <span className="truncate">{apiError}</span>
            </div>
            <button
              type="button"
              onClick={() => setApiError(null)}
              aria-label="Dismiss error"
              className="px-2 py-0.5 rounded border border-loss/40 hover:bg-flatten-red/20 text-[11px] font-semibold text-loss shrink-0 cursor-pointer"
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

        {activeTab === 'risk' && (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <RiskView
              state={state}
              onUpdateRisk={(patch: Partial<RiskConfig>) => postJson('/api/risk', patch)}
              onLockAccounts={(locks) => postJson('/api/risk/lock-accounts', { locks })}
              onToggleFailsafe={(failsafe) => postJson('/api/sync/config', { failsafe })}
            />
          </div>
        )}

        {activeTab === 'connections' && (
          <ConnectionsView
            state={state}
            onConnect={() => postJson('/api/auth/connect')}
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
