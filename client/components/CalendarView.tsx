import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarItem } from '../types';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'NZD', 'CNY'] as const;
const IMPACTS = ['High', 'Medium', 'Low'] as const;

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
  const [selectedImpacts, setSelectedImpacts] = useState<Set<string>>(() => new Set(['High', 'Medium']));
  const [openMenu, setOpenMenu] = useState<'currency' | 'impact' | null>(null);

  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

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

  const currencySummary =
    selectedCurrencies.size === 0 || selectedCurrencies.size === CURRENCIES.length
      ? 'All'
      : Array.from(selectedCurrencies).join(', ');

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

  const impactStyle = (impact: string) => {
    if (impact === 'High') return 'bg-flatten-red/20 text-loss border-loss/40';
    if (impact === 'Medium') return 'bg-master-gold/15 text-master-gold border-master-gold/40';
    return 'bg-dark-surface-high text-dark-on-muted border-dark-border';
  };

  return (
    <div className="p-6 max-w-5xl flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-[18px] font-semibold">Economic Calendar</h2>
          <p className="text-[13px] text-dark-on-muted">
            This week&apos;s ForexFactory releases grouped by day.
          </p>
        </div>

        {/* Multi-Select Checkbox Dropdowns */}
        <div ref={menuContainerRef} className="flex flex-wrap items-center gap-2">
          {/* Currency Dropdown */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={openMenu === 'currency'}
              onClick={() => setOpenMenu((m) => (m === 'currency' ? null : 'currency'))}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface cursor-pointer"
            >
              <span className="text-dark-on-muted">Currency:</span>
              <span className="font-mono">{currencySummary}</span>
              <span className="material-symbols-outlined text-[16px] text-dark-on-muted" aria-hidden="true">
                expand_more
              </span>
            </button>

            {openMenu === 'currency' && (
              <div className="absolute right-0 mt-1 w-44 p-2 rounded-md bg-dark-surface border border-dark-border shadow-xl z-20 flex flex-col gap-1">
                <label className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high text-[12px] font-semibold cursor-pointer border-b border-dark-border pb-1.5 mb-0.5">
                  <input
                    type="checkbox"
                    checked={selectedCurrencies.size === 0}
                    onChange={() => setSelectedCurrencies(new Set())}
                    className="w-3.5 h-3.5 accent-brand-blue"
                  />
                  <span>All Currencies</span>
                </label>
                {CURRENCIES.map((code) => (
                  <label
                    key={code}
                    className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high font-mono text-[12px] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedCurrencies.has(code)}
                      onChange={() => toggleCurrency(code)}
                      className="w-3.5 h-3.5 accent-brand-blue"
                    />
                    <span>{code}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Impact Dropdown */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="true"
              aria-expanded={openMenu === 'impact'}
              onClick={() => setOpenMenu((m) => (m === 'impact' ? null : 'impact'))}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-dark-surface border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-surface cursor-pointer"
            >
              <span className="text-dark-on-muted">Impact:</span>
              <span>{impactSummary}</span>
              <span className="material-symbols-outlined text-[16px] text-dark-on-muted" aria-hidden="true">
                expand_more
              </span>
            </button>

            {openMenu === 'impact' && (
              <div className="absolute right-0 mt-1 w-44 p-2 rounded-md bg-dark-surface border border-dark-border shadow-xl z-20 flex flex-col gap-1">
                <label className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high text-[12px] font-semibold cursor-pointer border-b border-dark-border pb-1.5 mb-0.5">
                  <input
                    type="checkbox"
                    checked={selectedImpacts.size === 0}
                    onChange={() => setSelectedImpacts(new Set())}
                    className="w-3.5 h-3.5 accent-brand-blue"
                  />
                  <span>All Impacts</span>
                </label>
                {IMPACTS.map((imp) => (
                  <label
                    key={imp}
                    className="flex items-center gap-2 px-2 py-1 rounded hover:bg-dark-surface-high text-[12px] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedImpacts.has(imp)}
                      onChange={() => toggleImpact(imp)}
                      className="w-3.5 h-3.5 accent-brand-blue"
                    />
                    <span className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold ${impactStyle(imp)}`}>
                      {imp}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-md bg-flatten-red/15 border border-loss/40 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="text-[13px] text-loss">{error}</span>
          <button
            type="button"
            onClick={() => void loadCalendar()}
            className="px-3 py-1 rounded bg-flatten-red hover:bg-flatten-red-hover text-on-flatten-red text-[12px] font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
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
                      ? 'border-dark-border bg-dark-surface/60 opacity-75'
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
                    <h3 className="font-headline text-[13px] font-semibold text-dark-on-surface">{label}</h3>
                    {isToday && (
                      <span className="px-2 py-0.5 rounded-full bg-brand-blue text-on-brand-blue text-[10px] font-semibold">
                        Today
                      </span>
                    )}
                    {isPast && <span className="text-[11px] text-dark-on-muted">Completed</span>}
                  </div>
                  <span className="font-mono text-[11px] text-dark-on-muted">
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
                            <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${impactStyle(item.impact)}`}>
                              {item.impact}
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
