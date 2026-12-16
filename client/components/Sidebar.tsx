import type { NavTab } from '../types';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  wsConnected: boolean;
  env: 'demo' | 'live' | null;
  sessionLocked: boolean;
}

export function Sidebar({ activeTab, onSelectTab, wsConnected, env, sessionLocked }: SidebarProps) {
  const navBtnClass = (tab: NavTab) =>
    `w-full flex items-center gap-2 px-2 py-2 rounded text-[12px] font-semibold tracking-[0.1px] transition-colors text-left cursor-pointer ${
      activeTab === tab
        ? 'bg-dark-surface-high text-dark-on-surface'
        : 'text-dark-on-muted hover:text-dark-on-surface hover:bg-dark-surface-high'
    }`;

  return (
    <aside className="w-[196px] shrink-0 bg-dark-sidebar border-r border-dark-border min-h-screen flex flex-col justify-between">
      <div className="flex flex-col">
        {/* Brand Header */}
        <div className="h-12 px-4 flex items-center gap-2 border-b border-dark-border">
          <div className="w-7 h-7 rounded bg-brand-blue text-on-brand-blue flex items-center justify-center">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">sync_alt</span>
          </div>
          <span className="font-headline text-[15px] font-semibold text-dark-on-surface">SyncDesk</span>
        </div>

        {/* Primary Nav */}
        <nav aria-label="Sidebar" className="p-2 flex flex-col gap-1">
          <button type="button" className={navBtnClass('cockpit')} onClick={() => onSelectTab('cockpit')}>
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'cockpit' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              speed
            </span>
            <span>Cockpit</span>
          </button>

          <button type="button" className={navBtnClass('connections')} onClick={() => onSelectTab('connections')}>
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'connections' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              cable
            </span>
            <span>Connections</span>
          </button>

          <button type="button" className={navBtnClass('risk')} onClick={() => onSelectTab('risk')}>
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'risk' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              verified_user
            </span>
            <span className="flex-1">Risk Management</span>
            {sessionLocked && <span className="w-2 h-2 rounded-full bg-loss" title="Session Locked" />}
          </button>

          <button type="button" className={navBtnClass('calendar')} onClick={() => onSelectTab('calendar')}>
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'calendar' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              calendar_month
            </span>
            <span>Economic Calendar</span>
          </button>

          <div className="my-2 border-t border-dark-border" />

          <button
            type="button"
            disabled
            title="Coming soon"
            className="w-full flex items-center justify-between px-2 py-2 rounded text-[12px] font-semibold text-dark-on-muted/50 cursor-not-allowed text-left"
          >
            <span className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">menu_book</span>
              <span>Journaling</span>
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-dark-surface-high border border-dark-border">Soon</span>
          </button>
        </nav>
      </div>

      {/* Bottom Connection Status */}
      <div className="p-4 border-t border-dark-border flex items-center justify-between">
        <span
          className={`inline-flex items-center gap-1.5 font-mono text-[12px] ${
            wsConnected ? 'text-profit' : 'text-dark-on-muted'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-profit' : 'bg-dark-on-muted'}`}
            aria-hidden="true"
          />
          {wsConnected ? `Tradovate ${env === 'live' ? 'Live' : 'Demo'}` : 'Disconnected'}
        </span>
      </div>
    </aside>
  );
}
