import type { NavTab } from '../types';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  wsConnected: boolean;
  env: 'demo' | 'live' | null;
  sessionLocked: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  wsConnected,
  env,
  sessionLocked,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const navBtnClass = (tab: NavTab) =>
    `w-full flex items-center gap-2 px-2 py-2 rounded text-[12px] font-semibold tracking-[0.1px] transition-colors text-left cursor-pointer ${
      activeTab === tab
        ? 'bg-dark-surface-high text-dark-on-surface'
        : 'text-dark-on-muted hover:text-dark-on-surface hover:bg-dark-surface-high'
    }`;

  const sidebarContent = (
    <aside
      aria-label="Primary Sidebar"
      className="w-[196px] shrink-0 bg-dark-sidebar border-r border-dark-border h-full flex flex-col justify-between"
    >
      <div className="flex flex-col">
        {/* Brand Header */}
        <div className="h-12 px-4 flex items-center justify-between gap-2 border-b border-dark-border">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded bg-brand-blue text-on-brand-blue flex items-center justify-center">
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">sync_alt</span>
            </div>
            <span className="font-headline text-[15px] font-semibold text-dark-on-surface">SyncDesk</span>
          </div>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="md:hidden w-7 h-7 rounded flex items-center justify-center text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
            </button>
          )}
        </div>

        {/* Primary Nav */}
        <nav aria-label="Main navigation" className="p-2 flex flex-col gap-1">
          <button
            type="button"
            className={navBtnClass('cockpit')}
            aria-current={activeTab === 'cockpit' ? 'page' : undefined}
            onClick={() => onSelectTab('cockpit')}
          >
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'cockpit' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              speed
            </span>
            <span>Cockpit</span>
          </button>

          <button
            type="button"
            className={navBtnClass('connections')}
            aria-current={activeTab === 'connections' ? 'page' : undefined}
            onClick={() => onSelectTab('connections')}
          >
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'connections' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              cable
            </span>
            <span>Connections</span>
          </button>

          <button
            type="button"
            className={navBtnClass('risk')}
            aria-current={activeTab === 'risk' ? 'page' : undefined}
            onClick={() => onSelectTab('risk')}
          >
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'risk' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              verified_user
            </span>
            <span className="flex-1">Risk Management</span>
            {sessionLocked && (
              <span className="w-2 h-2 rounded-full bg-loss" title="Session Locked" aria-label="Session Locked" />
            )}
          </button>

          <button
            type="button"
            className={navBtnClass('calendar')}
            aria-current={activeTab === 'calendar' ? 'page' : undefined}
            onClick={() => onSelectTab('calendar')}
          >
            <span
              className={`material-symbols-outlined text-[16px] ${activeTab === 'calendar' ? 'text-brand-blue' : ''}`}
              aria-hidden="true"
            >
              calendar_month
            </span>
            <span>Economic Calendar</span>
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

  return (
    <>
      <div className="hidden md:flex shrink-0">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
