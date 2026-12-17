import type { ProjectEventType } from '@drama-mesh/shared';
import type { Actor } from '../lib/common.js';
import { actorPayload } from '../lib/common.js';
import type { RouteContext } from './context.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(parent: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = parent[key];
  return isRecord(value) ? value : undefined;
}

function stringOf(parent: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!parent) return undefined;
  const value = parent[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

interface ActivityDescriptor {
  actionType: string;
  summary: string;
  entityType?: string;
  entityId?: string;
}

const ENTITY_LABELS: Record<string, string> = {
  episode: '剧集',
  scene: '场次',
  asset: '资产',
  shot: '镜头',
  pin: '审片批注',
};

const ENTITY_OBJECT_KEYS: Record<string, string> = {
  episode: 'episode',
  scene: 'scene',
  asset: 'asset',
  shot: 'shot',
  pin: 'pin',
};

const ENTITY_ID_KEYS: Record<string, string> = {
  episode: 'episodeId',
  scene: 'sceneId',
  asset: 'assetId',
  shot: 'shotId',
  pin: 'pinId',
};

const ENTITY_NAME_KEYS: Record<string, string> = {
  episode: 'title',
  scene: 'heading',
  asset: 'name',
  shot: 'title',
  pin: 'content',
};

const ACTION_VERBS: Record<string, string> = {
  created: '创建了',
  updated: '更新了',
  deleted: '删除了',
  reordered: '调整了',
};

const PIN_ACTION_VERBS: Record<string, string> = {
  created: '添加了',
  updated: '更新了',
  deleted: '删除了',
};

function describeActivity(
  projectId: string,
  eventType: ProjectEventType,
  payload: unknown,
  actorName: string,
): ActivityDescriptor | null {
  const data = isRecord(payload) ? payload : {};
  if (eventType === 'project:updated') {
    const project = recordOf(data, 'project');
    const title = stringOf(project, 'title');
    return {
      actionType: 'project_updated',
      summary: `${actorName} 更新了项目${title ? `《${title}》` : ''}`,
      entityType: 'project',
      entityId: projectId,
    };
  }
  if (eventType === 'breakdown:applied') {
    const episode = recordOf(data, 'episode');
    const episodeId = stringOf(episode, 'id') ?? stringOf(data, 'episodeId');
    const createdShots = Array.isArray(data.createdShots) ? data.createdShots.length : 0;
    const createdAssets = Array.isArray(data.createdAssets) ? data.createdAssets.length : 0;
    const counts = createdShots || createdAssets ? `（${createdShots} 个镜头 / ${createdAssets} 个资产）` : '';
    return {
      actionType: 'breakdown_applied',
      summary: `${actorName} 应用了 AI 分镜拆解${counts}`,
      entityType: 'episode',
      entityId: episodeId,
    };
  }
  const separator = eventType.indexOf(':');
  if (separator <= 0) return null;
  const entity = eventType.slice(0, separator);
  const action = eventType.slice(separator + 1);
  const label = ENTITY_LABELS[entity];
  if (!label) return null;
  const objectKey = ENTITY_OBJECT_KEYS[entity]!;
  const entityObject = recordOf(data, objectKey);
  const entityId = stringOf(entityObject, 'id') ?? stringOf(data, ENTITY_ID_KEYS[entity]!);
  const nameCandidate = stringOf(entityObject, ENTITY_NAME_KEYS[entity]!);
  const name = nameCandidate ? nameCandidate.slice(0, 60) : undefined;
  const actionType = `${entity}_${action}`;
  if (action === 'reordered') {
    const parentEpisodeId = stringOf(data, 'episodeId');
    return {
      actionType,
      summary: `${actorName} 调整了${label}顺序`,
      entityType: entity === 'scene' || entity === 'shot' ? 'episode' : entity,
      entityId: parentEpisodeId ?? entityId,
    };
  }
  const verb = (entity === 'pin' ? PIN_ACTION_VERBS[action] : ACTION_VERBS[action]) ?? `操作了`;
  const suffix = name ? `「${name}」` : '';
  if (entity === 'pin') {
    const shotId = stringOf(data, 'shotId') ?? stringOf(entityObject, 'shotId');
    return {
      actionType,
      summary: `${actorName} ${verb}${label}${suffix}`,
      entityType: 'shot',
      entityId: shotId,
    };
  }
  return {
    actionType,
    summary: `${actorName} ${verb}${label}${suffix}`,
    entityType: entity,
    entityId,
  };
}

const ACTIVITY_EVENT_NAMES = new Set([
  'project:updated',
  'breakdown:applied',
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
]);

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
  preBumpedRevision?: number,
): number {
  const revision = preBumpedRevision ?? ctx.store.bumpRevision(projectId) ?? 0;
  const actorInfo = actorPayload(actor);
  ctx.hub.broadcastProjectEvent(projectId, eventType, payload, actorInfo, revision);
  if (ACTIVITY_EVENT_NAMES.has(eventType)) {
    try {
      const descriptor = describeActivity(projectId, eventType, payload, actorInfo.name || '成员');
      if (descriptor) {
        const activity = ctx.store.addActivity({
          projectId,
          actor: actorInfo,
          actionType: descriptor.actionType,
          summary: descriptor.summary,
          entityType: descriptor.entityType,
          entityId: descriptor.entityId,
        });
        ctx.hub.broadcastActivity(projectId, activity);
      }
    } catch (error) {
      console.warn('[activity] failed to record activity:', error);
    }
  }
  return revision;
}
