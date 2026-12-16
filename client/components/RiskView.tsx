import type { AppState, RiskConfig } from '../types';

interface RiskViewProps {
  state: AppState;
  onUpdateRisk: (patch: Partial<RiskConfig>) => void;
  onToggleFailsafe: (failsafe: boolean) => void;
}

export function RiskView({ state, onUpdateRisk, onToggleFailsafe }: RiskViewProps) {
  const { risk } = state;
  const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
  const leader = state.accounts.find((a) => a.id === activeGroup?.leaderAccountId) ?? state.accounts[0];
  const sessionPnl = leader?.realizedPnL ?? 0;

  const dllRemaining = Math.max(0, risk.dllLimit + sessionPnl);
  const dllPct = risk.dllEnabled ? Math.min(100, Math.max(0, (-sessionPnl / risk.dllLimit) * 100)) : 0;
  const dptPct = risk.dptEnabled ? Math.min(100, Math.max(0, (sessionPnl / risk.dptTarget) * 100)) : 0;

  return (
    <div className="p-6 max-w-5xl flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-[18px] font-semibold">Tradovate Risk Management &amp; Lockouts</h2>
          <p className="text-[13px] text-dark-on-muted">
            Personal loss/profit locks enforced by your syncer alongside read-only Tradovate risk status.
          </p>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-[12px] font-semibold ${
            risk.sessionLocked
              ? 'bg-flatten-red/20 text-loss border border-loss/40'
              : 'bg-profit-bg/40 text-profit border border-profit/40'
          }`}
        >
          {risk.sessionLocked ? 'Session Locked Until 17:00 CT' : 'Trading Allowed'}
        </span>
      </div>

      {/* Headroom Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-2">
          <div className="flex justify-between items-baseline">
            <span className="text-[12px] text-dark-on-muted font-semibold">Daily Loss Headroom</span>
            <span className="font-mono text-[15px] font-semibold tabular-nums">
              {risk.dllEnabled ? `$${dllRemaining.toFixed(2)}` : 'Disabled'}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-dark-bg overflow-hidden">
            <div
              className={`h-full transition-all ${dllPct >= 80 ? 'bg-loss' : 'bg-brand-blue'}`}
              style={{ width: `${dllPct}%` }}
            />
          </div>
          <div className="flex justify-between text-[12px] text-dark-on-muted font-mono">
            <span>Leader Day PNL: ${sessionPnl.toFixed(2)}</span>
            <span>Limit: -${risk.dllLimit}</span>
          </div>
        </div>

        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-2">
          <div className="flex justify-between items-baseline">
            <span className="text-[12px] text-dark-on-muted font-semibold">Daily Profit Lock</span>
            <span className="font-mono text-[15px] font-semibold text-profit tabular-nums">
              {dptPct.toFixed(0)}%
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-dark-bg overflow-hidden">
            <div className="h-full bg-profit transition-all" style={{ width: `${dptPct}%` }} />
          </div>
          <div className="flex justify-between text-[12px] text-dark-on-muted font-mono">
            <span>{risk.dptEnabled ? 'Active' : 'Disabled'}</span>
            <span>Target: +${risk.dptTarget}</span>
          </div>
        </div>

        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-2">
          <div className="flex justify-between items-baseline">
            <span className="text-[12px] text-dark-on-muted font-semibold">Broker Auto-Liq (Read-Only)</span>
            <span className="font-mono text-[13px] font-semibold text-dark-on-surface">
              {leader?.riskStatus?.status ?? (leader ? 'Normal' : 'No Account')}
            </span>
          </div>
          <div className="text-[12px] text-dark-on-muted font-mono">
            {leader?.autoLiq?.trailingMaxDrawdown
              ? `Trailing DD: $${leader.autoLiq.trailingMaxDrawdown} (${leader.autoLiq.trailingMaxDrawdownMode ?? 'EOD'})`
              : 'Not exposed by broker on this account'}
          </div>
        </div>
      </div>

      {/* Controls Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-4">
          <h3 className="font-headline text-[15px] font-semibold">Personal Limits</h3>

          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold">Personal Daily Loss Limit</div>
              <div className="text-[12px] text-dark-on-muted">Auto-flatten &amp; lock copying if breached</div>
            </div>
            <input
              type="checkbox"
              checked={risk.dllEnabled}
              disabled={risk.intradayLocked}
              onChange={(e) => onUpdateRisk({ dllEnabled: e.target.checked })}
              className="w-4 h-4 accent-brand-blue"
            />
          </label>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="dll-limit-input" className="text-[13px] text-dark-on-muted">
              Max Daily Loss ($)
            </label>
            <input
              id="dll-limit-input"
              type="number"
              min={50}
              step={50}
              value={risk.dllLimit}
              disabled={risk.intradayLocked || !risk.dllEnabled}
              onChange={(e) => onUpdateRisk({ dllLimit: Number(e.target.value) })}
              className="w-32 px-2.5 py-1 rounded bg-dark-bg border border-dark-border font-mono text-[13px] text-right disabled:opacity-50"
            />
          </div>

          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold">Daily Profit Target Lock</div>
              <div className="text-[12px] text-dark-on-muted">Lock session once target profit is reached</div>
            </div>
            <input
              type="checkbox"
              checked={risk.dptEnabled}
              disabled={risk.intradayLocked}
              onChange={(e) => onUpdateRisk({ dptEnabled: e.target.checked })}
              className="w-4 h-4 accent-brand-blue"
            />
          </label>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="dpt-target-input" className="text-[13px] text-dark-on-muted">
              Daily Profit Target ($)
            </label>
            <input
              id="dpt-target-input"
              type="number"
              min={50}
              step={50}
              value={risk.dptTarget}
              disabled={risk.intradayLocked || !risk.dptEnabled}
              onChange={(e) => onUpdateRisk({ dptTarget: Number(e.target.value) })}
              className="w-32 px-2.5 py-1 rounded bg-dark-bg border border-dark-border font-mono text-[13px] text-right disabled:opacity-50"
            />
          </div>
        </div>

        <div className="p-4 rounded-md bg-dark-surface border border-dark-border flex flex-col gap-4">
          <h3 className="font-headline text-[15px] font-semibold">Lockings &amp; Failsafe</h3>

          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold">Flat-Position Failsafe</div>
              <div className="text-[12px] text-dark-on-muted">Auto-flatten Follower if Leader goes flat</div>
            </div>
            <input
              type="checkbox"
              checked={state.failsafe}
              onChange={(e) => onToggleFailsafe(e.target.checked)}
              className="w-4 h-4 accent-brand-blue"
            />
          </label>

          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold">Lock Risk Settings Intraday</div>
              <div className="text-[12px] text-dark-on-muted">Prevent changing limits until 17:00 CT</div>
            </div>
            <input
              type="checkbox"
              checked={risk.intradayLocked}
              onChange={(e) => onUpdateRisk({ intradayLocked: e.target.checked })}
              className="w-4 h-4 accent-brand-blue"
            />
          </label>

          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold text-loss">Manual Session Lockout</div>
              <div className="text-[12px] text-dark-on-muted">Immediately pause copying for this session</div>
            </div>
            <input
              type="checkbox"
              checked={risk.sessionLocked}
              onChange={(e) =>
                onUpdateRisk({
                  sessionLocked: e.target.checked,
                  lockReason: e.target.checked ? 'Manual session lockout active until 17:00 CT.' : '',
                })
              }
              className="w-4 h-4 accent-flatten-red"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
