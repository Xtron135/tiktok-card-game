/** Content of one project in the Studio editors: loaded once, edited in memory, saved one file at a time. */
import { call, toast } from '../api.svelte.ts';
import { describeEffects } from '../../../../mode-roguelike/src/describe.ts';
import type { Content } from '../../../../mode-roguelike/src/content.ts';
import type { EffectOp } from '../../../../mode-roguelike/src/content-schema.ts';

export type Item = Record<string, any> & { id: string };
export type SaveIssue = { where: string; message: string };
export const LIST_FILES = ['cards', 'card_types', 'statuses', 'attributes', 'monsters', 'encounters', 'relics', 'potions', 'events', 'shops', 'characters'] as const;

export class ProjectContent {
  readonly project: string;
  files = $state<Record<string, any>>({});
  dirty = $state<Record<string, boolean>>({});
  issues = $state<Record<string, SaveIssue[]>>({});
  loaded = $state(false);
  error = $state('');
  saving = $state(false);

  constructor(project: string) { this.project = project; }

  async load(): Promise<void> {
    try {
      const r = await call<{ files: Record<string, unknown> }>('GET', `projects/${this.project}/content`);
      this.files = r.files as Record<string, any>;
      this.dirty = {}; this.issues = {}; this.loaded = true; this.error = '';
    } catch (e) { this.error = (e as Error).message; }
  }

  list(file: string): Item[] { return (this.files[file] as Item[] | undefined) ?? []; }
  touch(file: string): void { this.dirty[file] = true; }
  get anyDirty(): boolean { return Object.values(this.dirty).some(Boolean); }

  async save(file: string): Promise<boolean> {
    this.saving = true;
    try {
      await call('PUT', `projects/${this.project}/content/${file}`, { data: $state.snapshot(this.files[file]) });
      this.dirty[file] = false; this.issues[file] = [];
      toast.show(`Saved ${file.replace('_', ' ')}. The game uses it the next time you start it (run.bat game rebuilds automatically).`);
      return true;
    } catch (e) {
      const d = (e as Error & { data?: { issues?: SaveIssue[] } }).data;
      this.issues[file] = d?.issues ?? [{ where: file, message: (e as Error).message }];
      toast.show((e as Error).message, true);
      return false;
    } finally { this.saving = false; }
  }

  async revert(file: string): Promise<void> {
    const r = await call<{ files: Record<string, unknown> }>('GET', `projects/${this.project}/content`);
    this.files[file] = r.files[file];
    this.dirty[file] = false; this.issues[file] = [];
  }

  ids(file: string): string[] { return this.list(file).map((x) => x.id); }
  pools(file: string): string[] { return [...new Set(this.list(file).flatMap((x) => (x.pools as string[] | undefined) ?? []))].sort(); }

  /** Minimal Content for the effect text generator (names of statuses, cards, relics...). */
  get forText(): Content {
    const m = (f: string) => new Map(this.list(f).map((x) => [x.id, x]));
    return { statuses: m('statuses'), cards: m('cards'), relics: m('relics'), potions: m('potions'), monsters: m('monsters'), attributes: m('attributes') } as unknown as Content;
  }
  text(effects: unknown, monster = false): string {
    try { return describeEffects(this.forText, (effects ?? []) as EffectOp[], { monster }); } catch { return '(cannot describe)'; }
  }
}
