export interface FormatUsdOptions {
  showPlus?: boolean;
  mask?: boolean;
}export function fmtUsd(value: number, options: FormatUsdOptions = {}): string {
  if (options.mask) return '••••••';
  const sign = value < 0 ? '-' : options.showPlus && value > 0 ? '+' : '';
  return `${sign}$${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
