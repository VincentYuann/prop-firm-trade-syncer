import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CalendarItem } from '../types';
import { AlertBanner } from './ui/AlertBanner';
import { Checkbox } from './ui/Checkbox';
import { Popover, PopoverContent, PopoverTrigger } from './ui/Popover';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'NZD', 'CNY'] as const;
const IMPACTS = ['High', 'Medium', 'Low', 'Holiday'] as const;

function getDayKey(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDayHeading(isoDate: string): { label: string; isToday: boolean; isPast: boolean } {
  const d = new Date(isoDate);
  const todayKey = getDayKey(new Date().toISOString());
  const itemKey = getDayKey(isoDate);
  const isToday = itemKey === todayKey;
  const isPast = itemKey < todayKey;
  const label = d.toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
  return { label, isToday, isPast };
}

export function CalendarView() {
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCurrencies, setSelectedCurrencies] = useState<Set<string>>(() => new Set(['USD']));
  const [selectedImpacts, setSelectedImpacts] = useState<Set<string>>(() => new Set(['High', 'Medium', 'Holiday']));

  const loadCalendar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/calendar');
      if (!res.ok) {
        throw new Error(`Calendar request failed (${res.status})`);
      }
      const data = (await res.json()) as { items?: CalendarItem[] };
      setItems(data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load ForexFactory calendar.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  const toggleCurrency = (code: string) => {
    setSelectedCurrencies((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const toggleImpact = (impact: string) => {
    setSelectedImpacts((prev) => {
      const next = new Set(prev);
      if (next.has(impact)) next.delete(impact);
      else next.add(impact);
      return next;
    });
  };

  const selectedCurrencyList = Array.from(selectedCurrencies);
  const currencySummary =
    selectedCurrencies.size === 0 || selectedCurrencies.size === CURRENCIES.length
      ? 'All'
      : selectedCurrencyList.length <= 2
        ? selectedCurrencyList.join(', ')
        : `${selectedCurrencyList.slice(0, 2).join(', ')} +${selectedCurrencyList.length - 2}`;

  const impactSummary =
    selectedImpacts.size === 0 || selectedImpacts.size === IMPACTS.length
      ? 'All'
      : Array.from(selectedImpacts).join(', ');

  const groupedDays = useMemo(() => {
    const filtered = items
      .filter((item) => {
        const matchCurrency = selectedCurrencies.size === 0 || selectedCurrencies.has(item.country);
        const matchImpact = selectedImpacts.size === 0 || selectedImpacts.has(item.impact);
        return matchCurrency && matchImpact;
      })
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const groups = new Map<string, { firstDate: string; events: CalendarItem[] }>();
    for (const item of filtered) {
      const key = getDayKey(item.date);
      const existing = groups.get(key);
      if (existing) {
        existing.events.push(item);
      } else {
        groups.set(key, { firstDate: item.date, events: [item] });
      }
    }
    return Array.from(groups.entries());
  }, [items, selectedCurrencies, selectedImpacts]);

  const impactFolderColor = (impact: string) => {
    if (impact === 'High') return 'text-impact-high';
    if (impact === 'Medium') return 'text-impact-medium';
    if (impact === 'Low') return 'text-impact-low';
    return 'text-impact-holiday';
  };

  return (
    <div className="p-6 max-w-5xl flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.4px] font-semibold">Economic Calendar</h1>
          <p className="text-[13px] text-dark-on-muted">
            This week&apos;s ForexFactory releases grouped by day.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface cursor-pointer"
              >
                <span className="text-dark-on-muted">Currency:</span>
                <span className="font-mono">{currencySummary}</span>
                <span className="material-symbols-outlined text-[16px] text-dark-on-muted" aria-hidden="true">
                  expand_more
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-44 p-2 rounded-md flex flex-col gap-1">
              <label className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high text-[12px] font-semibold cursor-pointer border-b border-dark-border pb-1.5 mb-0.5">
                <Checkbox
                  checked={selectedCurrencies.size === 0}
                  onCheckedChange={() => setSelectedCurrencies(new Set())}
                />
                <span>All Currencies</span>
              </label>
              {CURRENCIES.map((code) => (
                <label
                  key={code}
                  className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high font-mono text-[12px] cursor-pointer"
                >
                  <Checkbox
                    checked={selectedCurrencies.has(code)}
                    onCheckedChange={() => toggleCurrency(code)}
                  />
                  <span>{code}</span>
                </label>
              ))}
            </PopoverContent>
          </Popover>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface cursor-pointer"
              >
                <span className="text-dark-on-muted">Impact:</span>
                <span>{impactSummary}</span>
                <span className="material-symbols-outlined text-[16px] text-dark-on-muted" aria-hidden="true">
                  expand_more
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-44 p-2 rounded-md flex flex-col gap-1">
              <label className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high text-[12px] font-semibold cursor-pointer border-b border-dark-border pb-1.5 mb-0.5">
                <Checkbox
                  checked={selectedImpacts.size === 0}
                  onCheckedChange={() => setSelectedImpacts(new Set())}
                />
                <span>All Impacts</span>
              </label>
              {IMPACTS.map((imp) => (
                <label
                  key={imp}
                  className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high text-[12px] cursor-pointer"
                >
                  <Checkbox
                    checked={selectedImpacts.has(imp)}
                    onCheckedChange={() => toggleImpact(imp)}
                  />
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-dark-on-surface">
                    <span
                      className={`material-symbols-outlined text-[16px] ${impactFolderColor(imp)}`}
                      style={{ fontVariationSettings: "'FILL' 1" }}
                      aria-hidden="true"
                    >
                      folder
                    </span>
                    <span>{imp}</span>
                  </span>
                </label>
              ))}
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {error && (
        <AlertBanner actionLabel="Retry" onAction={() => void loadCalendar()}>
          {error}
        </AlertBanner>
      )}

      {loading ? (
        <div className="p-8 rounded-md bg-dark-surface border border-dark-border text-center text-[13px] text-dark-on-muted">
          Loading this week&apos;s ForexFactory calendar...
        </div>
      ) : groupedDays.length === 0 ? (
        <div className="p-8 rounded-md bg-dark-surface border border-dark-border text-center text-[13px] text-dark-on-muted">
          {error ? 'Calendar data unavailable.' : 'No releases match your selected currencies and impact levels.'}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {groupedDays.map(([dayKey, group]) => {
            const { label, isToday, isPast } = formatDayHeading(group.firstDate);
            return (
              <section
                key={dayKey}
                aria-label={label}
                className={`rounded-md border overflow-hidden ${
                  isToday
                    ? 'border-brand-blue/60 bg-dark-surface'
                    : isPast
                      ? 'border-dark-border bg-dark-surface/60'
                      : 'border-dark-border bg-dark-surface'
                }`}
              >
                <div
                  className={`px-4 py-2 border-b flex items-center justify-between gap-2 ${
                    isToday
                      ? 'bg-brand-blue/15 border-brand-blue/40'
                      : 'bg-dark-surface-high border-dark-border'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <h2
                      className={`font-headline text-[15px] leading-[22px] font-semibold ${
                        isPast ? 'text-dark-on-muted' : 'text-dark-on-surface'
                      }`}
                    >
                      {label}
                    </h2>
                    {isToday && (
                      <span className="px-2 py-0.5 rounded-full bg-brand-blue text-on-brand-blue text-[11px] font-semibold">
                        Today
                      </span>
                    )}
                    {isPast && <span className="text-[11px] text-dark-on-muted">Completed</span>}
                  </div>
                  <span className="font-mono text-[12px] text-dark-on-muted">
                    {group.events.length} event{group.events.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] table-fixed text-left border-collapse">
                    <colgroup>
                      <col className="w-28" />
                      <col className="w-24" />
                      <col className="w-28" />
                      <col />
                      <col className="w-28" />
                      <col className="w-28" />
                    </colgroup>
                    <thead className="border-b border-dark-border bg-dark-bg/60">
                      <tr>
                        <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Time</th>
                        <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Currency</th>
                        <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Impact</th>
                        <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted">Event</th>
                        <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Forecast</th>
                        <th scope="col" className="px-4 py-1.5 text-[12px] font-semibold text-dark-on-muted text-right">Previous</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-dark-border bg-dark-bg">
                      {group.events.map((item, idx) => (
                        <tr key={`${item.date}-${item.title}-${idx}`} className="hover:bg-dark-surface-high">
                          <td className="px-4 py-2 font-mono text-[12px] text-dark-on-muted tabular-nums whitespace-nowrap">
                            {new Date(item.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="px-4 py-2 font-mono text-[12px] text-dark-on-surface">{item.country}</td>
                          <td className="px-4 py-2">
                            <span
                              className={`material-symbols-outlined text-[18px] ${impactFolderColor(item.impact)}`}
                              style={{ fontVariationSettings: "'FILL' 1" }}
                              title={item.impact}
                              aria-label={item.impact}
                            >
                              folder
                            </span>
                          </td>
                          <td className="px-4 py-2 text-[13px] text-dark-on-surface">{item.title}</td>
                          <td className="px-4 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                            {item.forecast || '-'}
                          </td>
                          <td className="px-4 py-2 font-mono text-[12px] text-dark-on-muted text-right tabular-nums">
                            {item.previous || '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
