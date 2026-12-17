import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, readdir, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileAtomic, FileLockedError } from '../src/index.ts';

const tmp = () => mkdtemp(path.join(tmpdir(), 'tcg-'));
const busy = (): NodeJS.ErrnoException => Object.assign(new Error('busy'), { code: 'EBUSY' });

describe('writeFileAtomic', () => {
  it('writes and replaces a file without leaving temp files', async () => {
    const dir = await tmp();
    const f = path.join(dir, 'sub', 'board.csv');
    await writeFileAtomic(f, 'a\n');
    await writeFileAtomic(f, 'b\n');
    expect(await readFile(f, 'utf8')).toBe('b\n');
    expect(await readdir(path.dirname(f))).toEqual(['board.csv']);
  });

  it('retries when the target is locked (Windows EBUSY), then succeeds', async () => {
    const dir = await tmp();
    const f = path.join(dir, 'board.csv');
    let calls = 0;
    await writeFileAtomic(f, 'ok', {
      sleep: async () => {},
      renameFn: async (a, b) => {
        if (++calls < 3) throw busy();
        await rename(a, b);
      },
    });
    expect(calls).toBe(3);
    expect(await readFile(f, 'utf8')).toBe('ok');
  });

  it('gives up with a clear error and cleans the temp file', async () => {
    const dir = await tmp();
    const f = path.join(dir, 'board.csv');
    await expect(
      writeFileAtomic(f, 'x', { retries: 2, sleep: async () => {}, renameFn: async () => { throw busy(); } }),
    ).rejects.toBeInstanceOf(FileLockedError);
    expect(await readdir(dir)).toEqual([]);
  });
});
