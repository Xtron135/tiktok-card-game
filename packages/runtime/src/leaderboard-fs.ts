/**
 * Node-only leaderboard files (proposal §16.2), all under userdata/ (never inside the project, so sharing a
 * project never leaks viewer history):
 *   userdata/leaderboards/alltime.csv
 *   userdata/leaderboards/daily/<YYYY-MM-DD>.csv
 *   userdata/leaderboards/sessions/<sessionId>.csv
 *   userdata/sessions/<sessionId>/gift_ledger.csv   (append-only source of truth)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '@tcg/shared';
import { Board, LEDGER_COLUMNS, ledgerToCsvRows, localDay, parseLedgerCsv, toCsv, type BoardScope, type LeaderboardPersistence, type LedgerRow } from './leaderboard.ts';

export class LeaderboardFiles implements LeaderboardPersistence {
  readonly root: string;
  readonly sessionId: string;
  readonly ledgerFile: string;

  /** `userdata` = the userdata folder. */
  constructor(userdata: string, sessionId: string) {
    this.root = userdata;
    this.sessionId = sessionId;
    this.ledgerFile = join(userdata, 'sessions', sessionId, 'gift_ledger.csv');
  }

  appendLedger(rows: LedgerRow[]): void {
    if (!rows.length) return;
    if (!existsSync(this.ledgerFile)) {
      mkdirSync(join(this.root, 'sessions', this.sessionId), { recursive: true });
      writeFileSync(this.ledgerFile, toCsv(LEDGER_COLUMNS, []), 'utf8');
    }
    appendFileSync(this.ledgerFile, ledgerToCsvRows(rows), 'utf8');
  }

  boardFile(scope: BoardScope, key: string): string {
    const dir = join(this.root, 'leaderboards');
    return scope === 'alltime' ? join(dir, 'alltime.csv') : join(dir, scope === 'daily' ? 'daily' : 'sessions', `${key}.csv`);
  }

  writeBoard(scope: BoardScope, key: string, csv: string): Promise<void> {
    return writeFileAtomic(this.boardFile(scope, key), csv);
  }

  /** Boards to start from: all-time + today's daily. A broken file is reported, not fatal (rebuild fixes it). */
  load(now: Date): { alltime: Board; daily: { day: string; board: Board }; warnings: string[] } {
    const warnings: string[] = [];
    const read = (f: string): Board => {
      if (!existsSync(f)) return new Board();
      try {
        const r = Board.fromCsv(readFileSync(f, 'utf8'));
        if (r.skipped) warnings.push(`${f}: skipped ${r.skipped} bad rows`);
        return r.board;
      } catch (e) { warnings.push(`${f}: ${e instanceof Error ? e.message : String(e)}`); return new Board(); }
    };
    const day = localDay(now);
    return { alltime: read(this.boardFile('alltime', '')), daily: { day, board: read(this.boardFile('daily', day)) }, warnings };
  }

  /** Every ledger row of every session (for rebuild). */
  readAllLedgers(): LedgerRow[] {
    const dir = join(this.root, 'sessions');
    if (!existsSync(dir)) return [];
    const out: LedgerRow[] = [];
    for (const d of readdirSync(dir).sort()) {
      const f = join(dir, d, 'gift_ledger.csv');
      if (existsSync(f)) out.push(...parseLedgerCsv(readFileSync(f, 'utf8')));
    }
    return out;
  }
}
