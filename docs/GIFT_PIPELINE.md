# Gift pipeline (Phase 3, headless)

Package: `packages/gift-pipeline` (`@tcg/gift-pipeline`). It turns raw TikTok gift events into game actions. It is a pure TypeScript library with an injected clock, so tests run in virtual time. Real TikTok (tiktok-live-connector) plugs in as a `GiftSource` in Phase 4. Phase 3 ships the simulator source and the Gift Lab.

```
TikTok / simulator ─► Normalizer ─► Gift Event Queue (GEQ) ─► Aggregator ─► Mapping (tiers + claims)
     ─► Limiter ─► Pending Action Queue (PAQ) ─► EngineBridge ─► engine reducer (inject at trigger points)
                         ▲                                  │
                  Super Attack controller ◄──────────────────┘          every step journaled (JSONL)
```

## Try it (Windows)

| | |
|---|---|
| Gift Lab (play + simulated gifts) | `run.bat giftlab` or menu **11** |
| All tests (incl. the 10 required scenarios) | `run.bat check` or menu 8 |

Gift Lab commands: a number picks a game option. Other commands:

- `g <viewer> <gift> [qty]` sends one gift.
- `s <viewer> <gift> <count>` sends a streak.
- `t <n>` sets the Super Attack threshold live.
- `pa` / `pg` pause or resume actions / gifts.
- `gifts` lists the built-in gifts.
- `q` quits.

Built-in gifts are rose 1, tiktok 1, heart 5, perfume 20, doughnut 30 and lion 29999. You can also use `custom:Name:coins`. Any viewer name works.

## Components

| File | Job |
|---|---|
| `normalizer.ts` | Converts a raw event into a `GiftEvent`. A streak sends repeated counts, so only the **delta** counts. Dedupes by msgId, or by a stable hash when there is none. Supports coin `giftValueOverrides`. Shows the display name (nickname) and keys by user id (D8). |
| `gift-queue.ts` | GEQ. Buffers while paused. Overflow policy is `spillToJournal`, `dropOldest` or `rejectNew`, with one warning per overflow burst. |
| `aggregator.ts` | Buckets per rule + scope (`viewer` / `community`). Windows: `instant`, `fixed`, `debounce` (idle + maxWait), `session`. Modes: `individual`, `totalValue`, `quantity`, `mixed`, `threshold`, `combo`. |
| `action.ts` | Builds an `ActionInstance` from a rule + aggregate. Formula vars are `coins`, `qty`, `contributors`, `events`, `every`. Label placeholders are `{user} {coins} {qty} {amount}`. |
| `limiter.ts` | Allowed sides, cooldown, `maxValuePerAction`, per-viewer-per-minute, global token bucket, `maxGiftStatusStacks`. |
| `action-queue.ts` | PAQ. Timing is `immediate` or a trigger point. Policies are FIFO or priority. Supports merge, overflow, pause/resume (expiry shifts), expiry → `onExpire`, and host controls (cancel, clear, skipNext, setPriority). |
| `super-attack.ts` | Super Attack controller (D3/D4). |
| `pipeline.ts` | Wires the above, does tier routing/claims, journals each step, and recovers. |
| `bridge.ts` | `EngineBridge`. Runs host commands, injects waiting actions at their trigger, steps immediate actions spaced by `executionDelayMs`, and enforces `playerMinHpFromGifts`. |
| `simulator.ts` | `GiftSimulator`: gift, streak, replayLast, schedule. |
| `journal.ts`, `node.ts` | Memory journal + `JsonlJournal` (batched 250 ms writes; a torn last line is skipped on read). `recover()` rebuilds unfinished gifts, seen ids and fired action ids, so nothing doubles after a crash. |

## Rules file: `live/gift_rules.json`

See `examples/starter-project/live/gift_rules.json` (validated by `parseRuleSet`, Zod).

- `tiers`: the order rules are tried in (default `combo → specificGift → valueThreshold → fallback`).
- `rules[]` fields:
  - `id`, `name`, `enabled`, `tier`, `side` (`helpPlayer` / `helpMonsters` / `neutral`)
  - `filter.gifts`, `aggregation`, `action`, `claim`
  - `table` (optional): id of the gift table it is listed under
- `giftTables[]`: `{ id, title }` in display order (overlay + control panel only, no effect on the game).
- `claim` decides what happens after a rule matches:
  - `exclusive` (default): the gift is consumed, so lower tiers don't see it.
  - `shared`: the gift also counts for others, e.g. a community goal.
  - `firstMatchInTier`.
- Combos are `multiset` or `sequence`, with `withinMs` and `repeatable`, plus a `strategy`:
  - `hold`: gifts wait for the combo; if the window ends, they are released to lower tiers.
  - `parallel`: the lower tier fires too and the combo is a bonus.
  - `retroactive`: pending lower-tier actions are replaced by the combo.
- Threshold `remainder` is `carryOver`, `discard`, `onceThenReset` or `exactOnly`.
- `action` fields:
  - `effects`: the same effect ops as cards, see ENGINE.md.
  - `label`, `timing` (`immediate`, `nextPlayerAttack`, `nextMonsterAttack`, `nextMonsterTurn`, `nextPlayerTurn`, `startOfNextTurn`, `endOfTurn`, `nextRoom`, `nextEncounter`, or `{ trigger, when? }` with any engine trigger point).
  - `priority`, `merge`, `expiryMs`, `onExpire`.
- `queues`, `balancing` and `superAttack` are global settings.

The starter rules include:

- 5 Roses = Heal 10 (combo, hold)
- Rose + Finger Heart = 10 Block (combo, parallel)
- Perfume = +coins damage on the next attack
- Lion = execute (no bosses)
- Community goal: every 30 coins, 8 damage to ALL
- Fallback: coins → damage (debounce 1.5 s, max 40)
- A disabled "help monsters" example

## Super Attack (D3/D4)

- The PAQ count (by default actions, all kinds) is compared with the threshold. When it is `>=` the threshold, the controller is **armed**. You can change the threshold live (`setThreshold`, Gift Lab `t <n>`).
- When armed, the host's next **attack card** fires every queued action. Actions meant for the monster side (`nextMonsterAttack` / `nextMonsterTurn`) are excluded. Then **all monsters skip their next turn, once**. Their intents are kept and statuses still tick.
- It works on bosses unless `allowOnBoss: false`. Pausing actions also freezes the arm. The burst is journaled as `superAttack fired/done`, so a crash in the middle of a burst does not repeat it.

## The 10 required tests (§18) → `test/required-scenarios.test.ts`

1. Individual gifts: 5 separate actions, a streak expands without double counting.
2. Same-viewer aggregation in a window (one 5-coin action), viewers kept apart.
3. Community aggregation (A 2 + B 3 = 5).
4. Mixed gifts (1 + 5 + 20 = 26).
5. Threshold mapping: carry-over, below/at threshold, all remainder policies.
6. Combos: hold, release on timeout, parallel, retroactive.
7. Pending action queue: trigger points, nothing lost.
8. Simultaneous viewers.
9. Queue overflow: policies + warnings.
10. TikTok reconnection: duplicate/replayed events are ignored, the streak delta is correct, and recovery comes from the journal.

There are more tests in `super-attack.test.ts` and `queue-and-limits.test.ts`. There is also a recorded real-LIVE fixture test, which runs when `spikes/.local/recordings` exists and is skipped otherwise.
