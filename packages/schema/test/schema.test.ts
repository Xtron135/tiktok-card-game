import { describe, it, expect } from 'vitest';
import { loadProjectManifest, createMigrator, GiftEventSchema, viewerDisplayName, CURRENT_PROJECT_SCHEMA_VERSION } from '../src/index.ts';

const manifest = {
  schemaVersion: 1, id: 'starter', name: 'Starter Dungeon', gameMode: 'roguelike', gameModeVersion: 1,
  createdWith: '0.1.0', defaultCharacter: 'knight', settings: {},
};

describe('project manifest', () => {
  it('loads a valid v1 manifest with defaults (landscape, en) and keeps unknown fields', () => {
    const r = loadProjectManifest({ ...manifest, futureField: 42 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.manifest.settings.orientation).toBe('landscape');
    expect(r.value.manifest.locale).toBe('en');
    expect((r.value.manifest as Record<string, unknown>)['futureField']).toBe(42);
  });

  it('reports readable issues with paths', () => {
    const r = loadProjectManifest({ ...manifest, id: 'Bad Id!', name: '' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.map((i) => i.path).sort()).toEqual(['id', 'name']);
  });

  it('refuses files from a newer app version', () => {
    const r = loadProjectManifest({ ...manifest, schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION + 1 });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error[0]?.message).toMatch(/newer version/);
  });
});

describe('createMigrator', () => {
  const m = createMigrator('test.json', 3, {
    1: (d) => ({ ...d, renamed: d['old'], old: undefined }),
    2: (d) => ({ ...d, added: true }),
  });

  it('chains steps and never mutates the input', () => {
    const input = { schemaVersion: 1, old: 'x' };
    const r = m.migrate(input);
    expect(r.ok && r.value).toMatchObject({ from: 1, to: 3, applied: [1, 2], doc: { schemaVersion: 3, renamed: 'x', added: true } });
    expect(input).toEqual({ schemaVersion: 1, old: 'x' });
  });

  it('fails clearly on a missing step or bad input', () => {
    expect(createMigrator('a', 2, {}).migrate({ schemaVersion: 1 }).ok).toBe(false);
    expect(m.migrate('nope').ok).toBe(false);
    expect(m.migrate({}).ok).toBe(false);
  });
});

describe('gift event + display name (D8)', () => {
  const user = { id: '7001234567', uniqueId: 'liyaaisgoofy', nickname: 'Oreo' };

  it('validates a normalized gift event', () => {
    const ev = {
      eventId: 'msg:1', seq: 1, source: 'tiktok-live-connector', receivedAt: 10, wallClock: '2026-12-17T16:00:00Z',
      user, gift: { id: '5655', name: 'Rose', coinValue: 1, streakable: true }, quantity: 1, totalCoins: 1,
    };
    expect(GiftEventSchema.safeParse(ev).success).toBe(true);
    expect(GiftEventSchema.safeParse({ ...ev, quantity: 0 }).success).toBe(false);
  });

  it('shows the nickname, falls back to @handle, sanitizes and truncates by code point', () => {
    expect(viewerDisplayName(user)).toBe('Oreo');
    expect(viewerDisplayName(user, 'nicknameAndHandle')).toBe('Oreo (@liyaaisgoofy)');
    expect(viewerDisplayName(user, 'handle')).toBe('@liyaaisgoofy');
    expect(viewerDisplayName({ ...user, nickname: '  ' })).toBe('@liyaaisgoofy');
    expect(viewerDisplayName({ ...user, nickname: 'A\u0000B\u202eC  D' })).toBe('ABC D');
    expect(viewerDisplayName({ ...user, nickname: '🔥'.repeat(30) }, 'nickname', 5)).toBe('🔥🔥🔥🔥…');
    expect(viewerDisplayName({ id: '99991234', uniqueId: '', nickname: '' })).toBe('viewer 1234');
  });
});
