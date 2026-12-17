import type { Clock } from './clock.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LogEntry {
  ts: string;
  level: LogLevel;
  scope: string;
  msg: string;
  data?: unknown;
}

export interface LogSink {
  write(entry: LogEntry): void;
}

export interface Logger {
  debug(msg: string, data?: unknown): void;
  info(msg: string, data?: unknown): void;
  warn(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
  child(scope: string): Logger;
}

export interface LoggerOptions {
  level?: LogLevel;
  sinks: LogSink[];
  clock?: Pick<Clock, 'wallClock'>;
}

/** Structured logger: one JSON-able entry per call, fanned out to sinks (console, file, in-memory ring). */
export function createLogger(scope: string, opts: LoggerOptions): Logger {
  const min = LEVELS[opts.level ?? 'info'];
  const wall = opts.clock ? () => opts.clock!.wallClock() : () => new Date();
  const log = (level: LogLevel, msg: string, data?: unknown): void => {
    if (LEVELS[level] < min) return;
    const entry: LogEntry = { ts: wall().toISOString(), level, scope, msg };
    if (data !== undefined) entry.data = data instanceof Error ? { name: data.name, message: data.message, stack: data.stack } : data;
    for (const s of opts.sinks) {
      try {
        s.write(entry);
      } catch {
        // a broken sink (e.g. locked log file) must never crash the live runtime
      }
    }
  };
  return {
    debug: (m, d) => log('debug', m, d),
    info: (m, d) => log('info', m, d),
    warn: (m, d) => log('warn', m, d),
    error: (m, d) => log('error', m, d),
    child: (s) => createLogger(`${scope}.${s}`, opts),
  };
}

/** Human-readable console output. */
export const consoleSink: LogSink = {
  write(e) {
    const line = `${e.ts.slice(11, 23)} ${e.level.toUpperCase().padEnd(5)} [${e.scope}] ${e.msg}`;
    const fn = e.level === 'error' ? console.error : e.level === 'warn' ? console.warn : console.log;
    if (e.data === undefined) fn(line);
    else fn(line, e.data);
  },
};

/** Keeps the last N entries in memory (for the Control Panel event log). Bounded, so it cannot grow forever. */
export class RingSink implements LogSink {
  readonly #max: number;
  #items: LogEntry[] = [];

  constructor(max = 500) {
    this.#max = max;
  }

  write(entry: LogEntry): void {
    this.#items.push(entry);
    if (this.#items.length > this.#max) this.#items.splice(0, this.#items.length - this.#max);
  }

  entries(): readonly LogEntry[] {
    return this.#items;
  }
}
