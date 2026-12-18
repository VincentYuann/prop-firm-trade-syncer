import type { ReactNode, RefObject } from 'react';

export type ConfirmDialogTone = 'danger' | 'primary' | 'gold' | 'profit';

interface ConfirmDialogProps {
  dialogRef: RefObject<HTMLDialogElement | null>;
  titleId: string;
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
  cancelLabel?: string;
  confirmLabel: string;
  confirmTone?: ConfirmDialogTone;
  onConfirm: () => void;
  onClose?: () => void;
}

const CONFIRM_TONE_CLASSES: Record<ConfirmDialogTone, string> = {
  danger: 'bg-flatten-red hover:bg-flatten-red-hover text-on-flatten-red',
  primary: 'bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue',
  gold: 'bg-master-gold text-dark-bg',
  profit: 'bg-profit-bg text-on-profit-bg',
};

/** Accessible native `<dialog>` confirmation modal shared across Cockpit, Risk, and Connections. */
export function ConfirmDialog({
  dialogRef,
  titleId,
  title,
  description,
  children,
  cancelLabel = 'Cancel',
  confirmLabel,
  confirmTone = 'danger',
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto max-w-md w-[calc(100%-2rem)] p-5 rounded-md bg-dark-surface border border-dark-border text-dark-on-surface"
    >
      <h2 id={titleId} className="font-headline text-[16px] font-semibold">
        {title}
      </h2>
      <p className="mt-2 text-[13px] text-dark-on-muted">{description}</p>
      {children}
      <form
        method="dialog"
        className="mt-4 flex justify-end gap-2"
        onSubmit={(e) => {
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          if (submitter?.value === 'confirm') {
            onConfirm();
          }
        }}
      >
        <button
          type="submit"
          value="cancel"
          autoFocus
          className="px-3 py-1.5 rounded bg-dark-surface-high border border-dark-border text-[12px] font-medium text-dark-on-surface cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type="submit"
          value="confirm"
          className={`px-3 py-1.5 rounded text-[12px] font-semibold cursor-pointer ${CONFIRM_TONE_CLASSES[confirmTone]}`}
        >
          {confirmLabel}
        </button>
      </form>
    </dialog>
  );
}
