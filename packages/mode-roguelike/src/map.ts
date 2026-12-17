/**
 * Map generator (proposal §5.3 "Dungeon"): rows × columns grid, N random upward paths,
 * room types from weighted row bands + fixed rows + rules (elite/shop/rest min row, no consecutive types).
 * A boss node sits above the last row. Fixed (hand-authored) maps are copied as-is.
 */
import type { Rng } from '@tcg/engine-core';
import type { ActDef, RoomType } from './content-schema.ts';
import type { MapNode, MapState } from './state.ts';

export function generateMap(act: ActDef, rng: Rng): MapState {
  if (act.map.kind === 'fixed') return fixedMap(act.map.nodes);
  const { rows, columns, paths } = act.map;
  const id = (r: number, c: number) => `r${r}c${c}`;
  const nodes: Record<string, MapNode> = {};
  const edges = new Set<string>(); // "r,c->c2"
  const ensure = (r: number, c: number): MapNode => {
    const k = id(r, c);
    return (nodes[k] ??= { id: k, row: r, col: c, room: 'monster', next: [] });
  };

  const starts: number[] = [];
  for (let p = 0; p < paths; p++) {
    let col = rng.int(0, columns - 1);
    // first two paths start on different columns when possible
    if (p === 1 && columns > 1 && col === starts[0]) col = (col + 1 + rng.int(0, columns - 2)) % columns;
    starts.push(col);
    ensure(0, col);
    for (let r = 0; r < rows - 1; r++) {
      let next = Math.min(columns - 1, Math.max(0, col + rng.int(-1, 1)));
      // avoid crossing an existing diagonal edge: (r,col)->(r+1,next) crosses (r,next)->(r+1,col)
      if (next !== col && edges.has(`${r},${next}->${col}`)) next = col;
      edges.add(`${r},${col}->${next}`);
      const from = ensure(r, col);
      const to = ensure(r + 1, next);
      if (!from.next.includes(to.id)) from.next.push(to.id);
      col = next;
    }
  }
  const bossId = 'boss';
  nodes[bossId] = { id: bossId, row: rows, col: Math.floor(columns / 2), room: 'boss', next: [] };
  for (const n of Object.values(nodes)) if (n.row === rows - 1) n.next.push(bossId);

  assignRooms(act, nodes, rows, rng);
  for (const n of Object.values(nodes)) n.next.sort();
  const startIds = Object.values(nodes).filter((n) => n.row === 0).map((n) => n.id).sort();
  return { rows: rows + 1, columns, nodes, startIds, bossId };
}

function assignRooms(act: ActDef, nodes: Record<string, MapNode>, rows: number, rng: Rng): void {
  if (act.map.kind !== 'generated') return;
  const cfg = act.map;
  const parents = new Map<string, MapNode[]>();
  for (const n of Object.values(nodes)) for (const nx of n.next) { const l = parents.get(nx) ?? []; l.push(n); parents.set(nx, l); }
  const fixed = new Map(cfg.fixedRows.map((f) => [f.row, f.room]));
  const minRow: Partial<Record<RoomType, number>> = { elite: cfg.rules.eliteMinRow, shop: cfg.rules.shopMinRow, rest: cfg.rules.restMinRow };

  const ordered = Object.values(nodes).filter((n) => n.room !== 'boss').sort((a, b) => a.row - b.row || a.col - b.col);
  for (const n of ordered) {
    const f = fixed.get(n.row);
    if (f) { n.room = f; continue; }
    if (n.row === 0) { n.room = 'monster'; continue; }
    const band = cfg.roomWeights.find((b) => n.row >= b.fromRow && n.row <= b.toRow) ?? cfg.roomWeights.at(-1);
    const parentRooms = new Set((parents.get(n.id) ?? []).map((p) => p.room));
    const nextFixed = fixed.get(n.row + 1);
    const entries = Object.entries(band?.weights ?? { monster: 1 })
      .map(([room, weight]) => ({ item: room as RoomType, weight: weight ?? 0 }))
      .filter((e) => e.item !== 'boss')
      .filter((e) => n.row >= (minRow[e.item] ?? 0))
      .filter((e) => !(cfg.rules.noConsecutive.includes(e.item) && (parentRooms.has(e.item) || nextFixed === e.item)));
    n.room = rng.weighted(entries) ?? 'monster';
  }
}

function fixedMap(list: { id: string; room: RoomType; content?: string | undefined; row: number; col: number; next: string[] }[]): MapState {
  const nodes: Record<string, MapNode> = {};
  for (const n of list) nodes[n.id] = { id: n.id, row: n.row, col: n.col, room: n.room, next: [...n.next], content: n.content };
  const minRow = Math.min(...list.map((n) => n.row));
  const boss = list.find((n) => n.room === 'boss') ?? list.reduce((a, b) => (b.row > a.row ? b : a));
  return {
    rows: Math.max(...list.map((n) => n.row)) + 1,
    columns: Math.max(...list.map((n) => n.col)) + 1,
    nodes,
    startIds: list.filter((n) => n.row === minRow).map((n) => n.id),
    bossId: boss.id,
  };
}

/** Nodes the player may pick next. */
export function availableNodes(map: MapState, pos: string | null): string[] {
  if (pos === null) return [...map.startIds];
  return [...(map.nodes[pos]?.next ?? [])];
}
