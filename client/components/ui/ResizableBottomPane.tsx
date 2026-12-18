import { useState, type ReactNode } from 'react';

export interface ResizableBottomPaneProps {
  ariaLabel: string;
  splitterLabel: string;
  headerLeft: ReactNode;
  defaultHeight?: number;
  minHeight?: number;
  maxHeight?: number;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  children: ReactNode;
}

export function ResizableBottomPane({
  ariaLabel,
  splitterLabel,
  headerLeft,
  defaultHeight = 260,
  minHeight = 110,
  maxHeight = 600,
  collapsed: controlledCollapsed,
  onCollapsedChange,
  children,
}: ResizableBottomPaneProps) {
  const [height, setHeight] = useState<number>(defaultHeight);
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState<boolean>(false);

  const isCollapsed = controlledCollapsed ?? uncontrolledCollapsed;
  const setCollapsed = (next: boolean) => {
    if (controlledCollapsed === undefined) {
      setUncontrolledCollapsed(next);
    }
    onCollapsedChange?.(next);
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = isCollapsed ? 0 : height;

    const onMove = (moveEvt: PointerEvent) => {
      const next = startHeight + (startY - moveEvt.clientY);
      if (next <= 44) {
        setCollapsed(true);
      } else {
        setCollapsed(false);
        setHeight(Math.min(maxHeight, Math.max(minHeight, next)));
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (isCollapsed) {
        setCollapsed(false);
        setHeight(minHeight);
      } else {
        setHeight((prev) => Math.min(maxHeight, prev + step));
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isCollapsed) {
        const next = height - step;
        if (next < minHeight) {
          setCollapsed(true);
        } else {
          setHeight(next);
        }
      }
    }
  };

  return (
    <>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label={splitterLabel}
        aria-valuenow={isCollapsed ? 0 : height}
        aria-valuemin={0}
        aria-valuemax={maxHeight}
        onPointerDown={startResize}
        onKeyDown={handleKeyDown}
        title={`Drag up or down to resize or minimize ${ariaLabel}`}
        className="h-2.5 bg-dark-surface border-t border-b border-dark-border hover:bg-brand-blue/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue cursor-row-resize flex items-center justify-center select-none touch-none shrink-0"
      >
        <span className="w-12 h-0.5 rounded-full bg-dark-on-muted/40" aria-hidden="true" />
      </div>

      <section
        aria-label={ariaLabel}
        style={isCollapsed ? undefined : { height: `${height}px`, maxHeight: '50vh' }}
        className="flex flex-col bg-dark-bg shrink-0 overflow-hidden"
      >
        <div className="px-6 py-2 bg-dark-surface border-b border-dark-border flex flex-wrap items-center justify-between gap-2 shrink-0">
          {headerLeft}
          <button
            type="button"
            onClick={() => setCollapsed(!isCollapsed)}
            aria-expanded={!isCollapsed}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-dark-bg border border-dark-border hover:bg-dark-surface-high text-[12px] font-semibold text-dark-on-muted hover:text-dark-on-surface cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              {isCollapsed ? 'expand_less' : 'expand_more'}
            </span>
            <span>{isCollapsed ? 'Expand' : 'Minimize'}</span>
          </button>
        </div>

        {!isCollapsed && children}
      </section>
    </>
  );
}
