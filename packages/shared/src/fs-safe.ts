import { open, rename, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export interface AtomicWriteOptions {
  /** Retries when Windows reports the target as busy/locked (e.g. CSV open in Excel, antivirus scan). */
  retries?: number;
  retryDelayMs?: number;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected for tests. */
  renameFn?: (from: string, to: string) => Promise<void>;
}

const RETRYABLE = new Set(['EBUSY', 'EPERM', 'EACCES']);

/**
 * Crash-safe file write (proposal §16.2): write to "<file>.<pid>.tmp", fsync, then rename over the target.
 * A crash leaves either the old or the new file, never a half-written one.
 * On Windows a locked target makes rename fail with EBUSY/EPERM; we retry with backoff and finally throw
 * a clear error (the caller keeps data in memory and warns the user).
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array, opts: AtomicWriteOptions = {}): Promise<void> {
  const retries = opts.retries ?? 5;
  const delay = opts.retryDelayMs ?? 200;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const doRename = opts.renameFn ?? rename;

  await mkdir(path.dirname(file), { recursive: true });
  // unique per call: two saves in the same millisecond must not share (and truncate) one temp file
  const tmp = `${file}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`;
  const fh = await open(tmp, 'w');
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }

  for (let attempt = 0; ; attempt++) {
    try {
      await doRename(tmp, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (!RETRYABLE.has(code) || attempt >= retries) {
        await rm(tmp, { force: true });
        throw new FileLockedError(file, code, e);
      }
      await sleep(delay * 2 ** attempt);
    }
  }
}

export class FileLockedError extends Error {
  readonly file: string;
  readonly code: string;

  constructor(file: string, code: string, cause: unknown) {
    super(`Could not write ${file} (${code || 'unknown error'}). Is it open in another program such as Excel?`, { cause });
    this.name = 'FileLockedError';
    this.file = file;
    this.code = code;
  }
}
