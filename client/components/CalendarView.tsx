import { useEffect, useState } from 'react';
import type { CalendarItem } from '../types';

export function CalendarView() {
  const [items, setItems] = useState<CalendarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [impactFilter, setImpactFilter] = useState<string>('High');
  const [currencyFilter, setCurrencyFilter] = useState<string>('USD');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/calendar')
      .then((r) => r.json())
      .then((data: { items?: CalendarItem[] }) => {
        if (!cancelled) {
          setItems(data.items ?? []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = items.filter((item) => {
    const matchImpact = impactFilter === 'All' || item.impact === impactFilter;
    const matchCurrency = currencyFilter === 'All' || item.country === currencyFilter;
    return matchImpact && matchCurrency;
  });

  const impactColor = (impact: string) => {
    if (impact === 'High') return 'bg-flatten-red/20 text-loss border-loss/40';
    if (impact === 'Medium') return 'bg-master-gold/15 text-master-gold border-master-gold/40';
    return 'bg-dark-surface-high text-dark-on-muted border-dark-border';
  };

  return (
    <div className="p-6 max-w-5xl flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-[18px] font-semibold">Economic Calendar (ForexFactory)</h2>
          <p className="text-[13px] text-dark-on-muted">
            This week&apos;s scheduled macro releases to watch before leaving automated copying running.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter by currency"
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
            className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border font-mono text-[12px]"
          >
            <option value="USD">USD</option>
            <option value="All">All Currencies</option>
            <option value="EUR">EUR</option>
            <option value="GBP">GBP</option>
            <option value="JPY">JPY</option>
          </select>

          <select
            aria-label="Filter by impact"
            value={impactFilter}
            onChange={(e) => setImpactFilter(e.target.value)}
            className="px-2.5 py-1 rounded bg-dark-surface border border-dark-border font-mono text-[12px]"
          >
            <option value="High">High Impact</option>
            <option value="Medium">Medium Impact</option>
            <option value="All">All Impacts</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto rounded-md border border-dark-border bg-dark-surface">
        <table className="w-full text-left border-collapse">
          <thead className="border-b border-dark-border">
            <tr>
              <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Time</th>
              <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Currency</th>
              <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Impact</th>
              <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted">Event</th>
              <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Forecast</th>
              <th scope="col" className="px-4 py-2 text-[12px] font-semibold text-dark-on-muted text-right">Previous</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-dark-border bg-dark-bg">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[13px] text-dark-on-muted">
                  Loading ForexFactory calendar...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[13px] text-dark-on-muted">
                  No matching events found (or offline).
                </td>
              </tr>
            ) : (
              filtered.map((item, idx) => (
                <tr key={`${item.date}-${item.title}-${idx}`} className="hover:bg-dark-surface-high">
                  <td className="px-4 py-2 font-mono text-[12px] text-dark-on-muted tabular-nums">
                    {new Date(item.date).toLocaleString([], {
                      weekday: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-4 py-2 font-mono text-[12px] text-dark-on-surface">{item.country}</td>
                  <td className="px-4 py-2">
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${impactColor(item.impact)}`}>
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
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
