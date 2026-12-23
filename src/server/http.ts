import type http from 'node:http';
import { isRecord } from '../tradovate/parse.js';

export const MAX_BODY_BYTES = 64 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
  Vary: 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site',
} as const;

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function createAllowedOrigins(ports: readonly number[]): Set<string> {
  const origins = new Set<string>();
  for (const port of ports) {
    origins.add(`http://localhost:${port}`);
    origins.add(`http://127.0.0.1:${port}`);
    origins.add(`http://[::1]:${port}`);
  }
  return origins;
}

export function isAllowedOrigin(
  allowedOrigins: ReadonlySet<string>,
  origin: string | undefined,
  requireOrigin = false,
): boolean {
  if (!origin) return !requireOrigin;
  try {
    const parsed = new URL(origin);
    return parsed.origin !== 'null' && allowedOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

export function isAllowedFetchSite(siteHeader: string | string[] | undefined): boolean {
  if (typeof siteHeader !== 'string') return true;
  return siteHeader === 'same-origin' || siteHeader === 'same-site' || siteHeader === 'none';
}

export async function readJsonBody<T = Record<string, unknown>>(
  req: http.IncomingMessage,
  maxBytes = MAX_BODY_BYTES,
): Promise<T> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      req.destroy();
      throw new HttpError(413, 'Request body too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      throw new HttpError(400, 'Expected JSON object body');
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON body', { cause: err });
  }
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...SECURITY_HEADERS,
  });
  res.end(JSON.stringify(body));
}
