import { useRef, useState } from 'react';
import type { AppState } from '../types';

interface CockpitViewProps {
  state: AppState;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (name: string) => void;
  onToggleDryRun: (dryRun: boolean) => void;
  onChangeLeader: (accountId: number) => void;
  onToggleFollower: (accountId: number, enabled: boolean) => void;
  onChangeRatio: (accountId: number, ratio: number) => void;
  onUnfollowAll: () => void;
  onCancelAllOrders: () => void;
  onFlattenAccount: (accountId: number) => void;
  onFlattenAll: () => void;
  onSaveNickname: (accountId: number, nickname: string) => void;
  onNavigateConnections: () => void;
}

type FeedFilter = 'All' | 'Open' | 'Filled' | 'Canceled' | 'Rejected';

export function CockpitView({
  state,
  onSelectGroup,
  onCreateGroup,
  onToggleDryRun,
  onChangeLeader,
  onToggleFollower,
  onChangeRatio,
  onUnfollowAll,
  onCancelAllOrders,
  onFlattenAccount,
  onFlattenAll,
  onSaveNickname,
  onNavigateConnections,
}: CockpitViewProps) {
  const [privacyMode, setPrivacyMode] = useState(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('All');
  const [editingAccountId, setEditingAccountId] = useState<number | null>(null);
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [newGroupName, setNewGroupName] = useState('');

  const flattenDialogRef = useRef<HTMLDialogElement>(null);
  const leaderDialogRef = useRef<HTMLDialogElement>(null);
  const groupDialogRef = useRef<HTMLDialogElement>(null);

  const activeGroup = state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
  const leaderId = activeGroup?.leaderAccountId ?? null;

  const fmtUsd = (val: number, showPlus = false) => {
    if (privacyMode) return '••••••';
    const sign = val < 0 ? '-' : showPlus && val > 0 ? '+' : '';
    return `${sign}$${Math.abs(val).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const totalDayPnl = state.accounts.reduce((sum, a) => sum + a.realizedPnL, 0);
  const totalBalance = state.accounts.reduce((sum, a) => sum + a.cashBalance, 0);
  const openPositionsCount = state.positions.filter((p) => p.netPos !== 0).length;

  const followingCount = state.accounts.filter(
    (a) => a.id !== leaderId && activeGroup?.followers[a.id]?.enabled,
  ).length;

  const accountNameById = new Map(
    state.accounts.map((a) => [a.id, a.nickname ? `${a.nickname} (${a.name})` : a.name]),
  );

  const filteredOrders = state.orders.filter((o) => {
    if (feedFilter === 'All') return true;
    if (feedFilter === 'Open') return o.ordStatus === 'Working';
    return o.ordStatus === feedFilter;
  });

  const counts = {
    All: state.orders.length,
    Open: state.orders.filter((o) => o.ordStatus === 'Working').length,
    Filled: state.orders.filter((o) => o.ordStatus === 'Filled').length,
    Canceled: state.orders.filter((o) => o.ordStatus === 'Canceled').length,
    Rejected: state.orders.filter((o) => o.ordStatus === 'Rejected').length,
  };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Group Tabs & Portfolio Summary Strip */}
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
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Sync groups">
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
            <span className="text-[13px] text-dark-on-muted">Total Day PNL</span>
            <span
              className={`font-mono text-[13px] font-medium tabular-nums ${
                totalDayPnl >= 0 ? 'text-profit' : 'text-loss'
              }`}
            >
              {fmtUsd(totalDayPnl, true)}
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

      {/* Cockpit Action Toolbar */}
      <div className="px-6 py-2 bg-dark-bg border-b border-dark-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-semibold text-dark-on-muted">Copier:</span>
          <div
            className="inline-flex items-center rounded bg-dark-surface border border-dark-border p-0.5"
            role="group"
            aria-label="Copier execution mode"
          >
            <button
              type="button"
              title="Send real mirrored orders to enabled follower accounts"
              onClick={() => onToggleDryRun(false)}
              className={`px-2.5 py-0.5 rounded text-[12px] font-semibold transition-colors cursor-pointer ${
                !state.dryRun
                  ? 'bg-profit-bg text-on-profit-bg'
                  : 'text-dark-on-muted hover:text-dark-on-surface'
              }`}
            >
              Live
            </button>
            <button
              type="button"
              title="Test mode: log what would copy without sending orders to followers"
              onClick={() => onToggleDryRun(true)}
              className={`px-2.5 py-0.5 rounded text-[12px] font-semibold transition-colors cursor-pointer ${
                state.dryRun
                  ? 'bg-master-gold/20 text-master-gold'
                  : 'text-dark-on-muted hover:text-dark-on-surface'
              }`}
            >
              Test (Dry-Run)
            </button>
          </div>
          <span className="text-[11px] text-dark-on-muted hidden md:inline">
            {state.dryRun ? 'Log only — no orders sent to followers' : 'Sending real orders to followers'}
          </span>

          {!state.connection.wsConnected && (
            <button
              type="button"
              onClick={onNavigateConnections}
              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue text-[12px] font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">cable</span>
              <span>Connect Tradovate</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => leaderDialogRef.current?.showModal()}
            disabled={state.accounts.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
          >
            <span
              className="material-symbols-outlined text-[15px] text-master-gold"
              style={{ fontVariationSettings: "'FILL' 1" }}
              aria-hidden="true"
            >
              crown
            </span>
            <span>Change leader</span>
          </button>
          <button
            type="button"
            onClick={onUnfollowAll}
            disabled={state.accounts.length === 0}
            className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
          >
            Unfollow all
          </button>
          <button
            type="button"
            onClick={onCancelAllOrders}
            disabled={!state.connection.wsConnected}
            className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
          >
            Cancel orders
          </button>
          <button
            type="button"
            onClick={() => flattenDialogRef.current?.showModal()}
            disabled={!state.connection.wsConnected}
            className="px-3 py-1 rounded bg-flatten-red hover:bg-flatten-red-hover text-on-flatten-red text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
          >
            Flatten All
          </button>
          <button
            type="button"
            onClick={() => setPrivacyMode((p) => !p)}
            aria-label="Toggle balance privacy"
            title="Toggle balance privacy"
            className="w-7 h-7 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high flex items-center justify-center text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              {privacyMode ? 'visibility_off' : 'visibility'}
            </span>
          </button>
        </div>
      </div>

      {/* Session Lockout Banner */}
      {state.risk.sessionLocked && (
        <div className="px-6 py-2 bg-flatten-red text-on-flatten-red flex items-center justify-between gap-4">
          <span className="text-[12px] font-semibold">
            {state.risk.lockReason || 'Session locked — trade copying paused.'}
          </span>
        </div>
      )}

      {/* Main Cockpit Accounts Table */}
      <div className="overflow-x-auto bg-dark-bg border-b border-dark-border">
        <table className="w-full text-left border-collapse">
          <thead className="bg-dark-surface border-b border-dark-border">
            <tr>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Follow</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Account</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Symbol</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Position</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Balance</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Avg. Price</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Day PNL</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Qty</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Ratio</th>
              <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Actions</th>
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
                const pos = state.positions.find((p) => p.accountId === acc.id && p.netPos !== 0);

                return (
                  <tr
                    key={acc.id}
                    className={isLeader ? 'bg-dark-surface/60 hover:bg-dark-surface-high' : 'hover:bg-dark-surface-high'}
                  >
                    <td className="px-3 py-2">
                      {isLeader ? (
                        <span
                          className="material-symbols-outlined text-[18px] text-master-gold"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                          title="Master Lead Account"
                          aria-label="Master Lead Account"
                        >
                          crown
                        </span>
                      ) : (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={followerCfg.enabled}
                          aria-label={`Toggle follow for ${acc.name}`}
                          onClick={() => onToggleFollower(acc.id, !followerCfg.enabled)}
                          className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors ${
                            followerCfg.enabled
                              ? 'bg-brand-blue'
                              : 'bg-dark-surface-high border border-dark-border'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full transition-transform ${
                              followerCfg.enabled
                                ? 'translate-x-5 bg-on-brand-blue'
                                : 'translate-x-0 bg-dark-on-muted'
                            }`}
                          />
                        </button>
                      )}
                    </td>

                    <td className="px-3 py-2 font-mono text-[12px] text-dark-on-surface">
                      {editingAccountId === acc.id ? (
                        <form
                          className="inline-flex items-center gap-1"
                          onSubmit={(e) => {
                            e.preventDefault();
                            onSaveNickname(acc.id, nicknameDraft);
                            setEditingAccountId(null);
                          }}
                        >
                          <input
                            type="text"
                            value={nicknameDraft}
                            onChange={(e) => setNicknameDraft(e.target.value)}
                            placeholder={acc.name}
                            autoFocus
                            className="w-32 px-1.5 py-0.5 rounded bg-dark-bg border border-brand-blue text-[12px] text-dark-on-surface"
                          />
                          <button type="submit" className="text-[11px] text-profit cursor-pointer">Save</button>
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
                          <span>{acc.nickname ? `${acc.nickname} (${acc.name})` : acc.name}</span>
                          <span className="material-symbols-outlined text-[13px] text-dark-on-muted" aria-hidden="true">
                            edit
                          </span>
                        </button>
                      )}
                    </td>

                    <td className="px-3 py-2 font-mono text-[12px] text-dark-on-surface">
                      {pos ? pos.contractName : '-'}
                    </td>

                    <td
                      className={`px-3 py-2 font-mono text-[12px] ${
                        pos ? (pos.netPos > 0 ? 'text-profit' : 'text-loss') : 'text-dark-on-muted'
                      }`}
                    >
                      {pos ? (pos.netPos > 0 ? 'Long' : 'Short') : '-'}
                    </td>

                    <td className="px-3 py-2 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                      {fmtUsd(acc.cashBalance)}
                    </td>

                    <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                      {pos?.netPrice ? pos.netPrice.toFixed(2) : '-'}
                    </td>

                    <td
                      className={`px-3 py-2 font-mono text-[12px] text-right tabular-nums ${
                        acc.realizedPnL >= 0 ? 'text-profit' : 'text-loss'
                      }`}
                    >
                      {fmtUsd(acc.realizedPnL, true)}
                    </td>

                    <td className="px-3 py-2 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                      {pos ? Math.abs(pos.netPos) : '-'}
                    </td>

                    <td className="px-3 py-2">
                      {isLeader ? (
                        <span className="font-mono text-[12px] text-dark-on-muted">1x</span>
                      ) : (
                        <select
                          aria-label={`Ratio for ${acc.name}`}
                          value={followerCfg.ratio}
                          onChange={(e) => onChangeRatio(acc.id, Number(e.target.value))}
                          className="rounded bg-dark-surface border border-dark-border font-mono text-[12px] text-dark-on-surface py-0.5 px-2"
                        >
                          <option value={0.5}>0.5x</option>
                          <option value={1}>1x</option>
                          <option value={2}>2x</option>
                          <option value={3}>3x</option>
                        </select>
                      )}
                    </td>

                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={!pos || !state.connection.wsConnected}
                        onClick={() => onFlattenAccount(acc.id)}
                        className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface disabled:opacity-40 cursor-pointer"
                      >
                        Flatten
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* Table Footer */}
        <div className="px-4 py-1.5 bg-dark-surface border-t border-dark-border flex items-center justify-between text-[12px] text-dark-on-muted">
          <span>
            {state.accounts.length} account(s) ({followingCount} following)
          </span>
          <span>Click any account name to set a nickname</span>
        </div>
      </div>

      {/* Bottom Execution & Fill Feed */}
      <section aria-label="Execution Feed" className="flex-1 flex flex-col bg-dark-bg">
        <div className="px-6 py-2 bg-dark-surface border-b border-dark-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(['All', 'Open', 'Filled', 'Canceled', 'Rejected'] as FeedFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFeedFilter(tab)}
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
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-dark-surface border-b border-dark-border">
              <tr>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Order ID</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Account</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Contract</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Type</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Side</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Qty</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Price</th>
                <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-border">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-[12px] text-dark-on-muted">
                    No orders matching "{feedFilter}".
                  </td>
                </tr>
              ) : (
                filteredOrders.slice(0, 30).map((o) => (
                  <tr key={o.id} className="hover:bg-dark-surface-high">
                    <td className="px-4 py-1.5 font-mono text-[12px] text-dark-on-muted">{o.id}</td>
                    <td className="px-4 py-1.5 font-mono text-[12px] text-dark-on-surface">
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
                    <td className="px-4 py-1.5 text-right">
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Native <dialog> for Flatten All Confirmation */}
      <dialog
        ref={flattenDialogRef}
        aria-labelledby="flatten-modal-title"
        className="m-auto max-w-md w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="flatten-modal-title" className="font-headline text-[16px] font-semibold">
          Flatten All Open Positions?
        </h2>
        <p className="mt-2 text-[13px] text-dark-on-muted">
          This will liquidate all open Tradovate positions across Master and Follower accounts and pause following.
        </p>
        <form
          method="dialog"
          className="mt-4 flex justify-end gap-2"
          onSubmit={(e) => {
            const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            if (submitter?.value === 'confirm') {
              onFlattenAll();
            }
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
            Flatten All
          </button>
        </form>
      </dialog>

      {/* Native <dialog> for Change Leader */}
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

      {/* Native <dialog> for Manage Groups */}
      <dialog
        ref={groupDialogRef}
        aria-labelledby="group-modal-title"
        className="m-auto max-w-sm w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
      >
        <h2 id="group-modal-title" className="font-headline text-[16px] font-semibold">
          Create Sync Group
        </h2>
        <p className="mt-1 text-[12px] text-dark-on-muted">
          Groups let you save separate Leader / Follower pairings and ratios.
        </p>
        <form
          className="mt-3 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (newGroupName.trim()) {
              onCreateGroup(newGroupName.trim());
              setNewGroupName('');
              groupDialogRef.current?.close();
            }
          }}
        >
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="e.g. Scalping 2x"
            autoFocus
            className="px-3 py-1.5 rounded bg-dark-bg border border-dark-border text-[13px] text-dark-on-surface"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => groupDialogRef.current?.close()}
              className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 rounded bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue text-[12px] font-semibold cursor-pointer"
            >
              Create Group
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
