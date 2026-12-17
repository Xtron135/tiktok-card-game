/**
 * Commands the engine accepts (from the host's UI, the CLI, tests, or the Pending Action Queue).
 * Every command may carry `inject`: external actions to run if/when a trigger point fires while this
 * command resolves (e.g. gift actions bound to "next player attack", or a Super Attack burst).
 * Injected actions whose trigger point does not fire are reported back as `notTriggered` so the queue keeps them.
 */
import { z } from 'zod';
import { EffectOpSchema, type EffectOp } from './content-schema.ts';
import { TRIGGER_POINTS, type TriggerPoint } from './events.ts';

export type ExternalAction = {
  /** Queue action id, echoed back in `externalResult` events. */
  id: string;
  effects: EffectOp[];
  /** Formula variables, e.g. coins, qty, contributors. */
  vars?: Record<string, number> | undefined;
  /** Monster uid for 'selectedEnemy' targets (else the front enemy). */
  targetMonster?: number | undefined;
};

export const ExternalActionSchema: z.ZodType<ExternalAction> = z.object({
  id: z.string().min(1).max(100),
  effects: z.array(EffectOpSchema).min(1).max(50),
  vars: z.record(z.string(), z.number()).optional(),
  targetMonster: z.number().int().optional(),
}) as unknown as z.ZodType<ExternalAction>;

const Inject = z.partialRecord(z.enum(TRIGGER_POINTS), z.array(ExternalActionSchema).max(500)).optional();
const base = { inject: Inject };

export const CommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('selectNode'), nodeId: z.string(), ...base }),
  z.object({ type: z.literal('playCard'), uid: z.number().int(), target: z.number().int().optional(), ...base }),
  z.object({ type: z.literal('endTurn'), ...base }),
  z.object({ type: z.literal('usePotion'), slot: z.number().int().min(0), target: z.number().int().optional(), ...base }),
  z.object({ type: z.literal('discardPotion'), slot: z.number().int().min(0), ...base }),
  z.object({ type: z.literal('choose'), uids: z.array(z.number().int()), ...base }),
  z.object({ type: z.literal('rewardCard'), index: z.number().int().min(0), ...base }),
  z.object({ type: z.literal('rewardPotion'), ...base }),
  z.object({ type: z.literal('eventChoice'), index: z.number().int().min(0), ...base }),
  z.object({ type: z.literal('shopBuy'), index: z.number().int().min(0), ...base }),
  z.object({ type: z.literal('shopRemoveCard'), ...base }),
  z.object({ type: z.literal('rest'), action: z.enum(['heal', 'upgrade']), ...base }),
  z.object({ type: z.literal('proceed'), ...base }),
  /** Run external actions now (only between commands, i.e. at a safe window). */
  z.object({ type: z.literal('external'), actions: z.array(ExternalActionSchema).min(1).max(500), ...base }),
]);

type WithInject = { inject?: Partial<Record<TriggerPoint, ExternalAction[]>> | undefined };
export type Command = (
  | { type: 'selectNode'; nodeId: string }
  | { type: 'playCard'; uid: number; target?: number | undefined }
  | { type: 'endTurn' }
  | { type: 'usePotion'; slot: number; target?: number | undefined }
  | { type: 'discardPotion'; slot: number }
  | { type: 'choose'; uids: number[] }
  | { type: 'rewardCard'; index: number }
  | { type: 'rewardPotion' }
  | { type: 'eventChoice'; index: number }
  | { type: 'shopBuy'; index: number }
  | { type: 'shopRemoveCard' }
  | { type: 'rest'; action: 'heal' | 'upgrade' }
  | { type: 'proceed' }
  | { type: 'external'; actions: ExternalAction[] }
) & WithInject;

export type CommandType = Command['type'];
