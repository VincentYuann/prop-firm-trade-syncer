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

  useEffect(() => {
    fetch('/api/state')
      .then((r) => r.json())
      .then((data: AppState) => setState(data))
      .catch(() => {});

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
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
    return () => ws.close();
  }, []);

  async function postJson(url: string, body: unknown = {}) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const data = (await res.json()) as AppState & { started?: boolean };
      if (!data.started && data.connection) {
        setState(data);
      }
    }
  }

  return (
    <div className="min-h-screen flex bg-dark-bg text-dark-on-surface font-body">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        wsConnected={state.connection.wsConnected}
        env={state.connection.env}
        sessionLocked={state.risk.sessionLocked}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-12 px-6 bg-dark-bg border-b border-dark-border flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <span className="text-[13px] text-dark-on-muted">/</span>
            <h1 className="font-headline text-[15px] font-semibold text-dark-on-surface">
              {TAB_LABELS[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-[12px] text-dark-on-muted">
              {state.connection.username ?? 'Local Session'}
            </span>
          </div>
        </header>

        {activeTab === 'cockpit' && (
          <CockpitView
            state={state}
            onSelectGroup={(groupId) => void postJson('/api/groups/select', { groupId })}
            onCreateGroup={(name) => void postJson('/api/groups', { name })}
            onToggleDryRun={(dryRun) => void postJson('/api/sync/config', { dryRun })}
            onChangeLeader={(leaderAccountId) => void postJson('/api/sync/config', { leaderAccountId })}
            onToggleFollower={(accountId, enabled) =>
              void postJson('/api/sync/config', { followerUpdate: { accountId, enabled } })
            }
            onChangeRatio={(accountId, ratio) =>
              void postJson('/api/sync/config', { followerUpdate: { accountId, ratio } })
            }
            onUnfollowAll={() => void postJson('/api/sync/config', { unfollowAll: true })}
            onCancelAllOrders={() => void postJson('/api/orders/cancel-all')}
            onFlattenAccount={(accountId) => void postJson('/api/orders/flatten', { accountId })}
            onFlattenAll={() => void postJson('/api/orders/flatten-all')}
            onSaveNickname={(accountId, nickname) =>
              void postJson('/api/accounts/nickname', { accountId, nickname })
            }
            onNavigateConnections={() => setActiveTab('connections')}
          />
        )}

        {activeTab === 'risk' && (
          <RiskView
            state={state}
            onUpdateRisk={(patch: Partial<RiskConfig>) => void postJson('/api/risk', patch)}
            onToggleFailsafe={(failsafe) => void postJson('/api/sync/config', { failsafe })}
          />
        )}

        {activeTab === 'connections' && (
          <ConnectionsView
            state={state}
            onConnect={() => void postJson('/api/auth/connect')}
          />
        )}

        {activeTab === 'calendar' && <CalendarView />}
      </div>
    </div>
  );
}
