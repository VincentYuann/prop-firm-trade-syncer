export interface LogContext {
  readonly [key: string]: string | number | boolean | null | undefined;
}

function formatEntry(
  level: 'info' | 'warn' | 'error',
  scope: string,
  event: string,
  ctx?: LogContext,
): string {
  if (!ctx || Object.keys(ctx).length === 0) {
    return JSON.stringify({ level, scope, event });
  }
  return JSON.stringify({ level, scope, event, ...ctx });
}

export function createLogger(scope: string) {
  return {
    info(event: string, ctx?: LogContext): void {
      console.info(formatEntry('info', scope, event, ctx));
    },
    warn(event: string, ctx?: LogContext): void {
      console.warn(formatEntry('warn', scope, event, ctx));
    },
    error(event: string, ctx?: LogContext): void {
      console.error(formatEntry('error', scope, event, ctx));
    },
  };
}
