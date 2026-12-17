import { z } from 'zod';
import {
  entityTypeSchema,
  frameTargetSchema,
  studioRoleSchema,
  studioTabSchema,
} from './schemas.js';
import { RENDER_JOB_STATUS_VALUES, RENDER_JOB_TYPE_VALUES } from './types.js';

/* -------------------------------------------------------------------------- */
/* Event types                                                                 */
/* -------------------------------------------------------------------------- */

export const PROJECT_EVENT_TYPES = [
  'project:updated',
  'project:deleted',
  'episode:created',
  'episode:updated',
  'episode:deleted',
  'scene:created',
  'scene:updated',
  'scene:deleted',
  'scene:reordered',
  'asset:created',
  'asset:updated',
  'asset:deleted',
  'shot:created',
  'shot:updated',
  'shot:deleted',
  'shot:reordered',
  'pin:created',
  'pin:updated',
  'pin:deleted',
  'breakdown:applied',
  'activity:created',
] as const;

export type ProjectEventType = (typeof PROJECT_EVENT_TYPES)[number];

/* -------------------------------------------------------------------------- */
/* Shared payload schemas                                                      */
/* -------------------------------------------------------------------------- */

export const actorInfoSchema = z.object({
  clientId: z.string().min(1).optional(),
  name: z.string().min(1),
  role: studioRoleSchema,
  color: z.string().min(1),
});

export const peerPresenceSchema = z.object({
  clientId: z.string().min(1),
  projectId: z.string().min(1),
  name: z.string().min(1),
  role: studioRoleSchema,
  color: z.string().min(1),
  activeTab: studioTabSchema,
  activeEpisodeId: z.string().min(1).nullable().optional(),
  activeEntityType: entityTypeSchema.optional(),
  activeEntityId: z.string().min(1).optional(),
  ip: z.string(),
  joinedAt: z.string(),
  lastSeenAt: z.string(),
});

export const entityLockSchema = z.object({
  entityType: entityTypeSchema,
  entityId: z.string().min(1),
  clientId: z.string().min(1),
  holderName: z.string().min(1),
  holderRole: studioRoleSchema,
  holderColor: z.string().min(1),
  acquiredAt: z.string(),
  expiresAt: z.string(),
});

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  actorName: z.string().min(1),
  actorRole: studioRoleSchema,
  actorColor: z.string().min(1),
  content: z.string(),
  shotRefId: z.string().min(1).optional(),
  clientId: z.string().min(1).optional(),
  createdAt: z.string(),
});

export const reviewPinSchema = z.object({
  id: z.string().min(1),
  shotId: z.string().min(1),
  frameTarget: frameTargetSchema,
  xPercent: z.number().min(0).max(100),
  yPercent: z.number().min(0).max(100),
  authorName: z.string().min(1),
  authorRole: studioRoleSchema,
  authorColor: z.string().min(1),
  content: z.string(),
  resolved: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const renderJobSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  episodeId: z.string().min(1),
  type: z.enum(RENDER_JOB_TYPE_VALUES),
  status: z.enum(RENDER_JOB_STATUS_VALUES),
  progress: z.number().min(0).max(100),
  stage: z.string(),
  outputUrl: z.string().optional(),
  error: z.string().optional(),
  shotId: z.string().min(1).optional(),
  totalItems: z.number().int().min(0).optional(),
  completedItems: z.number().int().min(0).optional(),
  failedItemIds: z.array(z.string().min(1)).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/* -------------------------------------------------------------------------- */
/* Client → Server messages                                                    */
/* -------------------------------------------------------------------------- */

export const presenceJoinMessageSchema = z.object({
  type: z.literal('presence:join'),
  payload: z.object({
    clientId: z.string().trim().min(1).max(120),
    projectId: z.string().min(1),
    name: z.string().trim().min(1).max(60),
    role: studioRoleSchema,
    color: z
      .string()
      .trim()
      .regex(/^(#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?|[a-zA-Z]{3,20})$/),
    activeTab: studioTabSchema,
    activeEpisodeId: z.string().min(1).nullable().optional(),
  }),
});

export const presenceUpdateMessageSchema = z.object({
  type: z.literal('presence:update'),
  payload: z.object({
    activeTab: studioTabSchema,
    activeEpisodeId: z.string().min(1).nullable().optional(),
    activeEntityType: entityTypeSchema.nullable().optional(),
    activeEntityId: z.string().min(1).nullable().optional(),
  }),
});

export const lockAcquireMessageSchema = z.object({
  type: z.literal('lock:acquire'),
  payload: z.object({
    entityType: entityTypeSchema,
    entityId: z.string().min(1),
    /** Directors may force-takeover an expired/held lock. */
    force: z.boolean().optional(),
  }),
});

export const lockReleaseMessageSchema = z.object({
  type: z.literal('lock:release'),
  payload: z.object({
    entityType: entityTypeSchema,
    entityId: z.string().min(1),
  }),
});

export const chatSendMessageSchema = z.object({
  type: z.literal('chat:send'),
  payload: z.object({
    content: z.string().trim().min(1).max(2000),
    shotRefId: z.string().min(1).nullable().optional(),
  }),
});

export const syncPingMessageSchema = z.object({
  type: z.literal('sync:ping'),
  payload: z.object({
    ts: z.number(),
  }),
});

export const clientWsMessageSchema = z.discriminatedUnion('type', [
  presenceJoinMessageSchema,
  presenceUpdateMessageSchema,
  lockAcquireMessageSchema,
  lockReleaseMessageSchema,
  chatSendMessageSchema,
  syncPingMessageSchema,
]);

export type ClientWsMessage = z.infer<typeof clientWsMessageSchema>;
export type PresenceJoinMessage = z.infer<typeof presenceJoinMessageSchema>;
export type PresenceUpdateMessage = z.infer<typeof presenceUpdateMessageSchema>;
export type LockAcquireMessage = z.infer<typeof lockAcquireMessageSchema>;
export type LockReleaseMessage = z.infer<typeof lockReleaseMessageSchema>;
export type ChatSendMessage = z.infer<typeof chatSendMessageSchema>;
export type SyncPingMessage = z.infer<typeof syncPingMessageSchema>;

/* -------------------------------------------------------------------------- */
/* Server → Client messages                                                    */
/* -------------------------------------------------------------------------- */

export const presenceStateMessageSchema = z.object({
  type: z.literal('presence:state'),
  payload: z.object({
    peers: z.array(peerPresenceSchema),
    locks: z.array(entityLockSchema),
    serverRevision: z.number().int().min(0),
  }),
});

export const lockResultMessageSchema = z.object({
  type: z.literal('lock:result'),
  payload: z.object({
    ok: z.boolean(),
    entityType: entityTypeSchema,
    entityId: z.string().min(1),
    holder: entityLockSchema.optional(),
  }),
});

export const projectEventMessageSchema = z.object({
  type: z.literal('project:event'),
  payload: z.object({
    revision: z.number().int().min(0),
    eventType: z.enum(PROJECT_EVENT_TYPES),
    actor: actorInfoSchema,
    payload: z.unknown(),
    timestamp: z.string(),
  }),
});

export const chatMessageServerSchema = z.object({
  type: z.literal('chat:message'),
  payload: z.object({
    message: chatMessageSchema,
  }),
});

export const renderProgressMessageSchema = z.object({
  type: z.literal('render:progress'),
  payload: z.object({
    job: renderJobSchema,
  }),
});

export const syncPongMessageSchema = z.object({
  type: z.literal('sync:pong'),
  payload: z.object({
    ts: z.number(),
    serverTs: z.number(),
  }),
});

export const errorServerMessageSchema = z.object({
  type: z.literal('error'),
  payload: z.object({
    code: z.string().min(1),
    message: z.string(),
  }),
});

export const serverWsMessageSchema = z.discriminatedUnion('type', [
  presenceStateMessageSchema,
  lockResultMessageSchema,
  projectEventMessageSchema,
  chatMessageServerSchema,
  renderProgressMessageSchema,
  syncPongMessageSchema,
  errorServerMessageSchema,
]);

export type ServerWsMessage = z.infer<typeof serverWsMessageSchema>;
export type PresenceStateMessage = z.infer<typeof presenceStateMessageSchema>;
export type LockResultMessage = z.infer<typeof lockResultMessageSchema>;
export type ProjectEventMessage = z.infer<typeof projectEventMessageSchema>;
export type ChatMessageServer = z.infer<typeof chatMessageServerSchema>;
export type RenderProgressMessage = z.infer<typeof renderProgressMessageSchema>;
export type SyncPongMessage = z.infer<typeof syncPongMessageSchema>;
export type ErrorServerMessage = z.infer<typeof errorServerMessageSchema>;

/* -------------------------------------------------------------------------- */
/* Parsers                                                                     */
/* -------------------------------------------------------------------------- */

function decodeUtf8Json(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

function normalizeWsInput(input: unknown): unknown {
  if (typeof input === 'string') {
    try {
      return JSON.parse(input) as unknown;
    } catch {
      return null;
    }
  }
  if (input instanceof Uint8Array) {
    return decodeUtf8Json(input);
  }
  if (input instanceof ArrayBuffer) {
    return decodeUtf8Json(new Uint8Array(input));
  }
  if (ArrayBuffer.isView(input)) {
    return decodeUtf8Json(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
  }
  if (Array.isArray(input)) {
    if (input.length === 0) return input;
    if (input.every((chunk) => chunk instanceof Uint8Array)) {
      const chunks = input as Uint8Array[];
      const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return decodeUtf8Json(merged);
    }
    if (input.every((chunk) => chunk instanceof ArrayBuffer)) {
      const chunks = input as ArrayBuffer[];
      const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        const bytes = new Uint8Array(chunk);
        merged.set(bytes, offset);
        offset += bytes.byteLength;
      }
      return decodeUtf8Json(merged);
    }
    return input;
  }
  return input;
}

/**
 * Validates a Client→Server message. Accepts either a plain object, a JSON
 * string, or a Uint8Array/Buffer payload. Returns `null` when malformed.
 */
export function parseClientWsMessage(input: unknown): ClientWsMessage | null {
  const result = clientWsMessageSchema.safeParse(normalizeWsInput(input));
  return result.success ? result.data : null;
}

/**
 * Validates a Server→Client message. Accepts either a plain object, a JSON
 * string, or a Uint8Array/Buffer payload. Returns `null` when malformed.
 */
export function parseServerWsMessage(input: unknown): ServerWsMessage | null {
  const result = serverWsMessageSchema.safeParse(normalizeWsInput(input));
  return result.success ? result.data : null;
}

