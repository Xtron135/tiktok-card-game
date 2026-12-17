import { z } from 'zod';
import { TOPICS } from './topics.ts';

/** Bump when the wire format changes incompatibly. Clients compare it with the server's hello. */
export const PROTOCOL_VERSION = 1;

const v = z.literal(PROTOCOL_VERSION);
const topic = z.enum(TOPICS);

export const HelloSchema = z.object({ v, t: z.literal('hello'), serverVersion: z.string(), buildId: z.string(), topics: z.array(topic) });
export const SubscribeSchema = z.object({ v, t: z.literal('subscribe'), topics: z.array(topic).min(1) });
export const SnapshotSchema = z.object({ v, t: z.literal('snapshot'), topic, seq: z.int().min(0), data: z.unknown() });
export const DeltaSchema = z.object({ v, t: z.literal('delta'), topic, seq: z.int().min(1), ts: z.number(), data: z.unknown() });
export const ResyncSchema = z.object({ v, t: z.literal('resync'), topic });
export const CommandSchema = z.object({ v, t: z.literal('command'), id: z.string().min(1), name: z.string().min(1), args: z.unknown() });
export const CommandResultSchema = z.object({ v, t: z.literal('commandResult'), id: z.string(), ok: z.boolean(), error: z.string().optional() });

export const ServerMessageSchema = z.discriminatedUnion('t', [HelloSchema, SnapshotSchema, DeltaSchema, CommandResultSchema]);
export const ClientMessageSchema = z.discriminatedUnion('t', [SubscribeSchema, ResyncSchema, CommandSchema]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/** Parse an incoming text frame. Never throws: bad frames from a client must not crash the runtime. */
export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const r = ClientMessageSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export function parseServerMessage(raw: string): ServerMessage | null {
  try {
    const r = ServerMessageSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
