/**
 * Production-safe diagnostic logger for Schivo 360.
 * Suppresses operational/session console output in production builds and scrubs sensitive keys.
 */
const REDACT_KEYS = /password|token|secret|hash|session|authorization|apikey|cookie|verifier/i;

function sanitizeArg(arg: unknown, depth = 0): unknown {
  if (depth > 3) return '[redacted-depth]';
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}`;
  }
  if (typeof arg === 'string') {
    return arg.length > 240 ? `${arg.slice(0, 240)}…` : arg;
  }
  if (Array.isArray(arg)) {
    return arg.slice(0, 10).map((item) => sanitizeArg(item, depth + 1));
  }
  if (arg && typeof arg === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(arg as Record<string, unknown>)) {
      clean[key] = REDACT_KEYS.test(key) ? '[REDACTED]' : sanitizeArg(val, depth + 1);
    }
    return clean;
  }
  return arg;
}

export const safeLogger = {
  warn(tag: string, ...details: unknown[]): void {
    if (!import.meta.env.DEV) return;
    console.warn(tag, ...details.map((d) => sanitizeArg(d)));
  },
  error(tag: string, ...details: unknown[]): void {
    if (!import.meta.env.DEV) return;
    console.error(tag, ...details.map((d) => sanitizeArg(d)));
  },
};
