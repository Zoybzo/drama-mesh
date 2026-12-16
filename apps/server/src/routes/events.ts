import type { ProjectEventType } from '@drama-mesh/shared';
import type { Actor } from '../lib/common.js';
import { actorPayload } from '../lib/common.js';
import type { RouteContext } from './context.js';

/**
 * Persists the revision bump and broadcasts the canonical `project:event`.
 * Every mutating REST handler must call this exactly once per write.
 */
export function publishProjectEvent(
  ctx: RouteContext,
  projectId: string,
  eventType: ProjectEventType,
  payload: unknown,
  actor: Actor,
): number {
  const revision = ctx.store.bumpRevision(projectId) ?? 0;
  ctx.hub.broadcastProjectEvent(projectId, eventType, payload, actorPayload(actor), revision);
  return revision;
}
