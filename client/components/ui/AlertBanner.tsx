import type { ReactNode } from 'react';
import { Button } from './Button';

export interface AlertBannerProps {
  children: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  className?: string;
}

export function AlertBanner({
  children,
  actionLabel,
  onAction,
  actionDisabled = false,
  className = '',
}: AlertBannerProps) {
  return (
    <div
      role="alert"
      className={`px-3.5 py-2.5 rounded-md bg-dark-surface border border-loss/40 flex flex-wrap items-center justify-between gap-3 ${className}`.trim()}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <span
          className="material-symbols-outlined text-[16px] text-loss shrink-0 mt-0.5"
          aria-hidden="true"
        >
          error
        </span>
        <div className="text-[13px] leading-snug text-dark-on-surface min-w-0">{children}</div>
      </div>
      {actionLabel && onAction && (
        <Button variant="danger" size="sm" disabled={actionDisabled} onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
