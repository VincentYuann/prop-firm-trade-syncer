import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-brand-blue hover:bg-brand-blue-hover text-on-brand-blue border-transparent',
  secondary: 'bg-dark-surface border-dark-border hover:bg-dark-surface-high text-dark-on-surface',
  danger: 'bg-flatten-red hover:bg-flatten-red-hover text-on-flatten-red border-transparent',
  ghost: 'bg-transparent border-transparent text-dark-on-muted hover:text-dark-on-surface hover:bg-dark-surface-high',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'px-2 py-0.5 text-[11px]',
  sm: 'px-2.5 py-1 text-[12px]',
  md: 'px-3.5 py-1.5 text-[12px]',
};

export function Button({
  variant = 'secondary',
  size = 'sm',
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded border font-semibold transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
