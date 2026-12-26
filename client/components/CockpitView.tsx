import { useEffect, useRef, useState } from 'react';
import type { AccountSizingLimitsResponse, AppState } from '../types';
import { fmtUsd as formatUsd, maskAccountName } from '../utils/format';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './ui/Popover';
import { ResizableBottomPane } from './ui/ResizableBottomPane';
import { Switch } from './ui/Switch';
import { TuxedoCatIcon } from './ui/TuxedoCatIcon';

interface CockpitViewProps {
  state: AppState;
  onSelectGroup: (groupId: string) => Promise<boolean> | void;
  onCreateGroup: (name: string) => Promise<boolean> | void;
  onDeleteGroup: (groupId: string) => Promise<boolean> | void;
  onChangeLeader: (accountId: number) => Promise<boolean> | void;
  onToggleFollower: (accountId: number, enabled: boolean) => Promise<boolean> | void;
  onChangeRatio: (accountId: number, ratio: number) => Promise<boolean> | void;
  onUnfollowAll: () => Promise<boolean> | void;
  onCancelAllOrders: () => Promise<boolean> | void;
  onFlattenAccount: (accountId: number) => Promise<boolean> | void;
  onFlattenAll: () => Promise<boolean> | void;
  onSaveNickname: (accountId: number, nickname: string) => Promise<boolean> | void;
  onDismissAlert: (id?: string) => Promise<boolean> | void;
  onCheckAccountLimits: (accountId: number) => Promise<AccountSizingLimitsResponse | null>;
  onNavigateConnections: () => void;
}

type FeedFilter = 'All' | 'Open' | 'Filled' | 'Canceled' | 'Rejected';

const RATIO_PRESETS = [0.5, 1, 2, 3] as const;

interface RatioComboboxProps {
  accountName: string;
  value: number;
  onChange: (ratio: number) => Promise<boolean> | void;
}

function RatioCombobox({ accountName, value, onChange }: RatioComboboxProps) {
  const [draft, setDraft] = useState(String(value));
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commitDraft = () => {
    const parsed = Number(draft);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 100) {
      if (parsed !== value) void onChange(parsed);
    } else {
      setDraft(String(value));
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="inline-flex items-center py-1 rounded bg-dark-surface border border-dark-border hover:border-dark-on-muted/40 focus-within:border-brand-blue transition-colors">
          <div
            onClick={() => inputRef.current?.focus()}
            className="inline-flex items-center pl-2 pr-1 cursor-text"
          >
            <input
              ref={inputRef}
              type="number"
              min={0.5}
              max={100}
              step="any"
              aria-label={`Ratio for ${accountName}`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              style={{ width: `${Math.min(5, Math.max(1, draft.length))}ch` }}
              className="bg-transparent p-0 font-mono text-[12px] leading-none text-dark-on-surface text-left focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
            <span className="font-mono text-[12px] leading-none text-dark-on-muted select-none">x</span>
          </div>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Ratio presets for ${accountName}`}
              className="pl-1 pr-1.5 inline-flex items-center text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                expand_more
              </span>
            </button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>

      <PopoverContent align="start" className="w-16 p-1 flex flex-col">
        {RATIO_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              setDraft(String(preset));
              setOpen(false);
              if (preset !== value) void onChange(preset);
            }}
            className={`px-2 py-1 rounded-sm text-left font-mono text-[12px] cursor-pointer ${
              preset === value
                ? 'bg-brand-blue text-on-brand-blue font-semibold'
                : 'text-dark-on-surface hover:bg-dark-surface-high'
            }`}
          >
            {preset}x
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function CockpitView({
  state,
  onSelectGroup,
  onCreateGroup,
  onDeleteGroup,
  onChangeLeader,
  onToggleFollower,
  onChangeRatio,
  onUnfollowAll,
  onCancelAllOrders,
  onFlattenAccount,
  onFlattenAll,
  onSaveNickname,
  onDismissAlert,
  onCheckAccountLimits,
  onNavigateConnections,
}: CockpitViewProps) {
  const [privacyMode, setPrivacyMode] = useState(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('All');
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  const [ratioWarnings, setRatioWarnings] = useState<Record<number, string>>({});

  const requestDesktopAlerts = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      setNotifPermission(Notification.permission);
    }
  };

  const handleRatioChange = async (accountId: number, nextRatio: number): Promise<boolean> => {
    const ok = await onChangeRatio(accountId, nextRatio);
    if (ok === false) return false;
    if (nextRatio < 0.5) {
      setRatioWarnings((prev) => ({
        ...prev,
        [accountId]: `Ratio ${nextRatio}× rounds 1-lot orders to 0 (they will be skipped).`,
      }));
      return true;
    }
    const resp = await onCheckAccountLimits(accountId);
    if (!resp || resp.limits.length === 0) {
      setRatioWarnings((prev) => {
        const next = { ...prev };
        delete next[accountId];
        return next;
      });
      return true;
    }
    const activeLimits = resp.limits.filter((l) => l.active);
    const checks = activeLimits.length > 0 ? activeLimits : resp.limits;
    let smallestLimit: number | null = null;
    let limitLabel = '';
    for (const lim of checks) {
      for (const [val, label] of [
        [lim.maxOpeningOrderQty, 'max opening qty'],
        [lim.longLimit, 'long limit'],
        [lim.shortLimit, 'short limit'],
        [lim.exposedLimit, 'exposed limit'],
      ] as const) {
        if (typeof val === 'number' && val > 0 && (smallestLimit === null || val < smallestLimit)) {
          smallestLimit = val;
          limitLabel = label;
        }
      }
    }
    if (smallestLimit !== null && nextRatio > smallestLimit) {
      setRatioWarnings((prev) => ({
        ...prev,
        [accountId]: `Ratio ${nextRatio}× exceeds Tradovate's ${limitLabel} (${smallestLimit}) on this account — even a 1-lot master order would be rejected.`,
      }));
    } else {
      setRatioWarnings((prev) => {
        const next = { ...prev };
        delete next[accountId];
        return next;
      });
    }
    return true;
  };
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [busyAction, setBusyAction] = useState<string | number | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [feedCollapsed, setFeedCollapsed] = useState<boolean>(false);
  const [pendingFlattenAccount, setPendingFlattenAccount] = useState<{ id: number; label: string } | null>(null);

  const flattenDialogRef = useRef<HTMLDialogElement>(null);
  const flattenAccountDialogRef = useRef<HTMLDialogElement>(null);
  const leaderDialogRef = useRef<HTMLDialogElement>(null);
  const groupDialogRef = useRef<HTMLDialogElement>(null);

  const isAccountConnected = (accountId: number) =>
    state.connections.length === 0
      ? state.connection.wsConnected
      : state.connections.some((c) => c.wsConnected && c.accountIds.includes(accountId));

  const runAction = async (key: string | number, fn: () => Promise<boolean> | void) => {
    setBusyAction(key);
    try {
      return await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
  const leaderId = activeGroup?.leaderAccountId ?? null;
  const leaderAccount = state.accounts.find((a) => a.id === leaderId) ?? null;

  const fmtUsd = (val: number, showPlus = false) => formatUsd(val, { showPlus });

  const totalDayPnl = state.accounts.reduce((sum, a) => sum + a.realizedPnL, 0);
  const totalBalance = state.accounts.reduce((sum, a) => sum + a.cashBalance, 0);
  const openPositionsCount = state.positions.filter((p) => p.netPos !== 0).length;

  const followingCount = state.accounts.filter(
    (a) => a.id !== leaderId && activeGroup?.followers[a.id]?.enabled,
  ).length;

  const formatAccountLabel = (acc: { name: string; nickname: string }) => {
    const visibleName = maskAccountName(acc.name, privacyMode);
    return acc.nickname ? `${acc.nickname} (${visibleName})` : visibleName;
  };

  const accountNameById = new Map(
    state.accounts.map((a) => [a.id, formatAccountLabel(a)]),
  );

  const counts: Record<FeedFilter, number> = {
    All: state.orders.length,
    Open: 0,
    Filled: 0,
    Canceled: 0,
    Rejected: 0,
  };
  const filteredOrders: typeof state.orders = [];

  for (const o of state.orders) {
    const isOpen =
      o.ordStatus === 'Working' ||
      o.ordStatus === 'PendingNew' ||
      o.ordStatus === 'PendingReplace' ||
      o.ordStatus === 'Suspended';
    if (isOpen) counts.Open += 1;
    else if (o.ordStatus === 'Filled') counts.Filled += 1;
    else if (o.ordStatus === 'Canceled') counts.Canceled += 1;
    else if (o.ordStatus === 'Rejected') counts.Rejected += 1;

    if (
      feedFilter === 'All' ||
      (feedFilter === 'Open' && isOpen) ||
      o.ordStatus === feedFilter
    ) {
      filteredOrders.push(o);
    }
  }

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      <div className="px-6 py-2 bg-dark-surface border-b border-dark-border flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => groupDialogRef.current?.showModal()}
            className="inline-flex items-center gap-1 font-label text-[12px] font-semibold text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
            <span>Manage groups</span>
          </button>
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sync groups">
            {state.groups.map((g) => {
              const isActive = g.id === activeGroup?.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onSelectGroup(g.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded text-[12px] font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-brand-blue/20 border border-brand-blue text-dark-on-surface'
                      : 'bg-transparent border border-transparent text-dark-on-muted hover:text-dark-on-surface hover:bg-dark-surface-high'
                  }`}
                >
                  {isActive && <span className="w-1.5 h-1.5 rounded-full bg-profit" aria-hidden="true" />}
                  <span>{g.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] text-dark-on-muted">Total Day P&amp;L</span>
            <span
              className={`font-mono text-[13px] font-medium tabular-nums ${
                totalDayPnl >= 0 ? 'text-profit' : 'text-loss'
              }`}
            >
              {formatUsd(totalDayPnl, { showPlus: true })}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] text-dark-on-muted">Total Balance</span>
            <span className="font-mono text-[13px] font-medium text-dark-on-surface tabular-nums">
              {fmtUsd(totalBalance)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] text-dark-on-muted">Open Positions</span>
            <span className="font-mono text-[13px] font-medium text-dark-on-surface tabular-nums">
              {openPositionsCount}
            </span>
          </div>
        </div>
      </div>

      <div className="px-6 py-2 bg-dark-bg border-b border-dark-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {!state.connection.wsConnected ? (
            <button
              type="button"
              onClick={onNavigateConnections}
              className="inline-flex items-center justify-center gap-1.5 h-7 px-3 rounded bg-brand-blue hover:bg-brand-blue-hover border border-transparent text-on-brand-blue text-[12px] font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">cable</span>
              <span>Connect Tradovate</span>
            </button>
          ) : leaderAccount ? (
            <div className="flex items-center gap-2 min-w-0 text-[12px]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  followingCount > 0 ? 'bg-profit' : 'bg-dark-on-muted'
                }`}
                aria-hidden="true"
              />
              <span className="font-semibold text-dark-on-surface shrink-0">
                {followingCount > 0 ? 'Syncing' : 'Ready'}
              </span>
              <span className="text-dark-on-muted truncate">
                <span className="font-mono text-dark-on-surface">{formatAccountLabel(leaderAccount)}</span>
                {' → '}
                {followingCount === 1 ? '1 follower' : `${followingCount} followers`}
              </span>
            </div>
          ) : (
            <span className="text-[12px] text-dark-on-muted">
              Select a leader account to begin copying
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => leaderDialogRef.current?.showModal()}
            disabled={state.accounts.length === 0}
            className="inline-flex items-center justify-center gap-1.5 h-7 px-2.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
          >
            <TuxedoCatIcon className="w-5 h-5 shrink-0" />
            <span>Change leader</span>
          </button>
          <button
            type="button"
            onClick={() => void runAction('unfollow-all', onUnfollowAll)}
            disabled={state.accounts.length === 0 || busyAction === 'unfollow-all'}
            aria-busy={busyAction === 'unfollow-all'}
            className="inline-flex items-center justify-center h-7 px-2.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
          >
            {busyAction === 'unfollow-all' ? 'Unfollowing...' : 'Unfollow all'}
          </button>
          <button
            type="button"
            onClick={() => void runAction('cancel-all', onCancelAllOrders)}
            disabled={!state.connection.wsConnected || counts.Open === 0 || busyAction === 'cancel-all'}
            aria-busy={busyAction === 'cancel-all'}
            className="inline-flex items-center justify-center h-7 px-2.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
          >
            {busyAction === 'cancel-all' ? 'Canceling...' : 'Cancel orders'}
          </button>
          <button
            type="button"
            onClick={() => flattenDialogRef.current?.showModal()}
            disabled={!state.connection.wsConnected || busyAction === 'flatten-all'}
            aria-busy={busyAction === 'flatten-all'}
            className="inline-flex items-center justify-center h-7 px-3 rounded bg-flatten-red hover:bg-flatten-red-hover border border-transparent text-on-flatten-red text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
          >
            {busyAction === 'flatten-all' ? 'Flattening...' : 'Flatten All'}
          </button>
          <button
            type="button"
            onClick={() => void requestDesktopAlerts()}
            disabled={notifPermission === 'unsupported' || notifPermission === 'denied'}
            title={
              notifPermission === 'granted'
                ? 'Desktop pop-up alerts are enabled for warnings and errors'
                : notifPermission === 'denied'
                  ? 'Desktop notifications are blocked in your browser settings'
                  : 'Enable Windows/macOS pop-up alerts while trading on TradingView'
            }
            className={`inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded border text-[12px] font-semibold cursor-pointer disabled:opacity-50 ${
              notifPermission === 'granted'
                ? 'bg-profit-bg/30 border-profit/40 text-profit'
                : 'bg-dark-surface border-dark-border hover:bg-dark-surface-high text-dark-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              {notifPermission === 'granted' ? 'notifications_active' : 'notifications'}
            </span>
            <span>
              {notifPermission === 'granted'
                ? 'Alerts On'
                : notifPermission === 'denied'
                  ? 'Alerts Blocked'
                  : 'Enable Alerts'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPrivacyMode((p) => !p)}
            aria-label="Toggle account ID privacy"
            title="Toggle account ID privacy"
            className="w-7 h-7 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high flex items-center justify-center text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              {privacyMode ? 'visibility_off' : 'visibility'}
            </span>
          </button>
        </div>
      </div>

      {state.risk.sessionLocked && (
        <div className="px-6 py-2 bg-flatten-red text-on-flatten-red flex items-center justify-between gap-4">
          <span className="text-[12px] font-semibold">
            {state.risk.lockReason || 'Session locked — trade copying paused.'}
          </span>
        </div>
      )}

      {state.alerts && state.alerts.length > 0 && (
        <div className="px-6 py-2 bg-dark-bg border-b border-dark-border flex flex-col gap-1.5" role="status" aria-live="polite">
          {state.alerts.slice(0, 3).map((alert) => (
            <div
              key={alert.id}
              className={`px-3 py-2 rounded-md border flex items-start justify-between gap-3 text-[12px] ${
                alert.level === 'error'
                  ? 'bg-flatten-red/15 border-flatten-red/40 text-loss'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
              }`}
            >
              <div className="min-w-0 flex items-start gap-2">
                <span className="material-symbols-outlined text-[16px] shrink-0 mt-0.5" aria-hidden="true">
                  {alert.level === 'error' ? 'error' : 'warning'}
                </span>
                <div className="min-w-0">
                  <div className="font-semibold text-dark-on-surface">
                    {alert.title} <span className="font-mono text-[11px] font-normal text-dark-on-muted">{alert.time}</span>
                  </div>
                  <div className="break-words">{alert.message}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void onDismissAlert(alert.id)}
                className="px-2 py-0.5 rounded border border-dark-border bg-dark-surface text-dark-on-surface text-[11px] font-semibold hover:bg-dark-surface-high shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          ))}
          {state.alerts.length > 1 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void onDismissAlert()}
                className="text-[11px] font-semibold text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
              >
                Dismiss all ({state.alerts.length})
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-auto bg-dark-bg border-b border-dark-border flex flex-col justify-between">
        <table className="w-full min-w-[820px] text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-dark-surface border-b border-dark-border">
            <tr>
              <th scope="col" className="pl-6 pr-3 py-2 text-[12px] font-semibold text-dark-on-muted">Follow</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Account</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Symbol</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Position</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Balance</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Avg. Price</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Day P&amp;L</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Qty</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Ratio</th>
              <th scope="col" className="pl-3 pr-6 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-border">
            {state.accounts.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-[13px] text-dark-on-muted">
                  No Tradovate accounts loaded yet. Go to <strong>Connections</strong> or click <strong>Connect Tradovate</strong>.
                </td>
              </tr>
            ) : (
              state.accounts.map((acc) => {
                const isLeader = acc.id === leaderId;
                const followerCfg = activeGroup?.followers[acc.id] ?? { enabled: false, ratio: 1 };
                const openPositions = state.positions.filter((p) => p.accountId === acc.id && p.netPos !== 0);
                const isAccountBusy = busyAction === acc.id;

                return (
                  <tr
                    key={acc.id}
                    className={isLeader ? 'bg-dark-surface/60 hover:bg-dark-surface-high' : 'hover:bg-dark-surface-high'}
                  >
                    <td className="pl-6 pr-3 py-2.5 align-middle">
                      {isLeader ? (
                        <span
                          className="w-9 inline-flex items-center justify-center"
                          title="Master Lead Account"
                          aria-label="Master Lead Account"
                        >
                          <TuxedoCatIcon className="w-[22px] h-[22px]" />
                        </span>
                      ) : (
                        <Switch
                          checked={followerCfg.enabled}
                          onCheckedChange={(checked) => onToggleFollower(acc.id, checked)}
                          aria-label={`Toggle follow for ${acc.name}`}
                        />
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-[12px] font-medium text-dark-on-surface align-middle">
                      {editingAccountId === acc.id ? (
                        <form
                          className="inline-flex items-center gap-1.5"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const ok = await runAction(`nickname-${acc.id}`, () =>
                              onSaveNickname(acc.id, nicknameDraft),
                            );
                            if (ok !== false) {
                              setEditingAccountId(null);
                            }
                          }}
                        >
                          <input
                            type="text"
                            aria-label={`Nickname for ${acc.name}`}
                            value={nicknameDraft}
                            onChange={(e) => setNicknameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingAccountId(null);
                              }
                            }}
                            placeholder={acc.name}
                            autoFocus
                            className="w-32 px-1.5 py-0.5 rounded bg-dark-bg border border-brand-blue text-[12px] text-dark-on-surface"
                          />
                          <button type="submit" className="text-[11px] font-semibold text-profit cursor-pointer">
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingAccountId(null)}
                            className="text-[11px] text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccountId(acc.id);
                            setNicknameDraft(acc.nickname);
                          }}
                          title="Click to edit nickname"
                          className="inline-flex items-center gap-1.5 hover:text-brand-blue cursor-pointer text-left"
                        >
                          <span>{formatAccountLabel(acc)}</span>
                          <span className="material-symbols-outlined text-[13px] text-dark-on-muted" aria-hidden="true">
                            edit
                          </span>
                        </button>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-[12px] text-dark-on-surface align-middle">
                      {openPositions.length === 0 ? (
                        '-'
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {openPositions.map((p) => (
                            <span key={p.id}>{p.contractName}</span>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 text-[12px] font-semibold align-middle">
                      {openPositions.length === 0 ? (
                        <span className="text-dark-on-muted">-</span>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {openPositions.map((p) => (
                            <span key={p.id} className={p.netPos > 0 ? 'text-profit' : 'text-loss'}>
                              {p.netPos > 0 ? 'Long' : 'Short'}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 font-mono text-[12px] text-dark-on-surface text-right tabular-nums align-middle">
                      {fmtUsd(acc.cashBalance)}
                    </td>

                    <td className="px-3 py-2.5 font-mono text-[12px] text-dark-on-muted text-right tabular-nums align-middle">
                      {openPositions.length === 0 ? (
                        '-'
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {openPositions.map((p) => (
                            <span key={p.id}>{p.netPrice ? p.netPrice.toFixed(2) : '-'}</span>
                          ))}
                        </div>
                      )}
                    </td>

                    <td
                      className={`px-3 py-2.5 font-mono text-[12px] text-right tabular-nums align-middle ${
                        acc.realizedPnL >= 0 ? 'text-profit' : 'text-loss'
                      }`}
                    >
                      {fmtUsd(acc.realizedPnL, true)}
                    </td>

                    <td className="px-3 py-2.5 font-mono text-[12px] text-dark-on-surface text-right tabular-nums align-middle">
                      {openPositions.length === 0 ? (
                        '-'
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {openPositions.map((p) => (
                            <span key={p.id}>{Math.abs(p.netPos)}</span>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-2.5 align-middle">
                      {isLeader ? (
                        <span className="inline-block pl-2 font-mono text-[12px] text-dark-on-muted">1x</span>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <RatioCombobox
                            accountName={acc.name}
                            value={followerCfg.ratio}
                            onChange={(nextRatio) => handleRatioChange(acc.id, nextRatio)}
                          />
                          {ratioWarnings[acc.id] && (
                            <span className="text-[11px] text-amber-300 leading-tight max-w-[210px]">
                              {ratioWarnings[acc.id]}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="pl-3 pr-6 py-2.5 text-right align-middle">
                      <button
                        type="button"
                        disabled={openPositions.length === 0 || !isAccountConnected(acc.id) || isAccountBusy}
                        aria-busy={isAccountBusy}
                        onClick={() => {
                          setPendingFlattenAccount({ id: acc.id, label: acc.nickname || acc.name });
                          flattenAccountDialogRef.current?.showModal();
                        }}
                        className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
                      >
                        {isAccountBusy ? 'Flattening...' : 'Flatten'}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="px-6 py-2 bg-dark-surface border-t border-dark-border flex flex-wrap items-center justify-between gap-2 text-[12px] text-dark-on-muted shrink-0">
        <span>
          {state.accounts.length} account(s) ({followingCount} following)
        </span>
        <span>Click any account name to set a nickname</span>
      </div>

      <ResizableBottomPane
        ariaLabel="Execution Feed"
        splitterLabel="Resize execution feed"
        defaultHeight={280}
        minHeight={120}
        maxHeight={600}
        collapsed={feedCollapsed}
        onCollapsedChange={setFeedCollapsed}
        headerLeft={
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Order status filter">
            {(['All', 'Open', 'Filled', 'Canceled', 'Rejected'] as FeedFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={feedFilter === tab}
                onClick={() => {
                  setFeedFilter(tab);
                  if (feedCollapsed) setFeedCollapsed(false);
                }}
                className={`px-2.5 py-1 rounded text-[12px] font-semibold cursor-pointer ${
                  feedFilter === tab
                    ? 'bg-dark-surface-high border border-dark-border text-dark-on-surface'
                    : 'text-dark-on-muted hover:text-dark-on-surface'
                }`}
              >
                {tab} ({counts[tab]})
              </button>
            ))}
          </div>
        }
      >
        <div className="flex-1 overflow-auto">
          <table className="w-full min-w-[820px] text-left border-collapse">
            <thead className="sticky top-0 bg-dark-surface border-b border-dark-border z-10">
              <tr>
                <th scope="col" className="pl-6 pr-3 py-1.5 text-[12px] font-semibold text-dark-on-muted">Time</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Order ID</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Account</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Contract</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Type</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Side</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Qty</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Price</th>
                <th scope="col" className="pl-3 pr-6 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-border">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-[12px] text-dark-on-muted">
                    No orders matching &ldquo;{feedFilter}&rdquo;.
                  </td>
                </tr>
              ) : (
                filteredOrders.slice(0, 30).map((o) => {
                  const timeLabel = o.timestamp
                    ? new Date(o.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })
                    : '—';
                  return (
                  <tr key={o.id} className="hover:bg-dark-surface-high">
                    <td className="pl-6 pr-3 py-1.5 font-mono text-[12px] text-dark-on-muted tabular-nums">{timeLabel}</td>
                    <td className="px-4 py-1.5 font-mono text-[12px] text-dark-on-muted">{o.id}</td>
                    <td className="px-4 py-1.5 text-[12px] text-dark-on-surface">
                      {accountNameById.get(o.accountId) ?? o.accountId}
                    </td>
                    <td className="px-4 py-1.5 font-mono text-[12px] text-dark-on-surface">{o.contractName}</td>
                    <td className="px-4 py-1.5 text-[13px] text-dark-on-surface">{o.orderType}</td>
                    <td
                      className={`px-4 py-1.5 text-[12px] font-semibold ${
                        o.action === 'Buy' ? 'text-profit' : 'text-loss'
                      }`}
                    >
                      {o.action}
                    </td>
                    <td className="px-4 py-1.5 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                      {o.orderQty}
                    </td>
                    <td className="px-4 py-1.5 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                      {o.price ?? o.stopPrice ?? 'MKT'}
                    </td>
                    <td className="pl-3 pr-6 py-1.5 text-right">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                          o.ordStatus === 'Filled'
                            ? 'bg-profit-bg text-on-profit-bg'
                            : 'bg-dark-surface-high text-dark-on-muted'
                        }`}
                      >
                        {o.ordStatus}
                      </span>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {filteredOrders.length > 30 && (
            <div className="px-4 py-2 border-t border-dark-border bg-dark-surface/60 text-[12px] text-dark-on-muted">
              Showing latest 30 of {filteredOrders.length} orders
            </div>
          )}
        </div>
      </ResizableBottomPane>

      <ConfirmDialog
        dialogRef={flattenDialogRef}
        titleId="flatten-modal-title"
        title="Flatten All Open Positions?"
        description="This will liquidate all open Tradovate positions across Master and Follower accounts."
        confirmLabel="Flatten All"
        confirmTone="danger"
        onConfirm={() => void runAction('flatten-all', onFlattenAll)}
      />

      <ConfirmDialog
        dialogRef={flattenAccountDialogRef}
        titleId="flatten-account-modal-title"
        title={`Flatten ${pendingFlattenAccount?.label ?? ''}?`}
        description={
          <>
            This will immediately liquidate all open Tradovate positions on{' '}
            <strong className="font-mono text-dark-on-surface">{pendingFlattenAccount?.label}</strong>.
          </>
        }
        confirmLabel="Flatten Account"
        confirmTone="danger"
        onClose={() => setPendingFlattenAccount(null)}
        onConfirm={() => {
          if (pendingFlattenAccount) {
            const id = pendingFlattenAccount.id;
            void runAction(id, () => onFlattenAccount(id));
          }
        }}
      />

      <dialog
        ref={leaderDialogRef}
        aria-labelledby="leader-modal-title"
        className="m-auto max-w-sm w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="leader-modal-title" className="font-headline text-[16px] font-semibold">
          Select Leader Account
        </h2>
        <div className="mt-3 flex flex-col gap-1.5">
          {state.accounts.map((acc) => (
            <button
              key={acc.id}
              type="button"
              onClick={() => {
                onChangeLeader(acc.id);
                leaderDialogRef.current?.close();
              }}
              className={`px-3 py-2 rounded border text-left font-mono text-[12px] cursor-pointer ${
                acc.id === leaderId
                  ? 'bg-dark-surface-high border-master-gold text-master-gold'
                  : 'bg-dark-bg border-dark-border hover:bg-dark-surface-high'
              }`}
            >
              {acc.nickname ? `${acc.nickname} (${acc.name})` : acc.name}
            </button>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => leaderDialogRef.current?.close()}
            className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </dialog>

      <dialog
        ref={groupDialogRef}
        aria-labelledby="group-modal-title"
        className="m-auto max-w-sm w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="group-modal-title" className="font-headline text-[16px] font-semibold">
          Manage Sync Groups
        </h2>
        <p className="mt-1 text-[12px] text-dark-on-muted">
          Groups save separate Leader / Follower pairings and ratios.
        </p>

        <div className="mt-3 flex flex-col gap-1.5 max-h-44 overflow-y-auto">
          {state.groups.map((g) => {
            const isActive = g.id === activeGroup?.id;
            const isOnlyGroup = state.groups.length <= 1;
            const isDeleting = busyAction === `delete-group-${g.id}`;
            return (
              <div
                key={g.id}
                className="px-3 py-1.5 rounded bg-dark-bg border border-dark-border flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[13px] font-semibold truncate">{g.name}</span>
                  {isActive && (
                    <span className="px-1.5 py-0.5 rounded bg-brand-blue text-on-brand-blue text-[11px] font-semibold">
                      Active
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isOnlyGroup || isDeleting}
                  title={isOnlyGroup ? 'Cannot delete the last remaining group' : `Delete group ${g.name}`}
                  onClick={() => void runAction(`delete-group-${g.id}`, () => onDeleteGroup(g.id))}
                  className="px-2 py-0.5 rounded border border-dark-border hover:border-loss/60 hover:text-loss text-[11px] font-semibold text-dark-on-muted disabled:opacity-35 cursor-pointer"
                >
                  {isDeleting ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            );
          })}
        </div>

        <form
          className="mt-4 pt-3 border-t border-dark-border flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const trimmed = newGroupName.trim();
            if (!trimmed) {
              setGroupError('Group name is required.');
              return;
            }
            setGroupError(null);
            const ok = await runAction('create-group', () => onCreateGroup(trimmed));
            if (ok !== false) {
              setNewGroupName('');
              groupDialogRef.current?.close();
            }
          }}
        >
          <input
            type="text"
            aria-label="New sync group name"
            value={newGroupName}
            onChange={(e) => {
              setNewGroupName(e.target.value);
              if (groupError) setGroupError(null);
            }}
            placeholder="New group name (e.g. Scalping 2x)"
            autoFocus
            className="px-3 py-1.5 rounded bg-dark-bg border border-dark-border text-[13px] text-dark-on-surface"
          />
          {groupError && (
            <p className="text-[12px] text-loss" role="alert">
              {groupError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setGroupError(null);
                groupDialogRef.current?.close();
              }}
              className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyAction === 'create-group'}
              aria-busy={busyAction === 'create-group'}
              className="px-3 py-1.5 rounded bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busyAction === 'create-group' ? 'Creating...' : 'Create Group'}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
