import { useEffect, useRef, useState } from 'react';
import type { AccountView, AppState, RiskConfig } from '../types';
import { fmtUsd as formatUsd } from '../utils/format';

interface LockRequestItem {
  accountId: number;
  durationMinutes: number | null;
  label: string;
}

interface RiskViewProps {
  state: AppState;
  onUpdateRisk: (patch: Partial<RiskConfig>) => void;
  onLockAccounts: (locks: LockRequestItem[]) => void;
  onToggleFailsafe: (failsafe: boolean) => void;
}

const LOCK_OPTIONS: Array<{ value: string; minutes: number; label: string }> = [
  { value: '15', minutes: 15, label: '15 minutes' },
  { value: '30', minutes: 30, label: '30 minutes' },
  { value: '60', minutes: 60, label: '1 hour' },
  { value: '0', minutes: 0, label: 'End of session (17:00 CT)' },
];

export function RiskView({ state, onUpdateRisk, onLockAccounts, onToggleFailsafe }: RiskViewProps) {
  const { risk, accounts } = state;
  const [selectedDurations, setSelectedDurations] = useState<Record<number, string>>({});
  const [pendingConfirmLocks, setPendingConfirmLocks] = useState<LockRequestItem[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [dllDraft, setDllDraft] = useState(() => String(risk.dllLimit));
  const [dptDraft, setDptDraft] = useState(() => String(risk.dptTarget));
  const lockDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setDllDraft(String(risk.dllLimit));
  }, [risk.dllLimit]);

  useEffect(() => {
    setDptDraft(String(risk.dptTarget));
  }, [risk.dptTarget]);

  const commitDllDraft = () => {
    const val = Number(dllDraft);
    if (Number.isFinite(val) && val >= 50) {
      if (val !== risk.dllLimit) {
        onUpdateRisk({ dllLimit: val });
      }
      setDllDraft(String(val));
    } else {
      setDllDraft(String(risk.dllLimit));
    }
  };

  const commitDptDraft = () => {
    const val = Number(dptDraft);
    if (Number.isFinite(val) && val >= 50) {
      if (val !== risk.dptTarget) {
        onUpdateRisk({ dptTarget: val });
      }
      setDptDraft(String(val));
    } else {
      setDptDraft(String(risk.dptTarget));
    }
  };

  const openLockConfirm = (locks: LockRequestItem[]) => {
    if (locks.length === 0) return;
    setPendingConfirmLocks(locks);
    lockDialogRef.current?.showModal();
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
  const leader = accounts.find((a) => a.id === activeGroup?.leaderAccountId) ?? accounts[0];
  const leaderPnl = leader?.realizedPnL ?? 0;

  const dllRemaining = Math.max(0, risk.dllLimit + leaderPnl);
  const dllPct = risk.dllEnabled ? Math.min(100, Math.max(0, (-leaderPnl / risk.dllLimit) * 100)) : 0;
  const dptPct = risk.dptEnabled ? Math.min(100, Math.max(0, (leaderPnl / risk.dptTarget) * 100)) : 0;

  const fmtUsd = (val: number, showPlus = false) => formatUsd(val, { showPlus });

  const getAccountLockStatus = (acc: AccountView) => {
    if (risk.sessionLocked) {
      return { locked: true, label: 'Locked (Global session lock)' };
    }
    if (!acc.lockout?.locked) {
      return { locked: false, label: 'Not locked' };
    }
    if (acc.lockout.expirationTime) {
      const expMs = Date.parse(acc.lockout.expirationTime);
      if (Number.isFinite(expMs) && expMs > now) {
        const minsLeft = Math.max(1, Math.ceil((expMs - now) / 60_000));
        return { locked: true, label: `Locked (${minsLeft}m left)` };
      }
    }
    return { locked: true, label: 'Locked' };
  };

  const renderBrokerRisk = (acc: AccountView) => {
    const rs = acc.riskStatus;
    const al = acc.autoLiq;
    if (!rs && !al) {
      return <span className="text-[12px] text-dark-on-muted">-</span>;
    }

    const actionText = rs?.adminAction || rs?.status;
    const showActionBadge = actionText && actionText !== 'Normal';
    const trailLimit = al?.trailingMaxDrawdownLimit ?? al?.trailingMaxDrawdown;

    return (
      <div className="flex flex-col gap-1 text-[11px]">
        {(rs?.liquidateOnly || rs?.adminAlert || showActionBadge || actionText === 'Normal') && (
          <div className="flex flex-wrap items-center gap-1">
            {rs?.liquidateOnly && (
              <span className="px-1.5 py-0.5 rounded bg-flatten-red/20 border border-loss/40 text-loss font-semibold">
                Liquidate Only
              </span>
            )}
            {rs?.adminAlert && (
              <span className="px-1.5 py-0.5 rounded bg-master-gold/15 border border-master-gold/40 text-master-gold font-semibold">
                Admin Alert
              </span>
            )}
            {showActionBadge && (
              <span className="px-1.5 py-0.5 rounded bg-dark-surface-high border border-dark-border text-dark-on-surface font-mono">
                {actionText}
              </span>
            )}
            {!rs?.liquidateOnly && !rs?.adminAlert && actionText === 'Normal' && (
              <span className="text-profit font-medium">Normal</span>
            )}
          </div>
        )}
        {al && (
          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-dark-on-muted tabular-nums">
            {typeof trailLimit === 'number' && <span>Trail DD: {fmtUsd(trailLimit)}</span>}
            {typeof al.dailyLossAutoLiq === 'number' && <span>DLL: {fmtUsd(al.dailyLossAutoLiq)}</span>}
            {typeof al.dailyProfitAutoLiq === 'number' && <span>DPT: {fmtUsd(al.dailyProfitAutoLiq)}</span>}
          </div>
        )}
      </div>
    );
  };

  const pendingBatchLocks = accounts
    .map((acc): LockRequestItem | null => {
      const raw = selectedDurations[acc.id];
      if (!raw) return null;
      const opt = LOCK_OPTIONS.find((o) => o.value === raw);
      if (!opt) return null;
      return { accountId: acc.id, durationMinutes: opt.minutes, label: opt.label };
    })
    .filter((x): x is LockRequestItem => x !== null);

  return (
    <div className="p-6 max-w-5xl flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-[18px] font-semibold">Risk Management &amp; Account Lockouts</h2>
          <p className="text-[13px] text-dark-on-muted">
            Lock individual accounts from trade copying, or set automatic daily loss and profit rules.
          </p>
        </div>
        {risk.sessionLocked && (
          <button
            type="button"
            onClick={() => onUpdateRisk({ sessionLocked: false, lockReason: '' })}
            className="px-3 py-1.5 rounded bg-flatten-red hover:bg-flatten-red-hover text-on-flatten-red text-[12px] font-semibold cursor-pointer"
          >
            Clear Global Session Lock
          </button>
        )}
      </div>

      <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
        <div className="px-4 py-3 border-b border-dark-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-headline text-[15px] font-semibold">Choose which accounts to lock</h3>
            <p className="text-[12px] text-dark-on-muted">
              Sends Tradovate&apos;s server-side lockout: flattens open positions and blocks all orders until expired.
            </p>
          </div>
          <button
            type="button"
            disabled={pendingBatchLocks.length === 0 || !state.connection.hasToken}
            onClick={() => openLockConfirm(pendingBatchLocks)}
            className="px-3.5 py-1.5 rounded bg-master-gold text-dark-bg text-[12px] font-semibold disabled:opacity-35 cursor-pointer"
          >
            Lock selected ({pendingBatchLocks.length})
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-dark-surface border-b border-dark-border">
              <tr>
                <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Account</th>
                <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Realized P&amp;L</th>
                <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Broker Risk</th>
                <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Status</th>
                <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Lock Time</th>
                <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-border bg-dark-bg">
              {accounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[13px] text-dark-on-muted">
                    No Tradovate accounts loaded yet. Connect on the <strong>Connections</strong> tab first.
                  </td>
                </tr>
              ) : (
                accounts.map((acc) => {
                  const status = getAccountLockStatus(acc);
                  const pct = acc.cashBalance > 0 ? (acc.realizedPnL / acc.cashBalance) * 100 : 0;
                  return (
                    <tr key={acc.id} className="hover:bg-dark-surface-high">
                      <td className="px-4 py-2.5 font-mono text-[12px] font-semibold text-dark-on-surface">
                        {acc.nickname ? `${acc.nickname} (${acc.name})` : acc.name}
                      </td>
                      <td
                        className={`px-4 py-2.5 font-mono text-[12px] text-right tabular-nums ${
                          acc.realizedPnL >= 0 ? 'text-profit' : 'text-loss'
                        }`}
                      >
                        {fmtUsd(acc.realizedPnL, true)} ({pct >= 0 ? '+' : ''}
                        {pct.toFixed(2)}%)
                      </td>
                      <td className="px-4 py-2.5">{renderBrokerRisk(acc)}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${
                            status.locked ? 'text-loss' : 'text-dark-on-muted'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              status.locked ? 'bg-loss' : 'bg-dark-on-muted/60'
                            }`}
                            aria-hidden="true"
                          />
                          {status.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <select
                          aria-label={`Lock duration for ${acc.name}`}
                          value={selectedDurations[acc.id] ?? ''}
                          disabled={risk.sessionLocked || status.locked}
                          onChange={(e) =>
                            setSelectedDurations((prev) => ({ ...prev, [acc.id]: e.target.value }))
                          }
                          className="w-48 px-2.5 py-1 rounded bg-dark-surface border border-dark-border text-[12px] text-dark-on-surface disabled:opacity-45"
                        >
                          <option value="">Select duration</option>
                          {LOCK_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {status.locked ? (
                          <span className="inline-block px-2.5 py-1 rounded bg-flatten-red/15 border border-loss/35 text-[11px] font-semibold text-loss">
                            Locked
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={!selectedDurations[acc.id] || risk.sessionLocked}
                            onClick={() => {
                              const opt = LOCK_OPTIONS.find((o) => o.value === selectedDurations[acc.id]);
                              if (!opt) return;
                              openLockConfirm([
                                { accountId: acc.id, durationMinutes: opt.minutes, label: opt.label },
                              ]);
                            }}
                            className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-35 cursor-pointer"
                          >
                            Lock
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-md bg-dark-surface border border-dark-border p-4 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-headline text-[15px] font-semibold">Automatic Lockout Rules</h3>
            <p className="text-[12px] text-dark-on-muted">
              Evaluated against your active Leader ({leader ? leader.nickname || leader.name : 'none'}).
            </p>
          </div>
          {risk.intradayLocked && (
            <span className="px-2.5 py-0.5 rounded bg-master-gold/15 border border-master-gold/40 text-master-gold text-[11px] font-semibold">
              Rules locked until 17:00 CT
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-3 rounded bg-dark-bg border border-dark-border flex flex-col gap-1.5">
            <div className="flex justify-between text-[12px]">
              <span className="text-dark-on-muted">Daily Loss Headroom</span>
              <span className="font-mono font-semibold tabular-nums">
                {risk.dllEnabled ? fmtUsd(dllRemaining) : 'Disabled'}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Daily loss headroom used"
              aria-valuenow={Math.round(dllPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="w-full h-1.5 rounded-full bg-dark-surface overflow-hidden"
            >
              <div
                className={`h-full transition-all ${dllPct >= 80 ? 'bg-loss' : 'bg-brand-blue'}`}
                style={{ width: `${dllPct}%` }}
              />
            </div>
            <div className="flex justify-between font-mono text-[11px] text-dark-on-muted">
              <span>Leader P&amp;L: {fmtUsd(leaderPnl, true)}</span>
              <span>Limit: -{fmtUsd(risk.dllLimit)}</span>
            </div>
          </div>

          <div className="p-3 rounded bg-dark-bg border border-dark-border flex flex-col gap-1.5">
            <div className="flex justify-between text-[12px]">
              <span className="text-dark-on-muted">Daily Profit Target</span>
              <span className="font-mono font-semibold text-profit tabular-nums">{dptPct.toFixed(0)}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Daily profit target progress"
              aria-valuenow={Math.round(dptPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="w-full h-1.5 rounded-full bg-dark-surface overflow-hidden"
            >
              <div className="h-full bg-profit transition-all" style={{ width: `${dptPct}%` }} />
            </div>
            <div className="flex justify-between font-mono text-[11px] text-dark-on-muted">
              <span>{risk.dptEnabled ? 'Active' : 'Disabled'}</span>
              <span>Target: +{fmtUsd(risk.dptTarget)}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-[13px] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={risk.dllEnabled}
                  disabled={risk.intradayLocked}
                  onChange={(e) => onUpdateRisk({ dllEnabled: e.target.checked })}
                  className="w-4 h-4 accent-brand-blue"
                />
                <span>Daily Loss Limit ($)</span>
              </label>
              <input
                aria-label="Daily Loss Limit in dollars"
                type="number"
                min={50}
                step={50}
                value={dllDraft}
                disabled={risk.intradayLocked || !risk.dllEnabled}
                onChange={(e) => setDllDraft(e.target.value)}
                onBlur={commitDllDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitDllDraft();
                  }
                }}
                className="w-28 px-2.5 py-1 rounded bg-dark-bg border border-dark-border font-mono text-[12px] text-right disabled:opacity-45"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-[13px] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={risk.dptEnabled}
                  disabled={risk.intradayLocked}
                  onChange={(e) => onUpdateRisk({ dptEnabled: e.target.checked })}
                  className="w-4 h-4 accent-brand-blue"
                />
                <span>Daily Profit Lock ($)</span>
              </label>
              <input
                aria-label="Daily Profit Target in dollars"
                type="number"
                min={50}
                step={50}
                value={dptDraft}
                disabled={risk.intradayLocked || !risk.dptEnabled}
                onChange={(e) => setDptDraft(e.target.value)}
                onBlur={commitDptDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitDptDraft();
                  }
                }}
                className="w-28 px-2.5 py-1 rounded bg-dark-bg border border-dark-border font-mono text-[12px] text-right disabled:opacity-45"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <label className="flex items-center justify-between gap-3 text-[13px] cursor-pointer">
              <div>
                <div className="font-medium">Flat-Position Failsafe</div>
                <div className="text-[12px] text-dark-on-muted">Flatten Follower if Leader goes flat</div>
              </div>
              <input
                type="checkbox"
                checked={state.failsafe}
                onChange={(e) => onToggleFailsafe(e.target.checked)}
                className="w-4 h-4 accent-brand-blue"
              />
            </label>

            <label className="flex items-center justify-between gap-3 text-[13px] cursor-pointer">
              <div>
                <div className="font-medium">Lock Rules Intraday</div>
                <div className="text-[12px] text-dark-on-muted">
                  {risk.intradayLocked
                    ? 'Locked until 17:00 CT'
                    : 'Prevent editing limits until 17:00 CT'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={risk.intradayLocked}
                disabled={risk.intradayLocked}
                onChange={(e) => {
                  if (e.target.checked) {
                    onUpdateRisk({ intradayLocked: true });
                  }
                }}
                className="w-4 h-4 accent-brand-blue disabled:opacity-60"
              />
            </label>
          </div>
        </div>
      </section>

      <dialog
        ref={lockDialogRef}
        aria-labelledby="lock-confirm-title"
        className="m-auto max-w-md w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="lock-confirm-title" className="font-headline text-[16px] font-semibold">
          Confirm Tradovate Account Lockout
        </h2>
        <p className="mt-2 text-[13px] text-dark-on-muted">
          Tradovate will immediately flatten any open positions on these account(s) and reject all new orders on
          Tradovate/TradingView until the timer expires.{' '}
          <strong className="text-dark-on-surface">This cannot be unlocked early:</strong>
        </p>
        <ul className="mt-3 flex flex-col gap-1.5">
          {pendingConfirmLocks.map((item) => {
            const acc = accounts.find((a) => a.id === item.accountId);
            const name = acc ? (acc.nickname ? `${acc.nickname} (${acc.name})` : acc.name) : String(item.accountId);
            return (
              <li
                key={item.accountId}
                className="px-3 py-1.5 rounded bg-dark-bg border border-dark-border flex items-center justify-between text-[12px]"
              >
                <span className="font-mono font-semibold text-dark-on-surface">{name}</span>
                <span className="text-loss font-semibold">{item.label}</span>
              </li>
            );
          })}
        </ul>
        <form
          method="dialog"
          className="mt-4 flex justify-end gap-2"
          onSubmit={(e) => {
            const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            if (submitter?.value === 'confirm' && pendingConfirmLocks.length > 0) {
              onLockAccounts(pendingConfirmLocks);
              setSelectedDurations((prev) => {
                const next = { ...prev };
                for (const item of pendingConfirmLocks) {
                  delete next[item.accountId];
                }
                return next;
              });
            }
            setPendingConfirmLocks([]);
          }}
        >
          <button
            type="submit"
            value="cancel"
            autoFocus
            className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-semibold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            value="confirm"
            className="px-3 py-1.5 rounded bg-flatten-red hover:bg-flatten-red-hover text-on-flatten-red text-[12px] font-semibold cursor-pointer"
          >
            Lock Account{pendingConfirmLocks.length > 1 ? 's' : ''}
          </button>
        </form>
      </dialog>
    </div>
  );
}
