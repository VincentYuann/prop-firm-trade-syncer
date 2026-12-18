import { Fragment, useEffect, useRef, useState } from 'react';
import type { AccountView, AppState, RiskConfig } from '../types';
import { fmtUsd as formatUsd } from '../utils/format';
import { Checkbox } from './ui/Checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/Select';

interface LockRequestItem {
  accountId: number;
  durationMinutes: number;
  label: string;
}

export interface AutoLiqUpdatePayload {
  accountId: number;
  dailyLossAutoLiq?: number | null;
  dailyProfitAutoLiq?: number | null;
  changesLocked?: boolean;
}

interface RiskViewProps {
  state: AppState;
  onUpdateRisk: (patch: Partial<RiskConfig>) => void;
  onUpdateAutoLiq: (payload: AutoLiqUpdatePayload) => void;
  onLockAccounts: (locks: LockRequestItem[]) => void;
  onToggleFailsafe: (failsafe: boolean) => void;
}

const LOCK_OPTIONS: Array<{ value: string; minutes: number; label: string }> = [
  { value: '15', minutes: 15, label: '15 minutes' },
  { value: '30', minutes: 30, label: '30 minutes' },
  { value: '60', minutes: 60, label: '1 hour' },
  { value: '0', minutes: 0, label: 'End of session (17:00 CT)' },
];

export function RiskView({ state, onUpdateRisk, onUpdateAutoLiq, onLockAccounts, onToggleFailsafe }: RiskViewProps) {
  const { risk, accounts } = state;
  const [selectedDurations, setSelectedDurations] = useState<Record<number, string>>({});
  const [pendingConfirmLocks, setPendingConfirmLocks] = useState<LockRequestItem[]>([]);
  const [pendingAutoLiqLockAcc, setPendingAutoLiqLockAcc] = useState<AccountView | null>(null);
  const [expandedAccountId, setExpandedAccountId] = useState<number | null>(null);
  const [showLocalGuardrails, setShowLocalGuardrails] = useState(false);
  const [autoLiqDllDrafts, setAutoLiqDllDrafts] = useState<Record<number, string>>({});
  const [autoLiqDptDrafts, setAutoLiqDptDrafts] = useState<Record<number, string>>({});
  const [now, setNow] = useState(() => Date.now());
  const [dllDraft, setDllDraft] = useState(() => String(risk.dllLimit));
  const [dptDraft, setDptDraft] = useState(() => String(risk.dptTarget));
  const lockDialogRef = useRef<HTMLDialogElement>(null);
  const autoLiqLockDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setDllDraft(String(risk.dllLimit));
  }, [risk.dllLimit]);

  useEffect(() => {
    setDptDraft(String(risk.dptTarget));
  }, [risk.dptTarget]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const commitDllDraft = () => {
    const val = Number(dllDraft);
    if (Number.isFinite(val) && val >= 50) {
      if (val !== risk.dllLimit) onUpdateRisk({ dllLimit: val });
      setDllDraft(String(val));
    } else {
      setDllDraft(String(risk.dllLimit));
    }
  };

  const commitDptDraft = () => {
    const val = Number(dptDraft);
    if (Number.isFinite(val) && val >= 50) {
      if (val !== risk.dptTarget) onUpdateRisk({ dptTarget: val });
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

  const openAutoLiqLockConfirm = (acc: AccountView) => {
    setPendingAutoLiqLockAcc(acc);
    autoLiqLockDialogRef.current?.showModal();
  };

  const toggleAccountDrawer = (acc: AccountView) => {
    if (expandedAccountId === acc.id) {
      setExpandedAccountId(null);
      return;
    }
    setAutoLiqDllDrafts((prev) => ({
      ...prev,
      [acc.id]: acc.autoLiq?.dailyLossAutoLiq != null ? String(acc.autoLiq.dailyLossAutoLiq) : '',
    }));
    setAutoLiqDptDrafts((prev) => ({
      ...prev,
      [acc.id]: acc.autoLiq?.dailyProfitAutoLiq != null ? String(acc.autoLiq.dailyProfitAutoLiq) : '',
    }));
    setExpandedAccountId(acc.id);
  };

  const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
  const leader = accounts.find((a) => a.id === activeGroup?.leaderAccountId) ?? accounts[0];
  const leaderPnl = leader?.realizedPnL ?? 0;

  const fmtUsd = (val: number, showPlus = false) => formatUsd(val, { showPlus });

  const getAccountLockStatus = (acc: AccountView) => {
    if (risk.sessionLocked) {
      return { locked: true, label: 'Locked (Global session lock)' };
    }
    if (acc.lockout?.locked) {
      if (acc.lockout.expirationTime) {
        const expMs = Date.parse(acc.lockout.expirationTime);
        if (Number.isFinite(expMs) && expMs > now) {
          const minsLeft = Math.max(1, Math.ceil((expMs - now) / 60_000));
          const hrs = Math.floor(minsLeft / 60);
          const mins = minsLeft % 60;
          return {
            locked: true,
            label: hrs > 0 ? `Locked (${hrs}h ${mins}m left)` : `Locked (${mins}m left)`,
          };
        }
      }
      return { locked: true, label: 'Locked on Tradovate' };
    }
    if (acc.riskStatus?.liquidateOnly) {
      return { locked: true, label: 'Liquidate-only on Tradovate' };
    }
    return { locked: false, label: 'Not locked' };
  };

  const pendingBatchLocks: LockRequestItem[] = accounts
    .filter((acc) => selectedDurations[acc.id] !== undefined)
    .map((acc) => {
      const opt = LOCK_OPTIONS.find((o) => o.value === selectedDurations[acc.id]);
      return opt ? { accountId: acc.id, durationMinutes: opt.minutes, label: opt.label } : null;
    })
    .filter((item): item is LockRequestItem => item !== null);

  const getRoleBadge = (accId: number) => {
    if (activeGroup?.leaderAccountId === accId) return 'MASTER';
    if (activeGroup?.followers?.[accId]?.enabled) return 'FOLLOWER';
    return null;
  };

  return (
    <div className="p-6 max-w-5xl mx-auto flex flex-col gap-5 text-dark-on-surface">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-headline text-[18px] font-semibold tracking-tight">
            Risk Management &amp; Account Lockouts
          </h1>
          <p className="text-[13px] text-dark-on-muted mt-0.5">
            Per-account Tradovate lockouts and AutoLiq limits. Expand any account row to edit or lock its broker rules.
          </p>
        </div>
      </div>

      {/* Primary Section: Per-Account Tradovate Lockouts + Progressive AutoLiq Rules */}
      <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
        <div className="px-4 py-3 border-b border-dark-border flex items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-[14px] font-semibold">Tradovate Accounts</h2>
            <p className="text-[12px] text-dark-on-muted">
              Server-side lockouts flatten open positions and block orders; AutoLiq limits are enforced per account by Tradovate.
            </p>
          </div>
          <button
            type="button"
            disabled={pendingBatchLocks.length === 0 || !state.connection.hasToken}
            onClick={() => openLockConfirm(pendingBatchLocks)}
            className="px-3.5 py-1.5 rounded bg-master-gold text-dark-bg text-[12px] font-semibold disabled:opacity-35 cursor-pointer transition-opacity duration-100"
          >
            Lock selected ({pendingBatchLocks.length})
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-dark-border text-[11px] uppercase tracking-wider text-dark-on-muted">
                <th className="py-2 px-4 font-semibold">Account</th>
                <th className="py-2 px-3 font-semibold">Realized P&amp;L</th>
                <th className="py-2 px-3 font-semibold">Broker AutoLiq</th>
                <th className="py-2 px-3 font-semibold">Status</th>
                <th className="py-2 px-3 font-semibold">Lock Time</th>
                <th className="py-2 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[13px] text-dark-on-muted">
                    Connect to Tradovate to view and manage account lockouts.
                  </td>
                </tr>
              ) : (
                accounts.map((acc) => {
                  const lockStatus = getAccountLockStatus(acc);
                  const pnl = acc.realizedPnL ?? 0;
                  const role = getRoleBadge(acc.id);
                  const isExpanded = expandedAccountId === acc.id;
                  const autoLiqLocked = Boolean(acc.autoLiq?.changesLocked);
                  const dllDraftVal = autoLiqDllDrafts[acc.id] ?? '';
                  const dptDraftVal = autoLiqDptDrafts[acc.id] ?? '';

                  return (
                    <Fragment key={acc.id}>
                      <tr className="border-b border-dark-border/60 text-[13px] hover:bg-dark-surface-high/40 transition-colors duration-100">
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold">{acc.nickname || acc.name}</span>
                            {role && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide ${
                                  role === 'MASTER'
                                    ? 'bg-master-gold/15 text-master-gold border border-master-gold/30'
                                    : 'bg-cobalt/15 text-cobalt-hover border border-cobalt/30'
                                }`}
                              >
                                {role}
                              </span>
                            )}
                          </div>
                          {acc.nickname && (
                            <div className="text-[11px] font-mono text-dark-on-muted">{acc.name}</div>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3 font-mono tabular-nums font-medium ${
                            pnl > 0 ? 'text-profit-green' : pnl < 0 ? 'text-loss-red' : 'text-dark-on-muted'
                          }`}
                        >
                          {fmtUsd(pnl, true)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[12px] text-dark-on-muted">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {acc.autoLiq ? (
                              <span>
                                {acc.autoLiq.dailyLossAutoLiq != null ? `DLL $${acc.autoLiq.dailyLossAutoLiq}` : 'DLL —'}
                                {acc.autoLiq.dailyProfitAutoLiq != null ? ` · DPT $${acc.autoLiq.dailyProfitAutoLiq}` : ''}
                                {acc.autoLiq.trailingMaxDrawdown != null ? ` · DD $${acc.autoLiq.trailingMaxDrawdown}` : ''}
                              </span>
                            ) : (
                              <span>—</span>
                            )}
                            {autoLiqLocked && (
                              <span className="px-1.5 py-0.5 rounded bg-master-gold/15 border border-master-gold/30 text-master-gold text-[10px] font-sans font-semibold">
                                Rules Locked
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[12px]">
                          {lockStatus.locked ? (
                            <span className="inline-flex items-center gap-1.5 text-loss-red font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-loss-red" />
                              {lockStatus.label}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-dark-on-muted">
                              <span className="w-1.5 h-1.5 rounded-full bg-dark-on-muted/60" />
                              Not locked
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <Select
                            value={selectedDurations[acc.id] ?? ''}
                            disabled={lockStatus.locked || !state.connection.hasToken}
                            onValueChange={(v) => setSelectedDurations((prev) => ({ ...prev, [acc.id]: v }))}
                          >
                            <SelectTrigger className="w-44 h-7 text-[12px] bg-dark-bg border-dark-border">
                              <SelectValue placeholder="Select duration" />
                            </SelectTrigger>
                            <SelectContent>
                              {LOCK_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={!selectedDurations[acc.id] || lockStatus.locked || !state.connection.hasToken}
                              onClick={() => {
                                const opt = LOCK_OPTIONS.find((o) => o.value === selectedDurations[acc.id]);
                                if (!opt) return;
                                openLockConfirm([
                                  { accountId: acc.id, durationMinutes: opt.minutes, label: opt.label },
                                ]);
                              }}
                              className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-35 cursor-pointer transition-colors duration-100"
                            >
                              Lock
                            </button>
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => toggleAccountDrawer(acc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-dark-bg border border-dark-border hover:bg-dark-surface-high text-[12px] font-medium text-dark-on-muted hover:text-dark-on-surface cursor-pointer transition-colors duration-100"
                            >
                              <span>Rules</span>
                              <svg
                                viewBox="0 0 16 16"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.6"
                                className={`w-3.5 h-3.5 transition-transform duration-180 ${isExpanded ? 'rotate-180' : ''}`}
                                aria-hidden="true"
                              >
                                <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="border-b border-dark-border bg-dark-bg/70">
                          <td colSpan={6} className="px-4 py-3.5">
                            <div className="flex flex-col gap-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <div className="text-[12px] font-semibold text-dark-on-surface">
                                    Tradovate AutoLiq Rules · <span className="font-mono">{acc.name}</span>
                                  </div>
                                  <div className="text-[11px] text-dark-on-muted">
                                    Sent directly to Tradovate (<span className="font-mono">/userAccountAutoLiq/updateuserautoliq</span>). Prop-firm caps apply.
                                  </div>
                                </div>
                                {autoLiqLocked ? (
                                  <span className="px-2.5 py-1 rounded bg-master-gold/15 border border-master-gold/30 text-master-gold text-[11px] font-semibold">
                                    Risk Settings Locked on Tradovate
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!state.connection.hasToken}
                                    onClick={() => openAutoLiqLockConfirm(acc)}
                                    className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:border-master-gold/50 hover:text-master-gold text-[12px] font-medium text-dark-on-surface disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                  >
                                    Lock Risk Settings
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="flex items-center justify-between gap-2 p-2.5 rounded bg-dark-surface border border-dark-border">
                                  <label className="text-[12px] text-dark-on-muted" htmlFor={`dll-${acc.id}`}>
                                    Daily Loss Limit ($)
                                  </label>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      id={`dll-${acc.id}`}
                                      type="number"
                                      min={0}
                                      step={50}
                                      disabled={autoLiqLocked || !state.connection.hasToken}
                                      value={dllDraftVal}
                                      placeholder="None"
                                      onChange={(e) =>
                                        setAutoLiqDllDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }))
                                      }
                                      className="w-24 px-2 py-1 rounded bg-dark-bg border border-dark-border text-[12px] font-mono text-right disabled:opacity-45"
                                    />
                                    <button
                                      type="button"
                                      disabled={autoLiqLocked || !state.connection.hasToken}
                                      onClick={() => {
                                        const trimmed = dllDraftVal.trim();
                                        const val = trimmed === '' ? null : Number(trimmed);
                                        if (val !== null && (!Number.isFinite(val) || val < 0)) return;
                                        onUpdateAutoLiq({ accountId: acc.id, dailyLossAutoLiq: val });
                                      }}
                                      className="px-2.5 py-1 rounded bg-cobalt hover:bg-cobalt-hover text-white text-[11px] font-semibold disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 p-2.5 rounded bg-dark-surface border border-dark-border">
                                  <label className="text-[12px] text-dark-on-muted" htmlFor={`dpt-${acc.id}`}>
                                    Daily Profit Target ($)
                                  </label>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      id={`dpt-${acc.id}`}
                                      type="number"
                                      min={0}
                                      step={50}
                                      disabled={autoLiqLocked || !state.connection.hasToken}
                                      value={dptDraftVal}
                                      placeholder="None"
                                      onChange={(e) =>
                                        setAutoLiqDptDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }))
                                      }
                                      className="w-24 px-2 py-1 rounded bg-dark-bg border border-dark-border text-[12px] font-mono text-right disabled:opacity-45"
                                    />
                                    <button
                                      type="button"
                                      disabled={autoLiqLocked || !state.connection.hasToken}
                                      onClick={() => {
                                        const trimmed = dptDraftVal.trim();
                                        const val = trimmed === '' ? null : Number(trimmed);
                                        if (val !== null && (!Number.isFinite(val) || val < 0)) return;
                                        onUpdateAutoLiq({ accountId: acc.id, dailyProfitAutoLiq: val });
                                      }}
                                      className="px-2.5 py-1 rounded bg-cobalt hover:bg-cobalt-hover text-white text-[11px] font-semibold disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Secondary Progressive Disclosure: Local Copier Guardrails */}
      <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
        <button
          type="button"
          aria-expanded={showLocalGuardrails}
          onClick={() => setShowLocalGuardrails((prev) => !prev)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-dark-surface-high/40 cursor-pointer transition-colors duration-100"
        >
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-headline text-[14px] font-semibold">Local Copier Guardrails</h2>
              <span className="px-1.5 py-0.5 rounded bg-dark-bg border border-dark-border text-[10px] font-medium text-dark-on-muted">
                App-Only · {leader ? leader.name : 'No Leader'}
              </span>
            </div>
            <p className="text-[12px] text-dark-on-muted mt-0.5">
              Failsafe: {state.failsafe ? 'On' : 'Off'} · Leader P&amp;L: {fmtUsd(leaderPnl, true)} ·{' '}
              {risk.dllEnabled ? `Local DLL $${risk.dllLimit}` : 'Local DLL Off'} ·{' '}
              {risk.dptEnabled ? `Local DPT $${risk.dptTarget}` : 'Local DPT Off'}
            </p>
          </div>
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            className={`w-4 h-4 text-dark-on-muted transition-transform duration-180 shrink-0 ${
              showLocalGuardrails ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {showLocalGuardrails && (
          <div className="px-4 py-4 border-t border-dark-border bg-dark-bg/50 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-[13px] cursor-pointer">
                  <Checkbox
                    checked={risk.dllEnabled}
                    disabled={risk.intradayLocked}
                    onCheckedChange={(checked) => onUpdateRisk({ dllEnabled: checked === true })}
                  />
                  <span>Local Leader DLL ($)</span>
                </label>
                <input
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
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-28 px-2.5 py-1 rounded bg-dark-surface border border-dark-border text-[13px] font-mono text-right disabled:opacity-45"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2.5 text-[13px] cursor-pointer">
                  <Checkbox
                    checked={risk.dptEnabled}
                    disabled={risk.intradayLocked}
                    onCheckedChange={(checked) => onUpdateRisk({ dptEnabled: checked === true })}
                  />
                  <span>Local Leader DPT ($)</span>
                </label>
                <input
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
                      e.currentTarget.blur();
                    }
                  }}
                  className="w-28 px-2.5 py-1 rounded bg-dark-surface border border-dark-border text-[13px] font-mono text-right disabled:opacity-45"
                />
              </div>
            </div>

            <div className="flex flex-col gap-3 md:border-l md:border-dark-border md:pl-4">
              <label className="flex items-center justify-between gap-3 text-[13px] cursor-pointer">
                <div>
                  <div className="font-medium">Flat-Position Failsafe</div>
                  <div className="text-[12px] text-dark-on-muted">
                    Flatten Follower and cancel orphaned orders if Leader is flat
                  </div>
                </div>
                <Checkbox
                  checked={state.failsafe}
                  disabled={risk.intradayLocked}
                  onCheckedChange={(checked) => onToggleFailsafe(checked === true)}
                />
              </label>
              <p className="text-[11px] text-dark-on-muted">
                These thresholds only run while this app is open. For broker-enforced limits, expand{' '}
                <strong className="text-dark-on-surface">Rules</strong> on each account row above.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Confirm Tradovate Timed Account Lockout */}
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
                className="flex items-center justify-between px-3 py-1.5 rounded bg-dark-bg border border-dark-border text-[12px]"
              >
                <span className="font-mono font-semibold">{name}</span>
                <span className="text-loss-red font-medium">{item.label}</span>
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
            className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-medium text-dark-on-surface cursor-pointer"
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

      {/* Confirm Per-Account Tradovate AutoLiq Risk Settings Lock */}
      <dialog
        ref={autoLiqLockDialogRef}
        aria-labelledby="autoliq-lock-confirm-title"
        className="m-auto max-w-md w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="autoliq-lock-confirm-title" className="font-headline text-[16px] font-semibold">
          Confirm Tradovate Risk Settings Lock
        </h2>
        <p className="mt-2 text-[13px] text-dark-on-muted">
          This sends <code className="text-dark-on-surface">changesLocked: true</code> to Tradovate&apos;s{' '}
          <code className="text-dark-on-surface">/userAccountAutoLiq/updateuserautoliq</code> for{' '}
          <strong className="font-mono text-dark-on-surface">
            {pendingAutoLiqLockAcc?.nickname || pendingAutoLiqLockAcc?.name || ''}
          </strong>
          .{' '}
          <strong className="text-dark-on-surface">
            You will not be able to edit this account&apos;s Tradovate risk limits until the next session.
          </strong>
        </p>
        <form
          method="dialog"
          className="mt-4 flex justify-end gap-2"
          onSubmit={(e) => {
            const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            if (submitter?.value === 'confirm' && pendingAutoLiqLockAcc) {
              onUpdateAutoLiq({ accountId: pendingAutoLiqLockAcc.id, changesLocked: true });
            }
            setPendingAutoLiqLockAcc(null);
          }}
        >
          <button
            type="submit"
            value="cancel"
            className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-medium text-dark-on-surface cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            value="confirm"
            className="px-3 py-1.5 rounded bg-master-gold text-dark-bg text-[12px] font-semibold cursor-pointer"
          >
            Lock Risk Settings
          </button>
        </form>
      </dialog>
    </div>
  );
}
