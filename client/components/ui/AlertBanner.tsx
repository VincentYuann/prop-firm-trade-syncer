import type { ReactNode } from 'react';
import { Button } from './Button';

export interface AlertBannerProps {
  children: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
}

export function AlertBanner({
  children,
  actionLabel,
  onAction,
  actionDisabled = false,
}: AlertBannerProps) {
  return (
    <div
      role="alert"
      className="p-3.5 rounded-md bg-flatten-red/15 border border-loss/40 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="text-[13px] text-loss">{children}</div>
      {actionLabel && onAction && (
        <Button variant="danger" size="sm" disabled={actionDisabled} onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
