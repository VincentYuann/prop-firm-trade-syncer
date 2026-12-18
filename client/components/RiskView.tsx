import { Fragment, useEffect, useRef, useState } from 'react';
import type { AccountView, AppState } from '../types';
import { fmtUsd as formatUsd } from '../utils/format';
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
  onUpdateAutoLiq: (payload: AutoLiqUpdatePayload) => Promise<AppState | null>;
  onLockAccounts: (locks: LockRequestItem[]) => Promise<boolean>;
}

const LOCK_OPTIONS: Array<{ value: string; minutes: number; label: string }> = [
  { value: '15', minutes: 15, label: '15 minutes' },
  { value: '30', minutes: 30, label: '30 minutes' },
  { value: '60', minutes: 60, label: '1 hour' },
  { value: '0', minutes: 0, label: 'End of session (17:00 CT)' },
];

export function RiskView({ state, onUpdateAutoLiq, onLockAccounts }: RiskViewProps) {
  const { risk, accounts } = state;
  const [selectedDurations, setSelectedDurations] = useState<Record<number, string>>({});
  const [pendingConfirmLocks, setPendingConfirmLocks] = useState<LockRequestItem[]>([]);
  const [pendingAutoLiqLockAcc, setPendingAutoLiqLockAcc] = useState<AccountView | null>(null);
  const [expandedAccountId, setExpandedAccountId] = useState<number | null>(null);
  const [autoLiqDllDrafts, setAutoLiqDllDrafts] = useState<Record<number, string>>({});
  const [autoLiqDptDrafts, setAutoLiqDptDrafts] = useState<Record<number, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [autoLiqFeedback, setAutoLiqFeedback] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());
  const dirtyFieldsRef = useRef<Set<string>>(new Set());
  const lockDialogRef = useRef<HTMLDialogElement>(null);
  const autoLiqLockDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (expandedAccountId === null) return;
    const acc = accounts.find((a) => a.id === expandedAccountId);
    if (!acc) return;
    if (!dirtyFieldsRef.current.has(`${acc.id}:dailyLossAutoLiq`)) {
      setAutoLiqDllDrafts((prev) => ({
        ...prev,
        [acc.id]: acc.autoLiq?.dailyLossAutoLiq != null ? String(acc.autoLiq.dailyLossAutoLiq) : '',
      }));
    }
    if (!dirtyFieldsRef.current.has(`${acc.id}:dailyProfitAutoLiq`)) {
      setAutoLiqDptDrafts((prev) => ({
        ...prev,
        [acc.id]: acc.autoLiq?.dailyProfitAutoLiq != null ? String(acc.autoLiq.dailyProfitAutoLiq) : '',
      }));
    }
  }, [expandedAccountId, accounts]);

  const submitAutoLiqField = async (
    acc: AccountView,
    field: 'dailyLossAutoLiq' | 'dailyProfitAutoLiq',
    nextVal: number | null,
  ) => {
    const key = `${acc.id}:${field}`;
    setSavingKey(key);
    setAutoLiqFeedback((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    try {
      const nextState = await onUpdateAutoLiq({ accountId: acc.id, [field]: nextVal });
      if (!nextState) return;
      dirtyFieldsRef.current.delete(key);
      const freshAcc = nextState.accounts.find((a) => a.id === acc.id);
      const freshVal = freshAcc?.autoLiq?.[field] ?? null;

      if (field === 'dailyLossAutoLiq') {
        setAutoLiqDllDrafts((prev) => ({ ...prev, [acc.id]: freshVal != null ? String(freshVal) : '' }));
      } else {
        setAutoLiqDptDrafts((prev) => ({ ...prev, [acc.id]: freshVal != null ? String(freshVal) : '' }));
      }

      if (nextVal !== null && freshVal !== null && nextVal > freshVal) {
        setAutoLiqFeedback((prev) => ({
          ...prev,
          [key]: `Rejected: broker/prop-firm cap keeps $${freshVal}.`,
        }));
      } else if (nextVal === null && freshVal !== null) {
        setAutoLiqFeedback((prev) => ({
          ...prev,
          [key]: `Broker/prop-firm limit remains $${freshVal}.`,
        }));
      }
    } finally {
      setSavingKey(null);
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
    dirtyFieldsRef.current.delete(`${acc.id}:dailyLossAutoLiq`);
    dirtyFieldsRef.current.delete(`${acc.id}:dailyProfitAutoLiq`);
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
    .filter((acc) => selectedDurations[acc.id] !== undefined && !getAccountLockStatus(acc).locked)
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

  const formatAutoLiqSummary = (acc: AccountView) => {
    const dll = acc.autoLiq?.dailyLossAutoLiq;
    const dpt = acc.autoLiq?.dailyProfitAutoLiq;
    const parts: string[] = [];
    if (dll != null) parts.push(`DLL $${dll}`);
    if (dpt != null) parts.push(`DPT $${dpt}`);
    return parts.length > 0 ? parts.join(' · ') : 'None';
  };

  return (
    <div className="p-6 max-w-5xl mx-auto flex flex-col gap-5 text-dark-on-surface">
      <div>
        <h1 className="font-headline text-[24px] font-semibold tracking-tight">
          Risk Management &amp; Account Lockouts
        </h1>
        <p className="text-[13px] text-dark-on-muted mt-0.5">
          Lock accounts from trading or expand Rules on any account to set its Tradovate daily limits.
        </p>
      </div>

      <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
        <div className="px-4 py-3 border-b border-dark-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-[14px] font-semibold">Tradovate Accounts</h2>
            <p className="text-[12px] text-dark-on-muted">
              Lockouts flatten open positions and block orders until the timer expires.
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
                <th scope="col" className="py-2 px-4 font-semibold">Account</th>
                <th scope="col" className="py-2 px-3 font-semibold">Realized P&amp;L</th>
                <th scope="col" className="py-2 px-3 font-semibold">Daily Limits</th>
                <th scope="col" className="py-2 px-3 font-semibold">Status</th>
                <th scope="col" className="py-2 px-3 font-semibold">Lock Time</th>
                <th scope="col" className="py-2 px-4 font-semibold text-right">Actions</th>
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
                  const currentDll = acc.autoLiq?.dailyLossAutoLiq;
                  const currentDpt = acc.autoLiq?.dailyProfitAutoLiq;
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
                                    : 'bg-brand-blue/15 text-brand-blue border border-brand-blue/30'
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
                          className={`py-2.5 px-3 font-mono tabular-nums font-medium whitespace-nowrap ${
                            pnl > 0 ? 'text-profit' : pnl < 0 ? 'text-loss' : 'text-dark-on-muted'
                          }`}
                        >
                          {fmtUsd(pnl, true)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-[12px] text-dark-on-muted whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{formatAutoLiqSummary(acc)}</span>
                            {autoLiqLocked && (
                              <span className="px-1.5 py-0.5 rounded bg-master-gold/15 border border-master-gold/30 text-master-gold text-[10px] font-sans font-semibold">
                                Locked
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[12px] whitespace-nowrap">
                          {lockStatus.locked ? (
                            <span className="inline-flex items-center gap-1.5 text-loss font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-loss" />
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
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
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
                              aria-label={`Toggle rules for ${acc.nickname || acc.name}`}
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
                                    Daily Limits · <span className="font-mono">{acc.name}</span>
                                  </div>
                                  <div className="text-[11px] text-dark-on-muted">
                                    Saved on Tradovate for this account. Can be updated anytime unless locked.
                                  </div>
                                </div>
                                {autoLiqLocked ? (
                                  <span className="px-2.5 py-1 rounded bg-master-gold/15 border border-master-gold/30 text-master-gold text-[11px] font-semibold">
                                    Rules Locked for Session
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!state.connection.hasToken}
                                    onClick={() => openAutoLiqLockConfirm(acc)}
                                    className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:border-master-gold/50 hover:text-master-gold text-[12px] font-medium text-dark-on-surface disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                  >
                                    Lock Rules for Session
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="flex flex-col gap-1.5 p-2.5 rounded bg-dark-surface border border-dark-border">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <label className="text-[12px] font-medium text-dark-on-surface block" htmlFor={`dll-${acc.id}`}>
                                        Daily Loss Limit ($)
                                      </label>
                                      <span className="text-[11px] font-mono text-dark-on-muted">
                                        Saved: {currentDll != null ? `$${currentDll}` : 'None'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        id={`dll-${acc.id}`}
                                        type="number"
                                        min={0}
                                        step={50}
                                        disabled={autoLiqLocked || !state.connection.hasToken || savingKey === `${acc.id}:dailyLossAutoLiq`}
                                        value={dllDraftVal}
                                        placeholder="None"
                                        onChange={(e) => {
                                          dirtyFieldsRef.current.add(`${acc.id}:dailyLossAutoLiq`);
                                          setAutoLiqDllDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }));
                                        }}
                                        className="w-24 px-2 py-1 rounded bg-dark-bg border border-dark-border text-[12px] font-mono text-right disabled:opacity-45"
                                      />
                                      {currentDll != null && !autoLiqLocked && (
                                        <button
                                          type="button"
                                          disabled={!state.connection.hasToken || savingKey === `${acc.id}:dailyLossAutoLiq`}
                                          onClick={() => void submitAutoLiqField(acc, 'dailyLossAutoLiq', null)}
                                          className="px-2 py-1 rounded bg-dark-bg border border-dark-border hover:bg-dark-surface-high text-[11px] text-dark-on-muted disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                        >
                                          Clear
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={autoLiqLocked || !state.connection.hasToken || savingKey === `${acc.id}:dailyLossAutoLiq`}
                                        onClick={() => {
                                          const trimmed = dllDraftVal.trim();
                                          const val = trimmed === '' ? null : Number(trimmed);
                                          if (val !== null && (!Number.isFinite(val) || val < 0)) return;
                                          void submitAutoLiqField(acc, 'dailyLossAutoLiq', val);
                                        }}
                                        className="px-2.5 py-1 rounded bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue text-[11px] font-semibold disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                      >
                                        {savingKey === `${acc.id}:dailyLossAutoLiq` ? 'Saving…' : 'Save'}
                                      </button>
                                    </div>
                                  </div>
                                  {autoLiqFeedback[`${acc.id}:dailyLossAutoLiq`] && (
                                    <p role="alert" className="text-[11px] font-medium text-loss">
                                      {autoLiqFeedback[`${acc.id}:dailyLossAutoLiq`]}
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-col gap-1.5 p-2.5 rounded bg-dark-surface border border-dark-border">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <label className="text-[12px] font-medium text-dark-on-surface block" htmlFor={`dpt-${acc.id}`}>
                                        Daily Profit Target ($)
                                      </label>
                                      <span className="text-[11px] font-mono text-dark-on-muted">
                                        Saved: {currentDpt != null ? `$${currentDpt}` : 'None'}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        id={`dpt-${acc.id}`}
                                        type="number"
                                        min={0}
                                        step={50}
                                        disabled={autoLiqLocked || !state.connection.hasToken || savingKey === `${acc.id}:dailyProfitAutoLiq`}
                                        value={dptDraftVal}
                                        placeholder="None"
                                        onChange={(e) => {
                                          dirtyFieldsRef.current.add(`${acc.id}:dailyProfitAutoLiq`);
                                          setAutoLiqDptDrafts((prev) => ({ ...prev, [acc.id]: e.target.value }));
                                        }}
                                        className="w-24 px-2 py-1 rounded bg-dark-bg border border-dark-border text-[12px] font-mono text-right disabled:opacity-45"
                                      />
                                      {currentDpt != null && !autoLiqLocked && (
                                        <button
                                          type="button"
                                          disabled={!state.connection.hasToken || savingKey === `${acc.id}:dailyProfitAutoLiq`}
                                          onClick={() => void submitAutoLiqField(acc, 'dailyProfitAutoLiq', null)}
                                          className="px-2 py-1 rounded bg-dark-bg border border-dark-border hover:bg-dark-surface-high text-[11px] text-dark-on-muted disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                        >
                                          Clear
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={autoLiqLocked || !state.connection.hasToken || savingKey === `${acc.id}:dailyProfitAutoLiq`}
                                        onClick={() => {
                                          const trimmed = dptDraftVal.trim();
                                          const val = trimmed === '' ? null : Number(trimmed);
                                          if (val !== null && (!Number.isFinite(val) || val < 0)) return;
                                          void submitAutoLiqField(acc, 'dailyProfitAutoLiq', val);
                                        }}
                                        className="px-2.5 py-1 rounded bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue text-[11px] font-semibold disabled:opacity-35 cursor-pointer transition-colors duration-100"
                                      >
                                        {savingKey === `${acc.id}:dailyProfitAutoLiq` ? 'Saving…' : 'Save'}
                                      </button>
                                    </div>
                                  </div>
                                  {autoLiqFeedback[`${acc.id}:dailyProfitAutoLiq`] && (
                                    <p role="alert" className="text-[11px] font-medium text-loss">
                                      {autoLiqFeedback[`${acc.id}:dailyProfitAutoLiq`]}
                                    </p>
                                  )}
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

      {/* Confirm Tradovate Timed Account Lockout */}
      <dialog
        ref={lockDialogRef}
        aria-labelledby="lock-confirm-title"
        onClose={() => setPendingConfirmLocks([])}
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
                <span className="text-loss font-medium">{item.label}</span>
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
              const locksToSubmit = pendingConfirmLocks;
              void onLockAccounts(locksToSubmit).then((ok) => {
                if (!ok) return;
                setSelectedDurations((prev) => {
                  const next = { ...prev };
                  for (const item of locksToSubmit) {
                    delete next[item.accountId];
                  }
                  return next;
                });
              });
            }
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
        onClose={() => setPendingAutoLiqLockAcc(null)}
        className="m-auto max-w-md w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="autoliq-lock-confirm-title" className="font-headline text-[16px] font-semibold">
          Confirm Lock Rules for Session
        </h2>
        <p className="mt-2 text-[13px] text-dark-on-muted">
          This locks Tradovate&apos;s risk settings for{' '}
          <strong className="font-mono text-dark-on-surface">
            {pendingAutoLiqLockAcc?.nickname || pendingAutoLiqLockAcc?.name || ''}
          </strong>{' '}
          until the next trading session.{' '}
          <strong className="text-dark-on-surface">You will not be able to edit or unlock these limits early.</strong>
        </p>
        <form
          method="dialog"
          className="mt-4 flex justify-end gap-2"
          onSubmit={(e) => {
            const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            if (submitter?.value === 'confirm' && pendingAutoLiqLockAcc) {
              void onUpdateAutoLiq({ accountId: pendingAutoLiqLockAcc.id, changesLocked: true });
            }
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
            Lock Rules for Session
          </button>
        </form>
      </dialog>
    </div>
  );
}
