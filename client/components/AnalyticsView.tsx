import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AccountView, AnalyticsResponse } from '../types';
import { fmtUsd } from '../utils/format';
import { AlertBanner } from './ui/AlertBanner';
import { Button } from './ui/Button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/Select';

interface AnalyticsViewProps {
  accounts: AccountView[];
  hasConnections: boolean;
}

type DateRangePreset = 'all' | 'today' | '7d' | '30d' | 'month';

const DATE_RANGE_PRESETS = new Set<string>(['all', 'today', '7d', '30d', 'month']);

function isDateRangePreset(value: string): value is DateRangePreset {
  return DATE_RANGE_PRESETS.has(value);
}

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getDateRangeBounds(preset: DateRangePreset): { from: string | null; to: string | null } {
  if (preset === 'all') return { from: null, to: null };
  const now = new Date();
  const to = toLocalDateStr(now);
  if (preset === 'today') return { from: to, to };
  if (preset === '7d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { from: toLocalDateStr(d), to };
  }
  if (preset === '30d') {
    const d = new Date(now);
    d.setDate(d.getDate() - 29);
    return { from: toLocalDateStr(d), to };
  }
  // 'month'
  const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  return { from: firstOfMonth, to };
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function EquityCurveChart({ series }: { series: AnalyticsResponse['dailySeries'] }) {
  const width = 640;
  const height = 210;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const points = useMemo(() => {
    if (series.length === 0) return [];
    return series;
  }, [series]);

  if (points.length === 0) {
    return (
      <div className="h-[210px] flex items-center justify-center text-[12px] text-dark-on-muted">
        No closed trades or daily P&amp;L snapshots in this range yet.
      </div>
    );
  }

  const values = points.map((p) => p.cumulativePnl);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = maxVal - minVal || 100;

  const xFor = (idx: number) =>
    points.length === 1 ? padL + innerW / 2 : padL + (idx / (points.length - 1)) * innerW;
  const yFor = (val: number) => padT + ((maxVal - val) / span) * innerH;

  const zeroY = yFor(0);
  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xFor(idx).toFixed(1)} ${yFor(p.cumulativePnl).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${xFor(points.length - 1).toFixed(1)} ${zeroY.toFixed(1)} L ${xFor(0).toFixed(1)} ${zeroY.toFixed(1)} Z`;

  const lastVal = points[points.length - 1].cumulativePnl;
  const strokeColor = lastVal >= 0 ? 'var(--color-profit)' : 'var(--color-loss)';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-[210px] overflow-visible"
      role="img"
      aria-label="Cumulative net P&L equity curve"
    >
      <defs>
        <linearGradient id="equityAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* Zero baseline */}
      <line
        x1={padL}
        x2={width - padR}
        y1={zeroY}
        y2={zeroY}
        stroke="var(--color-dark-border)"
        strokeDasharray="4 4"
        strokeWidth="1"
      />

      {/* Y-axis min / max labels */}
      <text
        x={padL - 8}
        y={padT + 4}
        textAnchor="end"
        className="fill-dark-on-muted font-mono text-[11px]"
      >
        {fmtUsd(maxVal)}
      </text>
      <text
        x={padL - 8}
        y={zeroY + 4}
        textAnchor="end"
        className="fill-dark-on-muted font-mono text-[11px]"
      >
        $0
      </text>
      {minVal < 0 && (
        <text
          x={padL - 8}
          y={height - padB}
          textAnchor="end"
          className="fill-dark-on-muted font-mono text-[11px]"
        >
          {fmtUsd(minVal)}
        </text>
      )}

      {points.length > 1 && <path d={areaPath} fill="url(#equityAreaGrad)" />}
      {points.length > 1 && (
        <path d={linePath} fill="none" stroke={strokeColor} strokeWidth="2" strokeLinejoin="round" />
      )}

      {points.map((p, idx) => (
        <circle
          key={p.date}
          cx={xFor(idx)}
          cy={yFor(p.cumulativePnl)}
          r={points.length <= 15 ? 3.5 : 2.5}
          fill={p.netPnl >= 0 ? 'var(--color-profit)' : 'var(--color-loss)'}
        >
          <title>{`${p.date}: ${fmtUsd(p.netPnl, { showPlus: true })} (Cum: ${fmtUsd(p.cumulativePnl, { showPlus: true })})`}</title>
        </circle>
      ))}

      {/* X-axis start/end labels */}
      <text x={padL} y={height - 6} textAnchor="start" className="fill-dark-on-muted font-mono text-[11px]">
        {points[0].date}
      </text>
      {points.length > 1 && (
        <text
          x={width - padR}
          y={height - 6}
          textAnchor="end"
          className="fill-dark-on-muted font-mono text-[11px]"
        >
          {points[points.length - 1].date}
        </text>
      )}
    </svg>
  );
}

export function AnalyticsView({ accounts, hasConnections }: AnalyticsViewProps) {
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<DateRangePreset>('all');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (accountFilter !== 'all') params.set('accountId', accountFilter);
      const { from, to } = getDateRangeBounds(dateRange);
      if (from) params.set('from', from);
      if (to) params.set('to', to);

      const res = await fetch(`/api/analytics?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as AnalyticsResponse;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [accountFilter, dateRange]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleSyncTradovate = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/analytics/sync', { method: 'POST' });
      const json = (await res.json()) as {
        error?: string;
        syncResult?: {
          syncedConnections: number;
          addedFills: number;
          addedTrades: number;
          addedLogs: number;
          warnings: string[];
        };
      };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      const sr = json.syncResult;
      if (sr) {
        const warnText = sr.warnings.length > 0 ? ` (${sr.warnings.length} warning(s))` : '';
        setNotice(
          `Synced ${sr.syncedConnections} connection(s): +${sr.addedTrades} trade(s), +${sr.addedFills} fill(s), +${sr.addedLogs} balance log(s)${warnText}.`,
        );
      }
      await loadAnalytics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync Tradovate history.');
    } finally {
      setSyncing(false);
    }
  };

  const handleConsistencyChange = async (pctStr: string) => {
    const pct = Number(pctStr);
    if (!Number.isFinite(pct)) return;
    try {
      const res = await fetch('/api/analytics/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consistencyTargetPct: pct }),
      });
      if (res.ok) {
        await loadAnalytics();
      }
    } catch {
      // Ignore transient config error
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await fetch('/api/analytics/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      const json = (await res.json()) as {
        error?: string;
        importResult?: { importedTrades: number; importedSnapshots: number };
      };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setNotice(
        `Imported backup: +${json.importResult?.importedTrades ?? 0} trade(s), +${json.importResult?.importedSnapshots ?? 0} daily snapshot(s).`,
      );
      await loadAnalytics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import analytics backup.');
    }
  };

  const kpis = data?.kpis;
  const dailyReversed = useMemo(() => [...(data?.dailySeries ?? [])].reverse(), [data?.dailySeries]);

  return (
    <div className="p-6 max-w-6xl flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.4px] font-semibold">
            Analytics &amp; Performance
          </h1>
          <p className="text-[13px] text-dark-on-muted">
            Persistent local trade journal, prop-firm consistency tracking, and Tradovate history backup.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={accountFilter} onValueChange={setAccountFilter}>
            <SelectTrigger className="w-44 h-8 text-[12px]" aria-label="Filter by account">
              <SelectValue placeholder="All Accounts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Accounts</SelectItem>
              {accounts.map((acc) => (
                <SelectItem key={acc.id} value={String(acc.id)}>
                  {acc.nickname || acc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={dateRange}
            onValueChange={(v) => {
              if (isDateRangePreset(v)) setDateRange(v);
            }}
          >
            <SelectTrigger className="w-36 h-8 text-[12px]" aria-label="Filter by date range">
              <SelectValue placeholder="All Stored" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Stored</SelectItem>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="7d">Last 7 Days</SelectItem>
              <SelectItem value="30d">Last 30 Days</SelectItem>
              <SelectItem value="month">This Month</SelectItem>
            </SelectContent>
          </Select>

          <Button
            variant="primary"
            size="md"
            disabled={!hasConnections || syncing}
            aria-busy={syncing}
            onClick={() => void handleSyncTradovate()}
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              sync
            </span>
            <span>{syncing ? 'Syncing...' : 'Sync Tradovate'}</span>
          </Button>

          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              window.location.href = '/api/analytics/export';
            }}
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              download
            </span>
            <span>Export</span>
          </Button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
          <Button variant="secondary" size="md" onClick={() => fileInputRef.current?.click()}>
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              upload
            </span>
            <span>Import</span>
          </Button>
        </div>
      </div>

      {error && (
        <AlertBanner actionLabel="Dismiss" onAction={() => setError(null)}>
          {error}
        </AlertBanner>
      )}

      {notice && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-md bg-profit-bg/40 border border-profit/40 flex items-center justify-between gap-3 text-[12px] text-on-profit-bg"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[12px] font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="p-8 rounded-md bg-dark-surface border border-dark-border text-center text-[13px] text-dark-on-muted">
          Loading stored analytics...
        </div>
      ) : kpis ? (
        <>
          {/* KPI Strip */}
          <section
            aria-label="Key performance metrics"
            className="rounded-md bg-dark-surface border border-dark-border grid grid-cols-2 lg:grid-cols-6 divide-y lg:divide-y-0 lg:divide-x divide-dark-border"
          >
            <div className="p-4 flex flex-col gap-1">
              <span className="text-[12px] text-dark-on-muted">Net Realized P&amp;L</span>
              <span
                className={`font-mono text-[18px] font-semibold tabular-nums ${
                  kpis.netPnl >= 0 ? 'text-profit' : 'text-loss'
                }`}
              >
                {fmtUsd(kpis.netPnl, { showPlus: true })}
              </span>
              <span className="font-mono text-[11px] text-dark-on-muted tabular-nums">
                Fees: {fmtUsd(kpis.totalFees)}
              </span>
            </div>

            <div className="p-4 flex flex-col gap-1">
              <span className="text-[12px] text-dark-on-muted">Trade Win Rate</span>
              <span className="font-mono text-[18px] font-semibold text-dark-on-surface tabular-nums">
                {kpis.winRate.toFixed(1)}%
              </span>
              <span className="font-mono text-[11px] text-dark-on-muted tabular-nums">
                {kpis.winningTrades}W / {kpis.losingTrades}L ({kpis.totalTrades})
              </span>
            </div>

            <div className="p-4 flex flex-col gap-1">
              <span className="text-[12px] text-dark-on-muted">Profit Factor</span>
              <span className="font-mono text-[18px] font-semibold text-dark-on-surface tabular-nums">
                {kpis.profitFactor === null ? '∞' : kpis.profitFactor.toFixed(2)}
              </span>
              <span className="font-mono text-[11px] text-dark-on-muted tabular-nums">
                Day Win: {kpis.dayWinRate.toFixed(0)}% ({kpis.winningDays}/{kpis.tradingDays}d)
              </span>
            </div>

            <div className="p-4 flex flex-col gap-1">
              <span className="text-[12px] text-dark-on-muted">Avg Win / Loss</span>
              <span className="font-mono text-[18px] font-semibold text-dark-on-surface tabular-nums">
                {fmtUsd(kpis.expectancy, { showPlus: true })}
              </span>
              <span className="font-mono text-[11px] text-dark-on-muted tabular-nums">
                +{fmtUsd(kpis.avgWin)} / -{fmtUsd(kpis.avgLoss)}
              </span>
            </div>

            <div className="p-4 flex flex-col gap-1">
              <span className="text-[12px] text-dark-on-muted">Max Drawdown</span>
              <span className="font-mono text-[18px] font-semibold text-loss tabular-nums">
                -{fmtUsd(kpis.maxDrawdown)}
              </span>
              <span className="font-mono text-[11px] text-dark-on-muted tabular-nums">
                Best day: {fmtUsd(kpis.bestDayPnl, { showPlus: true })}
              </span>
            </div>

            <div className="p-4 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[12px] text-dark-on-muted">Consistency</span>
                <select
                  aria-label="Consistency rule threshold"
                  value={String(kpis.consistencyTargetPct)}
                  onChange={(e) => void handleConsistencyChange(e.target.value)}
                  className="bg-dark-bg border border-dark-border rounded px-1.5 py-0.5 font-mono text-[11px] text-dark-on-surface cursor-pointer"
                >
                  <option value="30">30%</option>
                  <option value="40">40%</option>
                  <option value="50">50%</option>
                </select>
              </div>
              <span
                className={`font-mono text-[18px] font-semibold tabular-nums ${
                  kpis.consistencyPass ? 'text-profit' : 'text-master-gold'
                }`}
              >
                {kpis.consistencyPct === null ? '—' : `${kpis.consistencyPct.toFixed(1)}%`}
              </span>
              <span className="text-[11px] text-dark-on-muted">
                {kpis.consistencyPass
                  ? `Pass (≤ ${kpis.consistencyTargetPct}% rule)`
                  : `Need +${fmtUsd(kpis.additionalProfitNeeded)}`}
              </span>
            </div>
          </section>

          {/* Equity Curve + Instrument Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <section className="lg:col-span-2 rounded-md bg-dark-surface border border-dark-border p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-headline text-[15px] font-semibold">Cumulative Net P&amp;L</h2>
                  <p className="text-[12px] text-dark-on-muted">
                    Daily realized equity curve across stored sessions.
                  </p>
                </div>
                <span className="font-mono text-[12px] text-dark-on-muted tabular-nums">
                  {kpis.totalContracts} contract(s)
                </span>
              </div>
              <EquityCurveChart series={data.dailySeries} />
            </section>

            <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-dark-border">
                <h2 className="font-headline text-[15px] font-semibold">By Instrument</h2>
              </div>
              <div className="flex-1 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-dark-surface-high border-b border-dark-border">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Symbol</th>
                      <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Trades</th>
                      <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Win %</th>
                      <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dark-border">
                    {data.byInstrument.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-[12px] text-dark-on-muted">
                          No instrument data yet.
                        </td>
                      </tr>
                    ) : (
                      data.byInstrument.map((row) => (
                        <tr key={row.symbol} className="hover:bg-dark-surface-high">
                          <td className="px-4 py-2 text-[12px] font-semibold text-dark-on-surface">{row.symbol}</td>
                          <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                            {row.trades}
                          </td>
                          <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                            {row.winRate.toFixed(0)}%
                          </td>
                          <td
                            className={`px-4 py-2 font-mono text-[12px] font-semibold text-right tabular-nums ${
                              row.netPnl >= 0 ? 'text-profit' : 'text-loss'
                            }`}
                          >
                            {fmtUsd(row.netPnl, { showPlus: true })}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Daily P&L Breakdown */}
          <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
            <div className="px-4 py-3 border-b border-dark-border flex items-center justify-between gap-2">
              <h2 className="font-headline text-[15px] font-semibold">Daily P&amp;L Breakdown</h2>
              <span className="font-mono text-[12px] text-dark-on-muted tabular-nums">
                {dailyReversed.length} day(s)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left border-collapse">
                <thead className="bg-dark-surface-high border-b border-dark-border">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Date</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Trades</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">W / L</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Gross P&amp;L</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Fees</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Net P&amp;L</th>
                    <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Cumulative</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dark-border">
                  {dailyReversed.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-[12px] text-dark-on-muted">
                        No daily sessions recorded yet. Click <strong>Sync Tradovate</strong> or trade while TradeSync is running.
                      </td>
                    </tr>
                  ) : (
                    dailyReversed.map((day) => (
                      <tr key={day.date} className="hover:bg-dark-surface-high">
                        <td className="px-4 py-2 font-mono text-[12px] text-dark-on-surface tabular-nums">
                          {day.date}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {day.tradesCount}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {day.wins} / {day.losses}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                          {fmtUsd(day.grossPnl, { showPlus: true })}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {fmtUsd(day.fees)}
                        </td>
                        <td
                          className={`px-3 py-2 font-mono text-[12px] font-semibold text-right tabular-nums ${
                            day.netPnl >= 0 ? 'text-profit' : 'text-loss'
                          }`}
                        >
                          {fmtUsd(day.netPnl, { showPlus: true })}
                        </td>
                        <td
                          className={`px-4 py-2 font-mono text-[12px] text-right tabular-nums ${
                            day.cumulativePnl >= 0 ? 'text-dark-on-surface' : 'text-loss'
                          }`}
                        >
                          {fmtUsd(day.cumulativePnl, { showPlus: true })}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Round-Turn Trades Table */}
          <section className="rounded-md bg-dark-surface border border-dark-border overflow-hidden">
            <div className="px-4 py-3 border-b border-dark-border flex items-center justify-between gap-2">
              <h2 className="font-headline text-[15px] font-semibold">Round-Turn Trades</h2>
              <span className="font-mono text-[12px] text-dark-on-muted tabular-nums">
                {data.trades.length} trade(s)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left border-collapse">
                <thead className="bg-dark-surface-high border-b border-dark-border">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Exit Time</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Account</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Symbol</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted">Side</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Qty</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Entry</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Exit</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Duration</th>
                    <th scope="col" className="px-3 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Fees</th>
                    <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dark-border">
                  {data.trades.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-[12px] text-dark-on-muted">
                        No matched round-turn trades stored yet.
                      </td>
                    </tr>
                  ) : (
                    data.trades.slice(0, 100).map((t) => (
                      <tr key={t.id} className="hover:bg-dark-surface-high">
                        <td className="px-4 py-2 font-mono text-[12px] text-dark-on-muted tabular-nums whitespace-nowrap">
                          {new Date(t.exitTime).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="px-3 py-2 text-[12px] text-dark-on-surface truncate max-w-[160px]">
                          {t.accountName}
                        </td>
                        <td className="px-3 py-2 text-[12px] font-semibold text-dark-on-surface">{t.symbol}</td>
                        <td
                          className={`px-3 py-2 text-[12px] font-semibold ${
                            t.side === 'Long' ? 'text-profit' : 'text-loss'
                          }`}
                        >
                          {t.side}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-surface text-right tabular-nums">
                          {t.qty}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {t.entryPrice.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {t.exitPrice.toFixed(2)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {formatDuration(t.durationSec)}
                        </td>
                        <td className="px-3 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                          {fmtUsd(t.fees)}
                        </td>
                        <td
                          className={`px-4 py-2 font-mono text-[12px] font-semibold text-right tabular-nums ${
                            t.netPnl >= 0 ? 'text-profit' : 'text-loss'
                          }`}
                        >
                          {fmtUsd(t.netPnl, { showPlus: true })}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Tradovate API Limitations & Backup Info */}
          <div className="px-4 py-3 rounded-md bg-dark-surface border border-dark-border text-[12px] text-dark-on-muted flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Local Backup &amp; API Scope:</strong> Tradovate&apos;s REST API has no date-range query params and caps list responses (1k–4k entities), so TradeSync persists live fills &amp; round-turns in <code className="font-mono text-dark-on-surface">.analytics.json</code> and syncs via <code className="font-mono text-dark-on-surface">/fillPair/list</code>, <code className="font-mono text-dark-on-surface">/fill/list</code>, <code className="font-mono text-dark-on-surface">/fillFee/list</code>, and <code className="font-mono text-dark-on-surface">/cashBalanceLog/deps</code>.
            </span>
            <span className="font-mono text-[11px] tabular-nums shrink-0">
              {data.syncMeta.lastSyncedAt
                ? `Last sync: ${new Date(data.syncMeta.lastSyncedAt).toLocaleString()}`
                : 'Not manually synced yet'}
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
