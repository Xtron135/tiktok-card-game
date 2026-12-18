# Game engine (Phase 2)

Headless, deterministic roguelike engine. No graphics yet: the game view (Phase 3+) and the gift pipeline (Phase 4+) will use it through the same API that the tests and the text-mode CLI use.

## Packages

| Package | What it holds |
|---|---|
| `packages/engine-core` (`@tcg/engine-core`) | Mode-agnostic: seeded serializable RNG (`Rng`, `seedRng`), safe formula parser (`evaluateFormula`, no `eval`). |
| `packages/mode-roguelike` (`@tcg/mode-roguelike`) | Content schemas + loader, run state, effect interpreter, statuses, combat loop, monster intents/phases, map generator, rooms, rewards, reducer, test bot, CLI tools. `@tcg/mode-roguelike/node` = disk loader (Node only). |
| `examples/starter-project` | Original sample content: 1 character (Pendekar), 30 cards, 13 statuses, 13 monsters (2 bosses with phases), 19 encounters, 11 relics, 7 potions, 5 events, 1 shop, 2 acts, 3 difficulties. Placeholder names, no art yet. |

## Try it (Windows)

- `run.bat` → **9** plays a run in the terminal (text mode). Type the option number. `g` = fake gift (tests external actions), `m` = map, `d` = deck, `q` = quit. The command journal is saved in `userdata\sessions\` (kept by uninstall "keep" mode).
- `run.bat` → **10** runs a balance simulation: a simple bot plays 200 seeded runs with no gifts and prints the win rate and the encounters that kill runs. Current numbers with the greedy bot: Normal ~28%, Hard ~6%, Nightmare ~0%. A human plays much better than the bot, so this is a "challenging but fair" baseline (owner decision D1). Tune with data, re-run the sim.
- `run.bat` → **8** runs typecheck + all unit tests.

## Core idea: one reducer

```ts
import { newRun, reduce } from '@tcg/mode-roguelike';
let { state } = newRun(content, { seed: 'abc', difficultyId: 'normal' });
const r = reduce(content, state, { type: 'playCard', uid: 1003, target: 1012 });
if (r.ok) { state = r.state; /* r.events → animations, overlays, logs */ } else { /* r.error, state unchanged */ }
```

- **Deterministic**: same content + seed + commands → same state. `replay(content, opts, journal)` rebuilds a run (crash recovery, bug reports). Tests check this on full runs.
- **State is plain JSON** (RNG state included). Save it, send it over WebSocket, resume it.
- **Input is never mutated**. A rejected command (`RuleError`, e.g. "Not enough energy") returns the old state.
- **Untrusted input**: `parseCommand(json)` validates commands from the UI/WebSocket with Zod.

## Commands

`selectNode`, `playCard`, `endTurn`, `usePotion`, `discardPotion`, `choose` (pending pick: discard / upgrade / remove), `rewardCard`, `rewardPotion`, `eventChoice`, `shopBuy`, `shopRemoveCard`, `rest` (heal | upgrade), `proceed`, `external` (run gift actions now, at a safe window).

## Gift actions: trigger points + injection

The engine does not know gifts exist. The Pending Action Queue (Phase 4) talks to it in two ways:

1. **Now**: `{ type: 'external', actions: [...] }` between commands (rejected during the monster turn).
2. **At a trigger point**: any command can carry `inject: { '<triggerPoint>': [actions] }`. When that point fires while the command resolves, the actions run right there. Points that never fire are reported back as `externalResult: notTriggered`, so the queue keeps those actions.

Trigger points: `run.start`, `run.roomEnter`, `run.roomExit`, `run.end`, `combat.start`, `combat.playerTurnStart`, `combat.playerTurnEnd`, `combat.beforePlayerAttack`, `combat.afterPlayerAttack`, `combat.cardPlayed`, `combat.monsterTurnStart`, `combat.beforeMonsterAttack`, `combat.monsterTurnEnd`, `combat.victory`, `combat.defeat`.

An external action is `{ id, effects: EffectOp[], vars?: { coins, qty, ... }, targetMonster? }`. Each one produces an `externalResult` event: `executed`, `invalid` (e.g. `notInCombat`, the queue then applies its defer/convert/cancel policy) or `notTriggered`.

**Super Attack (D3/D4)** = the queue injects all queued actions plus `{ op: 'skipMonsterTurns', turns: 1 }` at `combat.beforePlayerAttack` of the host's next attack card. The engine then skips the whole next monster turn (all monsters), keeps their intents for the turn after, and still ticks statuses such as poison. Covered by tests.

**Gift protection** per monster (`giftProtection`): damage resistance %, immune to execute/kill, max gift damage per monster turn. Bosses are never killed by `kill`.

## Content format (`content/*.json`)

Each file is `{ "schemaVersion": 1, "items": [ ... ] }` (or a bare array). `dungeon.json` is one object. All references are by `id`; the loader reports unknown ids, empty pools and bad formulas with a path, e.g. `cards.slash.effects[0]: Unknown status 'burnn'`.

- **Effects** (shared by cards, intents, statuses, relics, potions, events, gift actions): `damage`, `loseHp`, `gainBlock`, `removeBlock`, `heal`, `gainMaxHp`, `applyStatus`, `removeStatus`, `gainEnergy`, `loseEnergy`, `draw`, `discard`, `shuffleDeck`, `addCard`, `removeCard`, `upgradeCard`, `gainGold`, `loseGold`, `multiplyGold`, `addRelic`, `addPotion`, `modifyNext` (next player/monster attack: +add, ×multiply, execute), `spawnMonster`, `kill`, `skipMonsterTurns`, `setNextRoom`, `setAttribute`, `conditional`, `repeat`, `randomOf`.
- **Amounts** are numbers or `{ "formula": "coins / 10 + 2", "min": 1, "max": 50 }`. Variables: `x` (X cost), `stacks` (status hooks), `coins`/`qty`/… (gift vars), `hp`, `maxHp`, `block`, `gold`, `energy`, `act`, `floor`, `turn`, `handSize`, `enemiesAlive`, `cardsPlayedThisTurn`, `attr_<id>`. Functions: `min max floor ceil round abs clamp`.
- **Targets**: `self`, `player`, `selectedEnemy`, `frontEnemy`, `randomEnemy`, `allEnemies`, `lowestHpEnemy`, `highestHpEnemy`, `boss`, `allMonsters`. Relative to the owner: for a monster, "enemies" means the player.
- **Statuses**: `stacking` intensity | duration | none, `decay` (turnStart/turnEnd, by N or all), `modifiers` (outgoing/incoming damage, block gained: add stacks or N, multiply), `hooks` (onTurnStart, onTurnEnd, onDamaged, onAttack, onDeath), `skipTurn` (stun, monsters).
- **Cards**: `type` from `card_types.json` (`countsAsAttack`, `removedOnPlay`), cost number | `"X"` | `"unplayable"`, keywords `exhaust`, `retain`, `ethereal`, `innate`, upgrades as patches.
- **Monsters**: intents + phases; patterns `sequence` (with `loopFrom`), `weightedRandom` (with `maxInARow`), `conditional`; phase `enterWhen` + `onEnter` effects (e.g. boss enrages under 50% HP).
- **Dungeon**: per act a generated map (rows, columns, paths, room weights by row band, fixed rows, rules: no consecutive elite/shop/rest, min rows) or a fixed map; encounter pools by tier; event pool; shop. Difficulties scale monster HP/damage, starting gold and the heal after a boss.

## Known simplifications (on purpose, for later phases)

- A player pick inside a card (e.g. "discard 1 of your choice") becomes a pending choice that resolves after the rest of the card's effects.
- Monster block resets at the start of their turn; player block at the start of the player's turn. No "keep block" effects yet.
- No advanced scripting (proposal §5.3): effect ops only.
- Text is English and generated from effects (`describeEffects`); i18n later.

## Content mix (2026-12-18): extra mechanics

Mechanics drawn from the wider roguelike deckbuilder genre (the owner pointed at Card Guardians and Pirates Outlaws as references besides Slay the Spire). They are all data-driven, and names and text are original.

| Mechanic | Where | How |
|---|---|---|
| **Extra costs / Ammo** | card `extraCosts: [{ attribute, amount }]` | The card is only playable if the player attribute is high enough, and it is paid on play. Ammo = attribute `ammo` (max 3, refilled each combat). Reload = `setAttribute add`. |
| **Evade** | status `dodge: true` | Each stack fully dodges one attack hit (from a card or an intent; not statuses, relics, potions or gifts). |
| **Counter / Spiked Shell** | status `retaliate: 'stacks' \| n` | After taking an attack hit, it deals damage back to the attacker. |
| **Marked** | status `consumeOnHit: true` + `incomingDamage add` | Boosts one hit, then disappears. |
| **Lifesteal** | damage op `lifesteal: %`, status `lifesteal: %` | Heals that % of the HP removed. |
| **Bleed** | status hook `onAttack` | The holder loses HP each time it attacks. |
| **Curses** | card `onTurnEndInHand: [...]` | Effects run if the card is still in hand at end of turn (e.g. Cursed Doubloon: lose 2 HP). |
| **Combo** | condition `{ cardsPlayed: { op, value } }` | E.g. bonus damage if 2+ cards were played before this one this turn. |
| **Character HUD attributes** | character `showAttributes: ['ammo']` | Shown in the top bar and on cards ("1 Ammo"). |

New starter content:

- **Lanun**, a second character: a sea raider with cutlass + flintlock (Ammo), evade, counters, bleed, lifesteal, Broadside.
- 10 new statuses and 4 Pendekar cards.
- 6 monsters: Frost Wisp, Reef Crab, Cutthroat, Hex Parrot, and the elites Drowned Captain and Frost Sentinel.
- 4 relics and 2 potions.

Pick the character on the **New run** screen. `run.bat sim` now simulates every character. Bot win rate on Normal: Pendekar ~35%, Lanun ~21%. The bot doesn't plan reloads well, so humans do better with Lanun.
