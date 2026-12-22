import { create } from 'zustand';
import type {
  ActivityLog,
  AiBreakdownInput,
  Asset,
  BatchGenerateAssetsInput,
  BatchGenerateShotsInput,
  ChatMessage,
  CompiledShotPrompt,
  CreateAssetInput,
  CreateEpisodeInput,
  CreatePinInput,
  CreateProjectInput,
  CreateSceneInput,
  CreateShotInput,
  EntityLock,
  EntityType,
  Episode,
  ExportMp4Options,
  FrameTarget,
  GenerateAssetImageInput,
  HealthInfo,
  NetworkInfo,
  PeerPresence,
  Project,
  ProjectBundle,
  ProjectSummary,
  ProviderSettingsInput,
  ProviderSettingsPublic,
  RenderJob,
  ReviewPin,
  ScriptScene,
  SelectShotTakeInput,
  Shot,
  StudioTab,
  UpdateAssetInput,
  UpdateEpisodeInput,
  UpdatePinInput,
  UpdateProjectInput,
  UpdateSceneInput,
  UpdateShotInput,
} from '@drama-mesh/shared';
import {
  extractLastFrame as extractShotLastFrame,
  retryFailedJob as retryFailedRenderJobApi,
} from '../lib/api-director';
import {
  api,
  ApiError,
  setLockConflictHandler,
  setPinRequiredHandler,
  type LockConflictInfo,
  type ProviderKind,
} from '../lib/api';
import {
  clearStoredRoomPin,
  getLocalIdentity,
  getStoredRoomPin,
  saveLocalIdentity,
  setStoredRoomPin,
  type LocalIdentity,
} from '../lib/identity';
import { messageOf, roleLabel } from '../lib/ui';
import {
  defaultStageForTab,
  isStoryboardStage,
  stageToTab,
  type WorkflowStage,
} from '../lib/workflow';
import {
  StudioWsClient,
  type WsStatus,
} from '../lib/ws-client';
import type {
  ProjectEventMessage,
  ServerWsMessage,
} from '@drama-mesh/shared';

export interface ToastItem {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message: string;
}

export interface StudioState {
  /* Bootstrap & global */
  bootstrapped: boolean;
  health: HealthInfo | null;
  networkInfo: NetworkInfo | null;
  identity: LocalIdentity;
  roomPin: string;

  /* Project hall */
  projects: ProjectSummary[];
  projectsLoading: boolean;

  /* Active project workspace */
  bundle: ProjectBundle | null;
  bundleLoading: boolean;
  activeTab: StudioTab;
  activeStage: WorkflowStage;
  activeEpisodeId: string | null;
  selectedShotId: string | null;
  activeEntity: { type: EntityType; id: string } | null;

  /* LAN collaboration */
  peers: PeerPresence[];
  locks: EntityLock[];
  wsStatus: WsStatus;
  rttMs: number | null;
  chatDrawerOpen: boolean;
  unreadChatCount: number;

  /* Render / export */
  renderJob: RenderJob | null;
  renderJobs: Record<string, RenderJob>;
  lockConflict: LockConflictInfo | null;

  /* Modal & drawer flags */
  lanModalOpen: boolean;
  settingsModalOpen: boolean;
  pinModalOpen: boolean;
  pinRequired: boolean;
  pinError: string | null;
  pinSubmitting: boolean;

  /* AI providers */
  providers: ProviderSettingsPublic | null;
  providersLoading: boolean;

  /* Toasts */
  toasts: ToastItem[];

  /* Actions */
  bootstrap: () => Promise<void>;
  loadHealth: () => Promise<void>;
  loadNetworkInfo: () => Promise<void>;
  loadProjects: () => Promise<void>;

  openProject: (projectId: string, tab?: StudioTab) => Promise<boolean>;
  refreshBundle: () => Promise<void>;
  closeProject: () => void;
  createProject: (input: CreateProjectInput) => Promise<Project | null>;
  updateProject: (projectId: string, input: UpdateProjectInput) => Promise<Project | null>;
  deleteProject: (projectId: string) => Promise<boolean>;

  setActiveTab: (tab: StudioTab) => void;
  setActiveStage: (stage: WorkflowStage) => void;
  setActiveEpisodeId: (episodeId: string) => void;
  selectShot: (shotId: string | null) => void;
  setActiveEntity: (type: EntityType | null, id: string | null) => void;
  clearActiveEntity: (type: EntityType, id: string) => void;
  jumpToShot: (shotId: string) => void;
  updateIdentity: (patch: Partial<Pick<LocalIdentity, 'name' | 'role' | 'color'>>) => void;

  acquireLock: (entityType: EntityType, entityId: string, force?: boolean) => boolean;
  releaseLock: (entityType: EntityType, entityId: string) => void;

  createEpisode: (input: {
    title: string;
    synopsis?: string;
    episodeNumber?: number;
    bgmVolume?: number;
  }) => Promise<Episode | null>;
  updateEpisode: (
    episodeId: string,
    patch: UpdateEpisodeInput,
    options?: { silent?: boolean },
  ) => Promise<Episode | null>;
  deleteEpisode: (episodeId: string) => Promise<boolean>;

  createScene: (episodeId: string, input: CreateSceneInput) => Promise<ScriptScene | null>;
  updateScene: (sceneId: string, patch: UpdateSceneInput) => Promise<ScriptScene | null>;
  deleteScene: (sceneId: string) => Promise<boolean>;
  reorderScenes: (episodeId: string, ids: string[]) => Promise<boolean>;

  createAsset: (input: CreateAssetInput) => Promise<Asset | null>;
  updateAsset: (
    assetId: string,
    patch: UpdateAssetInput,
    options?: { silent?: boolean },
  ) => Promise<Asset | null>;
  deleteAsset: (assetId: string) => Promise<boolean>;
  generateAssetImage: (
    assetId: string,
    input?: GenerateAssetImageInput,
  ) => Promise<Asset | null>;
  uploadFile: (
    file: File,
  ) => Promise<{ url: string; filename: string; mimeType: string; size: number } | null>;

  createShot: (episodeId: string, input: CreateShotInput) => Promise<Shot | null>;
  updateShot: (
    shotId: string,
    patch: UpdateShotInput,
    options?: { silent?: boolean; successMessage?: string },
  ) => Promise<Shot | null>;
  deleteShot: (shotId: string) => Promise<boolean>;
  reorderShots: (episodeId: string, ids: string[]) => Promise<boolean>;
  claimShot: (shotId: string) => Promise<Shot | null>;
  generateShotFrame: (
    shotId: string,
    frame: FrameTarget,
  ) => Promise<{ shot: Shot; compiledPrompt: string | CompiledShotPrompt } | null>;
  generateShotVideo: (shotId: string) => Promise<Shot | null>;
  generateShotAudio: (shotId: string) => Promise<Shot | null>;
  selectShotTake: (shotId: string, input: SelectShotTakeInput) => Promise<Shot | null>;
  extractLastFrameToShot: (sourceShotId: string, targetShotId: string) => Promise<Shot | null>;
  retryFailedRenderJob: (jobId: string) => Promise<RenderJob | null>;
  startBatchGenerateShots: (
    episodeId: string,
    input: BatchGenerateShotsInput,
  ) => Promise<RenderJob | null>;
  startBatchGenerateAssets: (input: BatchGenerateAssetsInput) => Promise<RenderJob | null>;
  loadEpisodeJobs: (episodeId: string) => Promise<void>;

  createPin: (shotId: string, input: CreatePinInput) => Promise<ReviewPin | null>;
  updatePin: (pinId: string, patch: UpdatePinInput) => Promise<ReviewPin | null>;
  deletePin: (pinId: string) => Promise<boolean>;

  runBreakdown: (input: AiBreakdownInput, episodeId?: string | null) => Promise<boolean>;
  polishScript: (
    text: string,
    instruction?: string,
  ) => Promise<{ polishedText: string; highlights: string[]; engine: string } | null>;

  startEpisodeMp4Export: (
    episodeId: string,
    options?: ExportMp4Options,
  ) => Promise<RenderJob | null>;
  refreshRenderJob: (jobId: string) => Promise<void>;
  resolveLockConflict: (force: boolean) => void;

  loadProviders: () => Promise<void>;
  saveProviders: (input: ProviderSettingsInput) => Promise<ProviderSettingsPublic | null>;
  testProvider: (
    kind: ProviderKind,
  ) => Promise<{ ok: boolean; message: string; latencyMs: number } | null>;

  setRoomPin: (pin: string | null) => Promise<boolean>;
  verifyRoomPin: (pin: string) => Promise<boolean>;

  setLanModalOpen: (open: boolean) => void;
  setSettingsModalOpen: (open: boolean) => void;
  setChatDrawerOpen: (open: boolean) => void;
  toggleChatDrawer: () => void;
  sendChatMessage: (content: string, shotRefId?: string | null) => boolean;

  pushToast: (input: Omit<ToastItem, 'id'>) => string;
  dismissToast: (id: string) => void;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers                                                                */
/* -------------------------------------------------------------------------- */

function sortEpisodes(episodes: Episode[]): Episode[] {
  return [...episodes].sort(
    (a, b) =>
      a.orderIndex - b.orderIndex ||
      a.episodeNumber - b.episodeNumber ||
      a.id.localeCompare(b.id),
  );
}

function sortScenes(scenes: ScriptScene[]): ScriptScene[] {
  return [...scenes].sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
}

function sortShots(shots: Shot[]): Shot[] {
  return [...shots].sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index === -1) return [...list, item];
  const next = [...list];
  next[index] = item;
  return next;
}

function upsertMany<T extends { id: string }>(list: T[], items: T[]): T[] {
  if (items.length === 0) return list;
  let next = list;
  for (const item of items) {
    next = upsertById(next, item);
  }
  return next;
}

function normalizeBundle(bundle: ProjectBundle): ProjectBundle {
  return {
    ...bundle,
    episodes: sortEpisodes(bundle.episodes ?? []),
    scenes: sortScenes(bundle.scenes ?? []),
    assets: bundle.assets ?? [],
    shots: sortShots(bundle.shots ?? []),
    pins: bundle.pins ?? [],
    activities: bundle.activities ?? [],
    chatMessages: bundle.chatMessages ?? [],
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickObject<T>(payload: unknown, keys: string[]): T | null {
  const record = asRecord(payload);
  if (!record) return null;
  for (const key of keys) {
    const candidate = record[key];
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      return candidate as T;
    }
  }
  if (typeof record.id === 'string') return payload as T;
  return null;
}

function pickArray<T>(payload: unknown, keys: string[]): T[] | null {
  if (Array.isArray(payload)) return payload as T[];
  const record = asRecord(payload);
  if (!record) return null;
  for (const key of keys) {
    const candidate = record[key];
    if (Array.isArray(candidate)) return candidate as T[];
  }
  return null;
}

function pickStringArray(payload: unknown, keys: string[]): string[] | null {
  const record = asRecord(payload);
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
      return value as string[];
    }
  }
  return null;
}

function pickDeletedId(payload: unknown): string | null {
  if (typeof payload === 'string') return payload;
  const record = asRecord(payload);
  if (!record) return null;
  for (const key of ['deletedId', 'id', 'sceneId', 'shotId', 'assetId', 'episodeId', 'pinId']) {
    const value = record[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

function entityTypeLabel(type: EntityType): string {
  switch (type) {
    case 'scene':
      return '场次';
    case 'asset':
      return '资产';
    case 'shot':
    default:
      return '镜头';
  }
}

/** Latest render job (by updatedAt) belonging to a shot. */
export function findShotRenderJob(
  jobs: Record<string, RenderJob>,
  shotId: string | null | undefined,
): RenderJob | null {
  if (!shotId) return null;
  return (
    Object.values(jobs)
      .filter((job) => job.shotId === shotId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
  );
}

/** Latest job for an episode, optionally filtered by job type. */
export function findEpisodeRenderJob(
  jobs: Record<string, RenderJob>,
  episodeId: string | null | undefined,
  type?: RenderJob['type'],
): RenderJob | null {
  if (!episodeId) return null;
  return (
    Object.values(jobs)
      .filter((job) => job.episodeId === episodeId && (!type || job.type === type))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null
  );
}

/** All jobs (newest first) for an episode. */
export function listEpisodeRenderJobs(
  jobs: Record<string, RenderJob>,
  episodeId: string | null | undefined,
): RenderJob[] {
  if (!episodeId) return [];
  return Object.values(jobs)
    .filter((job) => job.episodeId === episodeId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function findBlockingLock(
  locks: EntityLock[],
  clientId: string,
  entityType: EntityType,
  entityId: string,
): EntityLock | null {
  return (
    locks.find(
      (lock) =>
        lock.entityType === entityType &&
        lock.entityId === entityId &&
        lock.clientId !== clientId,
    ) ?? null
  );
}

/* -------------------------------------------------------------------------- */
/* Module-level WebSocket + lock bookkeeping                                   */
/* -------------------------------------------------------------------------- */

let wsClient: StudioWsClient | null = null;
let activeWsProjectId: string | null = null;
const pendingLockRequests = new Map<string, { force: boolean; silent?: boolean }>();
const heldLockKeys = new Set<string>();
let lockRenewalTimer: number | null = null;
const LOCK_RENEW_INTERVAL_MS = 12_000;
let refreshingBundle = false;
let openProjectSeq = 0;
let resolveLockConflictResolver: ((force: boolean) => void) | null = null;

function clearPendingLockConflict(force = false): void {
  const resolve = resolveLockConflictResolver;
  resolveLockConflictResolver = null;
  resolve?.(force);
}

function pickRenderJob(value: unknown): RenderJob | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    !record.id ||
    typeof record.projectId !== 'string' ||
    !record.projectId ||
    typeof record.type !== 'string' ||
    typeof record.status !== 'string'
  ) {
    return null;
  }
  return value as RenderJob;
}

function lockKeyOf(entityType: EntityType, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function clearLockRenewalTimer(): void {
  if (lockRenewalTimer !== null) {
    window.clearInterval(lockRenewalTimer);
    lockRenewalTimer = null;
  }
}

/** Re-acquires every lock we currently own well before the server's 30s TTL. */
function startLockRenewalTimer(): void {
  if (lockRenewalTimer !== null) return;
  lockRenewalTimer = window.setInterval(() => {
    if (heldLockKeys.size === 0) {
      clearLockRenewalTimer();
      return;
    }
    if (!wsClient || !wsClient.isConnected()) return;
    for (const key of [...heldLockKeys]) {
      const separator = key.indexOf(':');
      if (separator <= 0) continue;
      const entityType = key.slice(0, separator) as EntityType;
      const entityId = key.slice(separator + 1);
      if (!entityId) continue;
      pendingLockRequests.set(key, { force: false, silent: true });
      const sent = wsClient.sendLockAcquire(entityType, entityId, false);
      if (!sent) pendingLockRequests.delete(key);
    }
  }, LOCK_RENEW_INTERVAL_MS);
}

function resetHeldLocks(): void {
  heldLockKeys.clear();
  clearLockRenewalTimer();
}

/* -------------------------------------------------------------------------- */
/* Store                                                                       */
/* -------------------------------------------------------------------------- */

export const useStudioStore = create<StudioState>((set, get) => {
  const pushToast: StudioState['pushToast'] = (input) => {
    const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ toasts: [...state.toasts, { id, ...input }].slice(-5) }));
    window.setTimeout(
      () => {
        get().dismissToast(id);
      },
      input.tone === 'error' ? 6000 : 4200,
    );
    return id;
  };

  const reportError = (error: unknown, fallback: string) => {
    if (error instanceof ApiError && error.status === 401) return;
    pushToast({ tone: 'error', title: '操作未完成', message: messageOf(error, fallback) });
  };

  const bumpRevision = (bundle: ProjectBundle, revision: number): ProjectBundle => ({
    ...bundle,
    project: { ...bundle.project, revision: Math.max(bundle.project.revision, revision) },
  });

  const sendPresenceUpdate = () => {
    const state = get();
    if (!wsClient || !state.bundle) return;
    const tab: StudioTab = state.activeTab === 'hall' ? 'script' : state.activeTab;
    wsClient.sendPresenceUpdate({
      activeTab: tab,
      activeEpisodeId: state.activeEpisodeId,
      activeEntityType: state.activeEntity?.type ?? null,
      activeEntityId: state.activeEntity?.id ?? null,
    });
  };

  const sendPresenceJoin = () => {
    const state = get();
    const projectId = state.bundle?.project.id;
    if (!wsClient || !projectId) return;
    const tab: StudioTab = state.activeTab === 'hall' ? 'script' : state.activeTab;
    wsClient.sendPresenceJoin({
      clientId: state.identity.clientId,
      projectId,
      name: state.identity.name,
      role: state.identity.role,
      color: state.identity.color,
      activeTab: tab,
      activeEpisodeId: state.activeEpisodeId,
    });
    if (state.activeEntity) {
      sendPresenceUpdate();
    }
  };

  const releaseLocksForDeletedEntities = (
    isDeleted: (entityType: EntityType, entityId: string) => boolean,
  ): EntityLock[] => {
    const state = get();
    const candidateKeys = new Set<string>();
    for (const key of heldLockKeys) candidateKeys.add(key);
    for (const key of pendingLockRequests.keys()) candidateKeys.add(key);
    for (const lock of state.locks) {
      if (isDeleted(lock.entityType, lock.entityId)) {
        candidateKeys.add(lockKeyOf(lock.entityType, lock.entityId));
      }
    }
    for (const key of candidateKeys) {
      const separator = key.indexOf(':');
      if (separator <= 0) continue;
      const entityType = key.slice(0, separator) as EntityType;
      const entityId = key.slice(separator + 1);
      if (!isDeleted(entityType, entityId)) continue;
      const ownedLocally =
        heldLockKeys.has(key) ||
        state.locks.some(
          (lock) =>
            lock.entityType === entityType &&
            lock.entityId === entityId &&
            lock.clientId === state.identity.clientId,
        );
      if (ownedLocally) wsClient?.sendLockRelease(entityType, entityId);
      pendingLockRequests.delete(key);
      heldLockKeys.delete(key);
    }
    if (heldLockKeys.size === 0) clearLockRenewalTimer();
    return state.locks.filter((lock) => !isDeleted(lock.entityType, lock.entityId));
  };

  const stopWs = () => {
    activeWsProjectId = null;
    const client = wsClient;
    wsClient = null;
    client?.disconnect();
  };

  const startWs = (projectId: string) => {
    stopWs();
    activeWsProjectId = projectId;
    wsClient = new StudioWsClient({
      onStatus: (status) => {
        if (activeWsProjectId !== projectId) return;
        if (status === 'connected') {
          set({ wsStatus: 'connected' });
          sendPresenceJoin();
        } else if (status === 'connecting' || status === 'reconnecting') {
          set({ wsStatus: status, rttMs: status === 'reconnecting' ? null : get().rttMs });
        } else {
          set({ wsStatus: 'idle', rttMs: null });
        }
      },
      onMessage: (message) => {
        if (activeWsProjectId === projectId) handleServerMessage(message);
      },
      onRtt: (rttMs) => {
        if (activeWsProjectId === projectId) set({ rttMs });
      },
    });
    set({ wsStatus: 'connecting' });
    wsClient.connect(projectId, getStoredRoomPin() || null);
  };

  const applyRenderJob = (job: RenderJob) => {
    const state = get();
    const previous = state.renderJobs[job.id];
    const renderJobs = { ...state.renderJobs, [job.id]: job };
    set({ renderJobs, renderJob: job });
    if (!previous || previous.status === job.status) return;
    if (job.status === 'completed') {
      if (job.type === 'episode_mp4') {
        pushToast({
          tone: 'success',
          title: '成片渲染完成',
          message: job.outputUrl ? 'MP4 已生成，可在时间轴预览并下载。' : '整集 MP4 渲染已完成。',
        });
      } else if (job.type === 'shot_video') {
        pushToast({
          tone: 'success',
          title: '镜头视频生成完成',
          message: '镜头运镜视频已就绪，可继续审片或合成。',
        });
      } else if (job.type.startsWith('batch_')) {
        const total = job.totalItems ?? job.completedItems;
        const failedCount = job.failedItemIds?.length ?? 0;
        pushToast({
          tone: failedCount > 0 ? 'warning' : 'success',
          title: failedCount > 0 ? '批量生成部分完成' : '批量生成完成',
          message:
            failedCount > 0
              ? `已完成 ${job.completedItems ?? 0} / ${total ?? '—'} 项，${failedCount} 项失败，可在任务条中仅重试失败项。`
              : total !== undefined
                ? `批量任务已完成 ${job.completedItems ?? total} / ${total} 项素材。`
                : '批量素材生成任务已完成。',
        });
      } else {
        pushToast({ tone: 'success', title: '素材生成完成', message: '渲染任务已完成。' });
      }
    } else if (job.status === 'failed') {
      const title =
        job.type === 'episode_mp4'
          ? '成片渲染失败'
          : job.type.startsWith('batch_')
            ? '批量生成失败'
            : job.type === 'shot_video'
              ? '镜头视频生成失败'
              : '渲染失败';
      const failedCount = job.failedItemIds?.length ?? 0;
      pushToast({
        tone: 'error',
        title,
        message:
          (job.error || job.stage || '请检查 FFmpeg 环境与素材后重试。') +
          (failedCount > 0 ? `（${failedCount} 项失败，可仅重试失败项）` : ''),
      });
    }
  };

  const notifyFallback = (engine?: string, fallbackReason?: string) => {
    if (!fallbackReason) return;
    pushToast({
      tone: 'warning',
      title: '已回退本地离线引擎',
      message: engine ? `${fallbackReason}（当前引擎：${engine}）` : fallbackReason,
    });
  };

  const applyProjectEvent = (event: ProjectEventMessage) => {
    const { eventType, payload, revision } = event.payload;
    const state = get();
    const current = state.bundle;
    if (!current) return;

    if (eventType === 'project:deleted') {
      const deletedId = pickDeletedId(payload);
      if (deletedId && deletedId === current.project.id) {
        pushToast({
          tone: 'warning',
          title: '项目已被删除',
          message: `《${current.project.title}》已被其他成员删除，已返回项目大厅。`,
        });
        get().closeProject();
      }
      return;
    }

    let bundle: ProjectBundle = current;
    let activeEpisodeOverride: string | null | undefined;
    let needsRefresh = false;
    let frameJobOverride: RenderJob | null = null;
    let locksOverride: EntityLock[] | undefined;

    switch (eventType) {
      case 'project:updated': {
        const project = pickObject<Project>(payload, ['project']);
        if (project && project.id === current.project.id) {
          bundle = {
            ...current,
            project: { ...project, revision: Math.max(project.revision, revision) },
          };
        }
        break;
      }
      case 'episode:created':
      case 'episode:updated': {
        const episode = pickObject<Episode>(payload, ['episode']);
        if (episode && episode.projectId === current.project.id) {
          bundle = {
            ...current,
            episodes: sortEpisodes(upsertById(current.episodes, episode)),
          };
        }
        break;
      }
      case 'episode:deleted': {
        const id = pickDeletedId(payload);
        if (id) {
          const removedShotIds = new Set(
            current.shots.filter((shot) => shot.episodeId === id).map((shot) => shot.id),
          );
          bundle = {
            ...current,
            episodes: current.episodes.filter((episode) => episode.id !== id),
            scenes: current.scenes.filter((scene) => scene.episodeId !== id),
            shots: current.shots.filter((shot) => shot.episodeId !== id),
            pins: current.pins.filter((pin) => !removedShotIds.has(pin.shotId)),
          };
        }
        break;
      }
      case 'scene:created':
      case 'scene:updated': {
        const scene = pickObject<ScriptScene>(payload, ['scene']);
        if (scene) {
          bundle = {
            ...current,
            scenes: sortScenes(upsertById(current.scenes, scene)),
          };
        }
        break;
      }
      case 'scene:deleted': {
        const id = pickDeletedId(payload);
        if (id) {
          bundle = {
            ...current,
            scenes: current.scenes.filter((scene) => scene.id !== id),
            shots: current.shots.map((shot) =>
              shot.sceneId === id ? { ...shot, sceneId: undefined } : shot,
            ),
          };
        }
        break;
      }
      case 'scene:reordered': {
        const scenes = pickArray<ScriptScene>(payload, ['scenes', 'items']);
        if (scenes) {
          const ordered = scenes.map((scene, index) => ({
            ...scene,
            orderIndex: typeof scene.orderIndex === 'number' ? scene.orderIndex : index,
          }));
          bundle = {
            ...current,
            scenes: sortScenes(upsertMany(current.scenes, ordered)),
          };
        } else {
          const ids = pickStringArray(payload, ['ids', 'sceneIds']);
          if (ids) {
            const orderMap = new Map(ids.map((id, index) => [id, index]));
            bundle = {
              ...current,
              scenes: sortScenes(
                current.scenes.map((scene) =>
                  orderMap.has(scene.id)
                    ? { ...scene, orderIndex: orderMap.get(scene.id)! }
                    : scene,
                ),
              ),
            };
          } else {
            needsRefresh = true;
          }
        }
        break;
      }
      case 'asset:created':
      case 'asset:updated': {
        const asset = pickObject<Asset>(payload, ['asset']);
        if (asset) {
          bundle = { ...current, assets: upsertById(current.assets, asset) };
        }
        break;
      }
      case 'asset:deleted': {
        const id = pickDeletedId(payload);
        if (id) {
          bundle = {
            ...current,
            assets: current.assets.filter((asset) => asset.id !== id),
            shots: current.shots.map((shot) => {
              const nextBound = shot.boundAssetIds.filter((assetId) => assetId !== id);
              const nextSpeaker = shot.speakerAssetId === id ? undefined : shot.speakerAssetId;
              if (
                nextBound.length === shot.boundAssetIds.length &&
                nextSpeaker === shot.speakerAssetId
              ) {
                return shot;
              }
              return { ...shot, boundAssetIds: nextBound, speakerAssetId: nextSpeaker };
            }),
          };
        }
        break;
      }
      case 'shot:created':
      case 'shot:updated': {
        const shot = pickObject<Shot>(payload, ['shot']);
        if (shot) {
          bundle = { ...current, shots: sortShots(upsertById(current.shots, shot)) };
        }
        break;
      }
      case 'shot:deleted': {
        const id = pickDeletedId(payload);
        if (id) {
          bundle = {
            ...current,
            shots: current.shots.filter((shot) => shot.id !== id),
            pins: current.pins.filter((pin) => pin.shotId !== id),
          };
        }
        break;
      }
      case 'shot:reordered': {
        const shots = pickArray<Shot>(payload, ['shots', 'items']);
        if (shots) {
          const ordered = shots.map((shot, index) => ({
            ...shot,
            orderIndex: typeof shot.orderIndex === 'number' ? shot.orderIndex : index,
          }));
          bundle = { ...current, shots: sortShots(upsertMany(current.shots, ordered)) };
        } else {
          const ids = pickStringArray(payload, ['ids', 'shotIds']);
          if (ids) {
            const orderMap = new Map(ids.map((id, index) => [id, index]));
            bundle = {
              ...current,
              shots: sortShots(
                current.shots.map((shot) =>
                  orderMap.has(shot.id)
                    ? { ...shot, orderIndex: orderMap.get(shot.id)! }
                    : shot,
                ),
              ),
            };
          } else {
            needsRefresh = true;
          }
        }
        break;
      }
      case 'pin:created':
      case 'pin:updated': {
        const pin = pickObject<ReviewPin>(payload, ['pin']);
        if (pin) {
          bundle = { ...current, pins: upsertById(current.pins, pin) };
        }
        break;
      }
      case 'pin:deleted': {
        const id = pickDeletedId(payload);
        if (id) {
          bundle = { ...current, pins: current.pins.filter((pin) => pin.id !== id) };
        }
        break;
      }
      case 'breakdown:applied': {
        const record = asRecord(payload) ?? {};
        const rawEpisode =
          record.episode && typeof record.episode === 'object'
            ? (record.episode as Episode)
            : null;
        const episode =
          rawEpisode && typeof rawEpisode.id === 'string' && rawEpisode.id ? rawEpisode : null;
        const scenes = Array.isArray(record.scenes)
          ? (record.scenes as ScriptScene[]).filter(
              (scene) => Boolean(scene) && typeof scene === 'object' && typeof scene.id === 'string',
            )
          : [];
        const createdAssets = Array.isArray(record.createdAssets)
          ? (record.createdAssets as Asset[]).filter(
              (asset) => Boolean(asset) && typeof asset === 'object' && typeof asset.id === 'string',
            )
          : Array.isArray(record.assets)
            ? (record.assets as Asset[]).filter(
                (asset) => Boolean(asset) && typeof asset === 'object' && typeof asset.id === 'string',
              )
            : [];
        const createdShots = Array.isArray(record.createdShots)
          ? (record.createdShots as Shot[]).filter(
              (shot) => Boolean(shot) && typeof shot === 'object' && typeof shot.id === 'string',
            )
          : Array.isArray(record.shots)
            ? (record.shots as Shot[]).filter(
                (shot) => Boolean(shot) && typeof shot === 'object' && typeof shot.id === 'string',
              )
            : [];
        const frameJob = pickRenderJob(record.frameJob);
        if (frameJob && frameJob.projectId === current.project.id) {
          frameJobOverride = frameJob;
        }

        if (episode || scenes.length > 0 || createdAssets.length > 0 || createdShots.length > 0) {
          const episodes = episode ? sortEpisodes(upsertById(current.episodes, episode)) : current.episodes;
          if (episode && (!state.activeEpisodeId || state.activeEpisodeId === episode.id)) {
            activeEpisodeOverride = episode.id;
          }
          const replacesEpisode =
            Boolean(episode) &&
            (record.autoCreateShots === true ||
              record.replaceEpisode === true ||
              record.replacesEpisode === true ||
              (record.autoCreateShots !== false && createdShots.length > 0));
          if (replacesEpisode && episode) {
            const removedSceneIds = new Set(
              current.scenes
                .filter((scene) => scene.episodeId === episode.id)
                .map((scene) => scene.id),
            );
            const removedShotIds = new Set(
              current.shots
                .filter((shot) => shot.episodeId === episode.id)
                .map((shot) => shot.id),
            );
            const remainingScenes = current.scenes.filter(
              (scene) => scene.episodeId !== episode.id,
            );
            const remainingShots = current.shots.filter((shot) => shot.episodeId !== episode.id);
            locksOverride = releaseLocksForDeletedEntities(
              (entityType, entityId) =>
                (entityType === 'scene' && removedSceneIds.has(entityId)) ||
                (entityType === 'shot' && removedShotIds.has(entityId)),
            );
            bundle = {
              ...current,
              episodes,
              scenes: sortScenes(upsertMany(remainingScenes, scenes)),
              assets: upsertMany(current.assets, createdAssets),
              shots: sortShots(upsertMany(remainingShots, createdShots)),
              pins: current.pins.filter((pin) => !removedShotIds.has(pin.shotId)),
            };
          } else {
            bundle = {
              ...current,
              episodes,
              scenes: sortScenes(upsertMany(current.scenes, scenes)),
              assets: upsertMany(current.assets, createdAssets),
              shots: sortShots(upsertMany(current.shots, createdShots)),
            };
          }
        }
        // AI breakdown can rewrite a whole episode; pull the canonical snapshot once,
        // debounced so a local runBreakdown call does not double-fetch alongside WS.
        window.setTimeout(() => {
          const latest = get();
          if (latest.bundle?.project.id === current.project.id) {
            void latest.refreshBundle();
          }
        }, 120);
        needsRefresh = false;
        break;
      }
      case 'activity:created': {
        const activity = pickObject<ActivityLog>(payload, ['activity']);
        if (activity && typeof activity.id === 'string') {
          bundle = {
            ...current,
            activities: [activity, ...current.activities.filter((item) => item.id !== activity.id)].slice(
              0,
              120,
            ),
          };
        }
        break;
      }
      default:
        break;
    }

    if (bundle === current && eventType !== 'activity:created') {
      needsRefresh = true;
    }
    if (needsRefresh) {
      window.setTimeout(() => {
        const latest = get();
        if (latest.bundle?.project.id === current.project.id) {
          void latest.refreshBundle();
        }
      }, 120);
    }

    bundle = bumpRevision(bundle, revision);

    let nextActiveEpisodeId = activeEpisodeOverride ?? state.activeEpisodeId;
    if (
      nextActiveEpisodeId &&
      !bundle.episodes.some((episode) => episode.id === nextActiveEpisodeId)
    ) {
      nextActiveEpisodeId = bundle.episodes[0]?.id ?? null;
    } else if (!nextActiveEpisodeId && bundle.episodes.length > 0) {
      nextActiveEpisodeId = bundle.episodes[0]?.id ?? null;
    }

    let nextSelectedShotId = state.selectedShotId;
    if (
      nextSelectedShotId &&
      !bundle.shots.some((shot) => shot.id === nextSelectedShotId)
    ) {
      nextSelectedShotId = null;
    }

    let nextActiveEntity = state.activeEntity;
    if (nextActiveEntity) {
      const exists =
        (nextActiveEntity.type === 'shot' &&
          bundle.shots.some((shot) => shot.id === nextActiveEntity!.id)) ||
        (nextActiveEntity.type === 'scene' &&
          bundle.scenes.some((scene) => scene.id === nextActiveEntity!.id)) ||
        (nextActiveEntity.type === 'asset' &&
          bundle.assets.some((asset) => asset.id === nextActiveEntity!.id));
      if (!exists) nextActiveEntity = null;
    }

    set({
      bundle,
      activeEpisodeId: nextActiveEpisodeId,
      selectedShotId: nextSelectedShotId,
      activeEntity: nextActiveEntity,
      ...(locksOverride ? { locks: locksOverride } : {}),
    });
    if (frameJobOverride) {
      applyRenderJob(frameJobOverride);
    }
  };

  const handleServerMessage = (message: ServerWsMessage) => {
    switch (message.type) {
      case 'presence:state': {
        const { peers, locks, serverRevision } = message.payload;
        const state = get();
        set({ peers, locks });
        const localRevision = state.bundle?.project.revision ?? 0;
        if (state.bundle && serverRevision > localRevision) {
          void get().refreshBundle();
        }
        break;
      }
      case 'lock:result': {
        const { ok, entityType, entityId, holder } = message.payload;
        const key = `${entityType}:${entityId}`;
        const pending = pendingLockRequests.get(key);
        pendingLockRequests.delete(key);
        const state = get();
        if (ok) {
          heldLockKeys.add(key);
          startLockRenewalTimer();
          const now = new Date();
          const selfLock: EntityLock = {
            entityType,
            entityId,
            clientId: state.identity.clientId,
            holderName: state.identity.name,
            holderRole: state.identity.role,
            holderColor: state.identity.color,
            acquiredAt: now.toISOString(),
            expiresAt: new Date(now.getTime() + 30_000).toISOString(),
          };
          const others = state.locks.filter(
            (lock) => !(lock.entityType === entityType && lock.entityId === entityId),
          );
          set({ locks: [...others, selfLock] });
          if (pending?.force) {
            pushToast({
              tone: 'success',
              message: `已强制接管该${entityTypeLabel(entityType)}的编辑权`,
            });
          }
        } else {
          heldLockKeys.delete(key);
          if (holder) {
            const others = state.locks.filter(
              (lock) => !(lock.entityType === entityType && lock.entityId === entityId),
            );
            set({ locks: [...others, holder] });
            pushToast({
              tone: 'warning',
              title: '编辑锁冲突',
              message: `${roleLabel(holder.holderRole)}·${holder.holderName} 正在编辑此${entityTypeLabel(entityType)}`,
            });
          } else {
            set({
              locks: state.locks.filter(
                (lock) =>
                  !(
                    lock.entityType === entityType &&
                    lock.entityId === entityId &&
                    lock.clientId === state.identity.clientId
                  ),
              ),
            });
            pushToast({
              tone: 'warning',
              title: pending?.silent ? '编辑锁已失效' : '编辑锁冲突',
              message: `该${entityTypeLabel(entityType)}正在被其他成员编辑，请稍后再试。`,
            });
          }
        }
        break;
      }
      case 'project:event': {
        applyProjectEvent(message);
        break;
      }
      case 'chat:message': {
        const incoming = message.payload.message;
        const state = get();
        if (!state.bundle || incoming.projectId !== state.bundle.project.id) break;
        if (state.bundle.chatMessages.some((item) => item.id === incoming.id)) break;
        const chatMessages: ChatMessage[] = [...state.bundle.chatMessages, incoming].slice(-300);
        const isSelf =
          incoming.clientId && state.identity.clientId
            ? incoming.clientId === state.identity.clientId
            : incoming.actorName === state.identity.name &&
              incoming.actorColor === state.identity.color;
        const unread =
          state.chatDrawerOpen || isSelf ? state.unreadChatCount : state.unreadChatCount + 1;
        set({ bundle: { ...state.bundle, chatMessages }, unreadChatCount: unread });
        break;
      }
      case 'render:progress': {
        applyRenderJob(message.payload.job);
        break;
      }
      case 'error': {
        const { code, message: errorMessage } = message.payload;
        const detail = typeof errorMessage === 'string' ? errorMessage.trim() : '';
        pushToast({
          tone: 'error',
          title: '协作服务错误',
          message: detail || `协作服务返回错误（${code}）`,
        });
        if (code === 'PIN_REQUIRED' && !get().pinModalOpen) {
          set({ pinModalOpen: true, pinRequired: true, pinError: null });
        }
        break;
      }
      case 'sync:pong':
      default:
        break;
    }
  };

  const consumeEntryStage = (): 'outline' | 'script' | null => {
    try {
      const raw = window.sessionStorage.getItem('dramamesh.entry_stage');
      if (raw === null) return null;
      window.sessionStorage.removeItem('dramamesh.entry_stage');
      return raw === 'outline' || raw === 'script' ? raw : null;
    } catch {
      return null;
    }
  };

  const resolveEntryStage = (bundle: ProjectBundle, tab: StudioTab): WorkflowStage => {
    const entryStage = consumeEntryStage();
    if (entryStage) return entryStage;
    if (tab !== 'script' && tab !== 'hall') {
      return defaultStageForTab(tab, null);
    }
    const hasOutline = Boolean(
      bundle.project.outline && bundle.project.outline.episodes.length > 0,
    );
    if (bundle.scenes.length > 0) return 'script';
    if (!hasOutline && bundle.episodes.length === 0) return 'outline';
    return 'script';
  };

  const activateBundle = (rawBundle: ProjectBundle, tab: StudioTab) => {
    clearPendingLockConflict();
    stopWs();
    pendingLockRequests.clear();
    resetHeldLocks();
    const bundle = normalizeBundle(rawBundle);
    const activeStage = resolveEntryStage(bundle, tab);
    set({
      bundle,
      activeTab: stageToTab(activeStage),
      activeStage,
      activeEpisodeId: bundle.episodes[0]?.id ?? null,
      selectedShotId: null,
      activeEntity: null,
      peers: [],
      locks: [],
      renderJob: null,
      renderJobs: {},
      lockConflict: null,
      unreadChatCount: 0,
      chatDrawerOpen: false,
      rttMs: null,
      wsStatus: 'connecting',
    });
    startWs(bundle.project.id);
  };

  const initialState = {
    bootstrapped: false,
    health: null as HealthInfo | null,
    networkInfo: null as NetworkInfo | null,
    identity: getLocalIdentity(),
    roomPin: getStoredRoomPin(),
    projects: [] as ProjectSummary[],
    projectsLoading: false,
    bundle: null as ProjectBundle | null,
    bundleLoading: false,
    activeTab: 'hall' as StudioTab,
    activeStage: 'outline' as WorkflowStage,
    activeEpisodeId: null as string | null,
    selectedShotId: null as string | null,
    activeEntity: null as { type: EntityType; id: string } | null,
    peers: [] as PeerPresence[],
    locks: [] as EntityLock[],
    wsStatus: 'idle' as WsStatus,
    rttMs: null as number | null,
    chatDrawerOpen: false,
    unreadChatCount: 0,
    renderJob: null as RenderJob | null,
    renderJobs: {} as Record<string, RenderJob>,
    lockConflict: null as LockConflictInfo | null,
    lanModalOpen: false,
    settingsModalOpen: false,
    pinModalOpen: false,
    pinRequired: false,
    pinError: null as string | null,
    pinSubmitting: false,
    providers: null as ProviderSettingsPublic | null,
    providersLoading: false,
    toasts: [] as ToastItem[],
  };

  return {
    ...initialState,
    pushToast,
    dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),

    /* ------------------------------ Bootstrap ------------------------------ */
    bootstrap: async () => {
      if (get().bootstrapped) return;
      set({ bootstrapped: true });
      await Promise.all([get().loadHealth(), get().loadNetworkInfo(), get().loadProjects()]);
    },

    loadHealth: async () => {
      try {
        const health = await api.getHealth();
        set({ health });
      } catch {
        // Health is best-effort; the hall still renders offline hints.
      }
    },

    loadNetworkInfo: async () => {
      try {
        const networkInfo = await api.getNetworkInfo();
        set({ networkInfo });
      } catch {
        // PIN gate is raised by api.ts when required.
      }
    },

    loadProjects: async () => {
      set({ projectsLoading: true });
      try {
        const { projects } = await api.listProjects();
        set({ projects, projectsLoading: false });
      } catch (error) {
        set({ projectsLoading: false });
        if (!(error instanceof ApiError && error.status === 401)) {
          reportError(error, '加载项目列表失败');
        }
      }
    },

    /* ------------------------------ Projects ------------------------------- */
    openProject: async (projectId, tab = 'script') => {
      const seq = ++openProjectSeq;
      set({ bundleLoading: true });
      try {
        const bundle = await api.getProject(projectId);
        if (seq !== openProjectSeq) return false;
        activateBundle(bundle, tab);
        return true;
      } catch (error) {
        if (seq !== openProjectSeq) return false;
        reportError(error, '打开项目失败');
        return false;
      } finally {
        if (seq === openProjectSeq) set({ bundleLoading: false });
      }
    },

    refreshBundle: async () => {
      const currentBundle = get().bundle;
      if (!currentBundle || refreshingBundle) return;
      refreshingBundle = true;
      try {
        const fresh = await api.getProject(currentBundle.project.id);
        const state = get();
        if (!state.bundle || state.bundle.project.id !== fresh.project.id) return;
        const normalized = normalizeBundle(fresh);
        const selectedShotId =
          state.selectedShotId && normalized.shots.some((shot) => shot.id === state.selectedShotId)
            ? state.selectedShotId
            : null;
        const activeEpisodeId =
          state.activeEpisodeId &&
          normalized.episodes.some((episode) => episode.id === state.activeEpisodeId)
            ? state.activeEpisodeId
            : (normalized.episodes[0]?.id ?? null);
        set({ bundle: normalized, selectedShotId, activeEpisodeId });
      } catch (error) {
        reportError(error, '同步最新项目数据失败');
      } finally {
        refreshingBundle = false;
      }
    },

    closeProject: () => {
      openProjectSeq += 1;
      clearPendingLockConflict();
      const state = get();
      if (wsClient && state.bundle) {
        for (const lock of state.locks) {
          if (lock.clientId === state.identity.clientId) {
            wsClient.sendLockRelease(lock.entityType, lock.entityId);
          }
        }
      }
      stopWs();
      pendingLockRequests.clear();
      resetHeldLocks();
      set({
        bundle: null,
        bundleLoading: false,
        activeTab: 'hall',
        activeStage: 'outline',
        activeEpisodeId: null,
        selectedShotId: null,
        activeEntity: null,
        peers: [],
        locks: [],
        renderJob: null,
        renderJobs: {},
        lockConflict: null,
        wsStatus: 'idle',
        rttMs: null,
        unreadChatCount: 0,
        chatDrawerOpen: false,
      });
      void get().loadProjects();
    },

    createProject: async (input) => {
      try {
        const { project, bundle } = await api.createProject(input);
        activateBundle(bundle, 'script');
        pushToast({ tone: 'success', title: '新项目已开机', message: `《${project.title}》已创建，开始你的短剧制作吧。` });
        void get().loadProjects();
        return project;
      } catch (error) {
        reportError(error, '创建项目失败');
        return null;
      }
    },

    updateProject: async (projectId, input) => {
      try {
        const { project } = await api.updateProject(projectId, input);
        const state = get();
        if (state.bundle && state.bundle.project.id === project.id) {
          set({ bundle: { ...state.bundle, project } });
        }
        set((s) => ({
          projects: s.projects.map((item) =>
            item.id === project.id ? { ...item, ...project } : item,
          ),
        }));
        pushToast({ tone: 'success', message: '项目信息已更新' });
        return project;
      } catch (error) {
        reportError(error, '更新项目失败');
        return null;
      }
    },

    deleteProject: async (projectId) => {
      try {
        await api.deleteProject(projectId);
        set((state) => ({ projects: state.projects.filter((item) => item.id !== projectId) }));
        if (get().bundle?.project.id === projectId) {
          get().closeProject();
        }
        pushToast({ tone: 'success', message: '项目已删除' });
        return true;
      } catch (error) {
        reportError(error, '删除项目失败');
        return false;
      }
    },

    /* --------------------------- Navigation & presence --------------------- */
    setActiveTab: (tab) => {
      if (tab === 'hall') {
        get().closeProject();
        return;
      }
      if (!get().bundle) return;
      const activeStage = defaultStageForTab(tab, get().activeStage);
      set({ activeTab: tab, activeStage });
      sendPresenceUpdate();
    },

    setActiveStage: (stage) => {
      if (!get().bundle) return;
      set({ activeStage: stage, activeTab: stageToTab(stage) });
      sendPresenceUpdate();
    },

    setActiveEpisodeId: (episodeId) => {
      const state = get();
      if (!state.bundle || state.activeEpisodeId === episodeId) return;
      if (!state.bundle.episodes.some((episode) => episode.id === episodeId)) return;
      set({ activeEpisodeId: episodeId, selectedShotId: null, activeEntity: null });
      sendPresenceUpdate();
    },

    selectShot: (shotId) => {
      const state = get();
      if (state.selectedShotId === shotId) return;
      set({
        selectedShotId: shotId,
        activeEntity: shotId ? { type: 'shot', id: shotId } : null,
      });
      sendPresenceUpdate();
    },

    setActiveEntity: (type, id) => {
      if (type && id) {
        set({ activeEntity: { type, id } });
      } else {
        set({ activeEntity: null });
      }
      sendPresenceUpdate();
    },

    clearActiveEntity: (type, id) => {
      const current = get().activeEntity;
      if (current && current.type === type && current.id === id) {
        set({ activeEntity: null });
        sendPresenceUpdate();
      }
    },

    jumpToShot: (shotId) => {
      const state = get();
      if (!state.bundle) return;
      const shot = state.bundle.shots.find((item) => item.id === shotId);
      if (!shot) {
        pushToast({ tone: 'warning', message: '引用的镜头已不存在，可能已被删除。' });
        return;
      }
      set({
        activeTab: 'storyboard',
        activeStage: isStoryboardStage(state.activeStage) ? state.activeStage : 'keyframes',
        activeEpisodeId: shot.episodeId,
      });
      sendPresenceUpdate();
      get().selectShot(shotId);
    },

    updateIdentity: (patch) => {
      const next = saveLocalIdentity(patch);
      set({ identity: next });
      if (wsClient && wsClient.isConnected()) {
        sendPresenceJoin();
        pushToast({ tone: 'success', message: '剧组身份已更新并广播给在线成员' });
      } else {
        pushToast({ tone: 'success', message: '剧组身份已保存' });
      }
    },

    /* ------------------------------- Locks --------------------------------- */
    acquireLock: (entityType, entityId, force = false) => {
      if (!wsClient || !wsClient.isConnected()) return false;
      const key = lockKeyOf(entityType, entityId);
      pendingLockRequests.set(key, { force });
      const sent = wsClient.sendLockAcquire(entityType, entityId, force);
      if (!sent) pendingLockRequests.delete(key);
      return sent;
    },

    releaseLock: (entityType, entityId) => {
      const key = lockKeyOf(entityType, entityId);
      pendingLockRequests.delete(key);
      heldLockKeys.delete(key);
      if (heldLockKeys.size === 0) clearLockRenewalTimer();
      wsClient?.sendLockRelease(entityType, entityId);
      set((state) => ({
        locks: state.locks.filter(
          (lock) =>
            !(
              lock.entityType === entityType &&
              lock.entityId === entityId &&
              lock.clientId === state.identity.clientId
            ),
        ),
      }));
    },

    /* ------------------------------ Episodes ------------------------------- */
    createEpisode: async (input) => {
      const bundle = get().bundle;
      if (!bundle) return null;
      const originProjectId = bundle.project.id;
      try {
        const maxOrder = bundle.episodes.reduce((max, episode) => Math.max(max, episode.orderIndex), -1);
        const payload: CreateEpisodeInput = {
          title: input.title.trim(),
          synopsis: input.synopsis ?? '',
          episodeNumber: input.episodeNumber,
          orderIndex: maxOrder + 1,
          bgmVolume: input.bgmVolume ?? 0.8,
        };
        const { episode, revision } = await api.createEpisode(bundle.project.id, payload);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return episode;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            episodes: sortEpisodes(upsertById(current.episodes, episode)),
          },
          activeEpisodeId: episode.id,
          selectedShotId: null,
          activeEntity: null,
        });
        sendPresenceUpdate();
        pushToast({ tone: 'success', message: `已创建分集《${episode.title}》` });
        return episode;
      } catch (error) {
        reportError(error, '创建分集失败');
        return null;
      }
    },

    updateEpisode: async (episodeId, patch, options) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { episode, revision } = await api.updateEpisode(episodeId, patch);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return episode;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            episodes: sortEpisodes(upsertById(current.episodes, episode)),
          },
        });
        if (!options?.silent) {
          pushToast({ tone: 'success', message: '分集信息已保存' });
        }
        return episode;
      } catch (error) {
        reportError(error, '更新分集失败');
        return null;
      }
    },

    deleteEpisode: async (episodeId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { revision } = await api.deleteEpisode(episodeId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        const removedSceneIds = new Set(
          current.scenes.filter((scene) => scene.episodeId === episodeId).map((scene) => scene.id),
        );
        const removedShotIds = new Set(
          current.shots.filter((shot) => shot.episodeId === episodeId).map((shot) => shot.id),
        );
        const episodes = sortEpisodes(current.episodes.filter((episode) => episode.id !== episodeId));
        let activeEpisodeId = get().activeEpisodeId;
        if (activeEpisodeId === episodeId) {
          activeEpisodeId = episodes[0]?.id ?? null;
        }
        let selectedShotId = get().selectedShotId;
        if (selectedShotId && removedShotIds.has(selectedShotId)) selectedShotId = null;
        const previousActiveEntity = get().activeEntity;
        let activeEntity = previousActiveEntity;
        if (
          activeEntity &&
          ((activeEntity.type === 'shot' && removedShotIds.has(activeEntity.id)) ||
            (activeEntity.type === 'scene' && removedSceneIds.has(activeEntity.id)))
        ) {
          activeEntity = null;
        }
        const locks = releaseLocksForDeletedEntities(
          (entityType, entityId) =>
            (entityType === 'shot' && removedShotIds.has(entityId)) ||
            (entityType === 'scene' && removedSceneIds.has(entityId)),
        );
        set({
          bundle: {
            ...bumpRevision(current, revision),
            episodes,
            scenes: current.scenes.filter((scene) => scene.episodeId !== episodeId),
            shots: current.shots.filter((shot) => shot.episodeId !== episodeId),
            pins: current.pins.filter((pin) => !removedShotIds.has(pin.shotId)),
          },
          activeEpisodeId,
          selectedShotId,
          activeEntity,
          locks,
        });
        if (activeEntity !== previousActiveEntity) sendPresenceUpdate();
        pushToast({ tone: 'success', message: '分集已删除' });
        return true;
      } catch (error) {
        reportError(error, '删除分集失败');
        return false;
      }
    },

    /* ------------------------------- Scenes -------------------------------- */
    createScene: async (episodeId, input) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { scene, revision } = await api.createScene(episodeId, input);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return scene;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            scenes: sortScenes(upsertById(current.scenes, scene)),
          },
        });
        pushToast({ tone: 'success', message: '新场次已创建' });
        return scene;
      } catch (error) {
        reportError(error, '创建场次失败');
        return null;
      }
    },

    updateScene: async (sceneId, patch) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { scene, revision } = await api.updateScene(sceneId, patch);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return scene;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            scenes: sortScenes(upsertById(current.scenes, scene)),
          },
        });
        pushToast({ tone: 'success', message: '场次已保存' });
        return scene;
      } catch (error) {
        reportError(error, '保存场次失败');
        return null;
      }
    },

    deleteScene: async (sceneId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { revision } = await api.deleteScene(sceneId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        const previousActiveEntity = get().activeEntity;
        const activeEntity =
          previousActiveEntity?.type === 'scene' && previousActiveEntity.id === sceneId
            ? null
            : previousActiveEntity;
        const locks = releaseLocksForDeletedEntities(
          (entityType, entityId) => entityType === 'scene' && entityId === sceneId,
        );
        set({
          bundle: {
            ...bumpRevision(current, revision),
            scenes: current.scenes.filter((scene) => scene.id !== sceneId),
            shots: current.shots.map((shot) =>
              shot.sceneId === sceneId ? { ...shot, sceneId: undefined } : shot,
            ),
          },
          activeEntity,
          locks,
        });
        if (activeEntity !== previousActiveEntity) sendPresenceUpdate();
        pushToast({ tone: 'success', message: '场次已删除' });
        return true;
      } catch (error) {
        reportError(error, '删除场次失败');
        return false;
      }
    },

    reorderScenes: async (episodeId, ids) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { scenes, revision } = await api.reorderScenes(episodeId, ids);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        let nextScenes = current.scenes;
        if (scenes.length > 0) {
          nextScenes = sortScenes(upsertMany(current.scenes, scenes));
        } else {
          const orderMap = new Map(ids.map((id, index) => [id, index]));
          nextScenes = sortScenes(
            current.scenes.map((scene) =>
              orderMap.has(scene.id) ? { ...scene, orderIndex: orderMap.get(scene.id)! } : scene,
            ),
          );
        }
        set({ bundle: { ...bumpRevision(current, revision), scenes: nextScenes } });
        return true;
      } catch (error) {
        reportError(error, '场次排序失败');
        return false;
      }
    },

    /* ------------------------------- Assets -------------------------------- */
    createAsset: async (input) => {
      const bundle = get().bundle;
      if (!bundle) return null;
      const originProjectId = bundle.project.id;
      try {
        const { asset, revision } = await api.createAsset(bundle.project.id, input);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return asset;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            assets: upsertById(current.assets, asset),
          },
        });
        pushToast({ tone: 'success', message: `资产「${asset.name}」已建档` });
        return asset;
      } catch (error) {
        reportError(error, '创建资产失败');
        return null;
      }
    },

    updateAsset: async (assetId, patch, options) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { asset, revision } = await api.updateAsset(assetId, patch);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return asset;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            assets: upsertById(current.assets, asset),
          },
        });
        if (!options?.silent) {
          pushToast({ tone: 'success', message: '资产资料已保存' });
        }
        return asset;
      } catch (error) {
        reportError(error, '保存资产失败');
        return null;
      }
    },

    deleteAsset: async (assetId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { revision } = await api.deleteAsset(assetId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        const previousActiveEntity = get().activeEntity;
        const activeEntity =
          previousActiveEntity?.type === 'asset' && previousActiveEntity.id === assetId
            ? null
            : previousActiveEntity;
        const locks = releaseLocksForDeletedEntities(
          (entityType, entityId) => entityType === 'asset' && entityId === assetId,
        );
        set({
          bundle: {
            ...bumpRevision(current, revision),
            assets: current.assets.filter((asset) => asset.id !== assetId),
            shots: current.shots.map((shot) => {
              const nextBound = shot.boundAssetIds.filter((id) => id !== assetId);
              const nextSpeaker =
                shot.speakerAssetId === assetId ? undefined : shot.speakerAssetId;
              if (
                nextBound.length === shot.boundAssetIds.length &&
                nextSpeaker === shot.speakerAssetId
              ) {
                return shot;
              }
              return { ...shot, boundAssetIds: nextBound, speakerAssetId: nextSpeaker };
            }),
          },
          activeEntity,
          locks,
        });
        if (activeEntity !== previousActiveEntity) sendPresenceUpdate();
        pushToast({ tone: 'success', message: '资产已删除' });
        return true;
      } catch (error) {
        reportError(error, '删除资产失败');
        return false;
      }
    },

    generateAssetImage: async (assetId, input) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const res = await api.generateAssetImage(assetId, input);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return res.asset;
        set({
          bundle: {
            ...bumpRevision(current, res.revision),
            assets: upsertById(current.assets, res.asset),
          },
        });
        notifyFallback(res.engine, res.fallbackReason);
        pushToast({ tone: 'success', message: `「${res.asset.name}」定妆视觉卡已生成` });
        return res.asset;
      } catch (error) {
        reportError(error, '生成定妆视觉卡失败');
        return null;
      }
    },

    uploadFile: async (file) => {
      try {
        return await api.upload(file);
      } catch (error) {
        reportError(error, '上传文件失败');
        return null;
      }
    },

    /* -------------------------------- Shots -------------------------------- */
    createShot: async (episodeId, input) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { shot, revision } = await api.createShot(episodeId, input);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return shot;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            shots: sortShots(upsertById(current.shots, shot)),
          },
        });
        pushToast({ tone: 'success', message: `镜头「${shot.title}」已添加` });
        return shot;
      } catch (error) {
        reportError(error, '创建镜头失败');
        return null;
      }
    },

    updateShot: async (shotId, patch, options) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { shot, revision } = await api.updateShot(shotId, patch);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return shot;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            shots: sortShots(upsertById(current.shots, shot)),
          },
        });
        if (!options?.silent) {
          pushToast({ tone: 'success', message: options?.successMessage ?? '镜头设置已保存' });
        }
        return shot;
      } catch (error) {
        reportError(error, '保存镜头失败');
        return null;
      }
    },

    deleteShot: async (shotId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { revision } = await api.deleteShot(shotId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        const selectedShotId = get().selectedShotId === shotId ? null : get().selectedShotId;
        const activeEntity =
          get().activeEntity?.type === 'shot' && get().activeEntity?.id === shotId
            ? null
            : get().activeEntity;
        const locks = releaseLocksForDeletedEntities(
          (entityType, entityId) => entityType === 'shot' && entityId === shotId,
        );
        set({
          bundle: {
            ...bumpRevision(current, revision),
            shots: current.shots.filter((shot) => shot.id !== shotId),
            pins: current.pins.filter((pin) => pin.shotId !== shotId),
          },
          selectedShotId,
          activeEntity,
          locks,
        });
        sendPresenceUpdate();
        pushToast({ tone: 'success', message: '镜头已删除' });
        return true;
      } catch (error) {
        reportError(error, '删除镜头失败');
        return false;
      }
    },

    reorderShots: async (episodeId, ids) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { shots, revision } = await api.reorderShots(episodeId, ids);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        let nextShots = current.shots;
        if (shots.length > 0) {
          nextShots = sortShots(upsertMany(current.shots, shots));
        } else {
          const orderMap = new Map(ids.map((id, index) => [id, index]));
          nextShots = sortShots(
            current.shots.map((shot) =>
              orderMap.has(shot.id) ? { ...shot, orderIndex: orderMap.get(shot.id)! } : shot,
            ),
          );
        }
        set({ bundle: { ...bumpRevision(current, revision), shots: nextShots } });
        return true;
      } catch (error) {
        reportError(error, '镜头排序失败');
        return false;
      }
    },

    claimShot: async (shotId) => {
      const identity = get().identity;
      const originProjectId = get().bundle?.project.id;
      try {
        const { shot, revision } = await api.claimShot(shotId, {
          assigneeName: identity.name,
          assigneeRole: identity.role,
        });
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return shot;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            shots: sortShots(upsertById(current.shots, shot)),
          },
        });
        pushToast({
          tone: 'success',
          message: `${roleLabel(identity.role)}·${identity.name} 已认领镜头「${shot.title}」`,
        });
        return shot;
      } catch (error) {
        reportError(error, '认领镜头失败');
        return null;
      }
    },

    generateShotFrame: async (shotId, frame) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const res = await api.generateShotFrame(shotId, frame);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) {
          return { shot: res.shot, compiledPrompt: res.compiledPrompt };
        }
        set({
          bundle: {
            ...bumpRevision(current, res.revision),
            shots: sortShots(upsertById(current.shots, res.shot)),
          },
        });
        notifyFallback(res.engine, res.fallbackReason);
        pushToast({
          tone: 'success',
          message: `${frame === 'start' ? '首帧' : '尾帧'}关键帧已生成`,
        });
        return { shot: res.shot, compiledPrompt: res.compiledPrompt };
      } catch (error) {
        reportError(error, '生成关键帧失败');
        return null;
      }
    },

    generateShotVideo: async (shotId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const res = await api.generateShotVideo(shotId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return res.shot;
        set({
          bundle: {
            ...bumpRevision(current, res.revision),
            shots: sortShots(upsertById(current.shots, res.shot)),
          },
        });
        applyRenderJob(res.job);
        notifyFallback(res.engine, res.fallbackReason);
        pushToast({ tone: 'success', message: '镜头运镜视频已提交生成' });
        return res.shot;
      } catch (error) {
        reportError(error, '生成镜头视频失败');
        return null;
      }
    },

    generateShotAudio: async (shotId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const res = await api.generateShotAudio(shotId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return res.shot;
        set({
          bundle: {
            ...bumpRevision(current, res.revision),
            shots: sortShots(upsertById(current.shots, res.shot)),
          },
        });
        notifyFallback(res.engine, res.fallbackReason);
        pushToast({ tone: 'success', message: '角色配音已生成' });
        return res.shot;
      } catch (error) {
        reportError(error, '生成角色配音失败');
        return null;
      }
    },

    selectShotTake: async (shotId, input) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { shot, revision } = await api.selectShotTake(shotId, input);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return shot;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            shots: sortShots(upsertById(current.shots, shot)),
          },
        });
        pushToast({ tone: 'success', message: '已切换镜头素材版本' });
        return shot;
      } catch (error) {
        reportError(error, '切换素材版本失败');
        return null;
      }
    },

    extractLastFrameToShot: async (sourceShotId, targetShotId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const result = await extractShotLastFrame(sourceShotId, targetShotId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return result.shot;
        set({
          bundle: {
            ...bumpRevision(current, result.revision),
            shots: sortShots(upsertById(current.shots, result.shot)),
          },
        });
        pushToast({
          tone: 'success',
          title: '尾帧已衔接',
          message: '已从上一镜视频抽取尾帧，并写入本镜首帧。',
        });
        return result.shot;
      } catch (error) {
        reportError(error, '从上一镜视频抽取尾帧失败');
        return null;
      }
    },

    retryFailedRenderJob: async (jobId) => {
      try {
        const { job } = await retryFailedRenderJobApi(jobId);
        applyRenderJob(job);
        pushToast({
          tone: 'info',
          title: '已提交失败项重试',
          message: '后台正在仅重试失败条目，可在进度条查看实时状态。',
        });
        return job;
      } catch (error) {
        reportError(error, '重试批量失败项失败');
        return null;
      }
    },

    startBatchGenerateShots: async (episodeId, input) => {
      try {
        const { job } = await api.batchGenerateShots(episodeId, input);
        applyRenderJob(job);
        pushToast({
          tone: 'info',
          title: '批量生成已提交',
          message: `后台正在批量处理，可在进度条查看实时状态。`,
        });
        return job;
      } catch (error) {
        reportError(error, '提交批量镜头生成失败');
        return null;
      }
    },

    startBatchGenerateAssets: async (input) => {
      const bundle = get().bundle;
      if (!bundle) return null;
      try {
        const { job } = await api.batchGenerateAssets(bundle.project.id, input);
        applyRenderJob(job);
        pushToast({
          tone: 'info',
          title: '批量定妆已提交',
          message: '后台正在为缺失定妆卡的资产生成视觉卡。',
        });
        return job;
      } catch (error) {
        reportError(error, '提交批量定妆生成失败');
        return null;
      }
    },

    loadEpisodeJobs: async (episodeId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { jobs } = await api.getEpisodeJobs(episodeId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return;
        set((state) => {
          const next = { ...state.renderJobs };
          for (const job of jobs) next[job.id] = job;
          return { renderJobs: next };
        });
      } catch {
        // Jobs list is best-effort; WS progress remains authoritative.
      }
    },

    /* -------------------------------- Pins --------------------------------- */
    createPin: async (shotId, input) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { pin, revision } = await api.createPin(shotId, input);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return pin;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            pins: upsertById(current.pins, pin),
          },
        });
        return pin;
      } catch (error) {
        reportError(error, '添加审片批注失败');
        return null;
      }
    },

    updatePin: async (pinId, patch) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { pin, revision } = await api.updatePin(pinId, patch);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return pin;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            pins: upsertById(current.pins, pin),
          },
        });
        return pin;
      } catch (error) {
        reportError(error, '更新审片批注失败');
        return null;
      }
    },

    deletePin: async (pinId) => {
      const originProjectId = get().bundle?.project.id;
      try {
        const { revision } = await api.deletePin(pinId);
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return true;
        set({
          bundle: {
            ...bumpRevision(current, revision),
            pins: current.pins.filter((pin) => pin.id !== pinId),
          },
        });
        return true;
      } catch (error) {
        reportError(error, '删除审片批注失败');
        return false;
      }
    },

    /* --------------------------------- AI ---------------------------------- */
    runBreakdown: async (input, episodeId) => {
      const bundle = get().bundle;
      if (!bundle) return false;
      const originProjectId = bundle.project.id;
      try {
        const res = await api.aiBreakdown(
          bundle.project.id,
          input,
          episodeId ?? get().activeEpisodeId ?? undefined,
        );
        const current = get().bundle;
        if (!current || current.project.id !== originProjectId) return false;
        const replacesEpisode = input.autoCreateShots !== false;
        const removedSceneIds = new Set<string>();
        const removedShotIds = new Set<string>();
        let nextScenes = current.scenes;
        let nextShots = current.shots;
        let nextPins = current.pins;
        if (replacesEpisode) {
          for (const scene of current.scenes) {
            if (scene.episodeId === res.episode.id) removedSceneIds.add(scene.id);
          }
          for (const shot of current.shots) {
            if (shot.episodeId === res.episode.id) removedShotIds.add(shot.id);
          }
          nextScenes = current.scenes.filter((scene) => scene.episodeId !== res.episode.id);
          nextShots = current.shots.filter((shot) => shot.episodeId !== res.episode.id);
          nextPins = current.pins.filter((pin) => !removedShotIds.has(pin.shotId));
        }
        const locks =
          removedSceneIds.size > 0 || removedShotIds.size > 0
            ? releaseLocksForDeletedEntities(
                (entityType, entityId) =>
                  (entityType === 'scene' && removedSceneIds.has(entityId)) ||
                  (entityType === 'shot' && removedShotIds.has(entityId)),
              )
            : undefined;
        set({
          bundle: {
            ...bumpRevision(current, res.revision),
            episodes: sortEpisodes(upsertById(current.episodes, res.episode)),
            scenes: sortScenes(upsertMany(nextScenes, res.scenes)),
            assets: upsertMany(current.assets, res.createdAssets),
            shots: sortShots(upsertMany(nextShots, res.createdShots)),
            pins: nextPins,
          },
          activeEpisodeId: res.episode.id,
          selectedShotId: null,
          activeEntity: null,
          ...(locks ? { locks } : {}),
        });
        const frameJob = pickRenderJob((res as typeof res & { frameJob?: unknown }).frameJob);
        if (frameJob && frameJob.projectId === originProjectId) {
          applyRenderJob(frameJob);
        }
        sendPresenceUpdate();
        pushToast({
          tone: 'success',
          title: 'AI 剧本拆解完成',
          message: `新增 ${res.createdAssets.length} 个资产 · ${res.createdShots.length} 个分镜 · 引擎：${res.engine}`,
        });
        return true;
      } catch (error) {
        reportError(error, 'AI 剧本拆解失败');
        return false;
      }
    },

    polishScript: async (text, instruction) => {
      const bundle = get().bundle;
      if (!bundle) return null;
      try {
        return await api.polishScript(bundle.project.id, {
          text,
          instruction: instruction?.trim() ? instruction.trim() : undefined,
        });
      } catch (error) {
        reportError(error, 'AI 台词润色失败');
        return null;
      }
    },

    /* ------------------------------- Export -------------------------------- */
    startEpisodeMp4Export: async (episodeId, options) => {
      try {
        const { job } = await api.startEpisodeMp4Export(episodeId, options);
        applyRenderJob(job);
        pushToast({ tone: 'info', title: '已提交渲染任务', message: 'FFmpeg 正在合成整集 MP4，进度将实时同步。' });
        return job;
      } catch (error) {
        reportError(error, '启动 MP4 成片导出失败');
        return null;
      }
    },

    refreshRenderJob: async (jobId) => {
      try {
        const { job } = await api.getJob(jobId);
        if (get().renderJobs[jobId]) {
          applyRenderJob(job);
        }
      } catch {
        // Polling is a fallback for WS progress; transient errors are ignored.
      }
    },

    resolveLockConflict: (force) => {
      clearPendingLockConflict(force);
      set({ lockConflict: null });
    },

    /* ------------------------------ Providers ------------------------------ */
    loadProviders: async () => {
      set({ providersLoading: true });
      try {
        const providers = await api.getProviderSettings();
        set({ providers, providersLoading: false });
      } catch (error) {
        set({ providersLoading: false });
        reportError(error, '加载 AI 引擎配置失败');
      }
    },

    saveProviders: async (input) => {
      try {
        const providers = await api.saveProviderSettings(input);
        set({ providers });
        pushToast({ tone: 'success', message: 'AI 引擎配置已保存' });
        return providers;
      } catch (error) {
        reportError(error, '保存 AI 引擎配置失败');
        return null;
      }
    },

    testProvider: async (kind) => {
      try {
        return await api.testProvider(kind);
      } catch (error) {
        return { ok: false, message: messageOf(error, '连接测试失败'), latencyMs: 0 };
      }
    },

    /* ------------------------------ Room PIN ------------------------------- */
    setRoomPin: async (pin) => {
      try {
        const res = await api.setRoomPin(pin);
        const enabled = Boolean(res.roomPinEnabled);
        if (enabled && pin) {
          setStoredRoomPin(pin);
        } else {
          clearStoredRoomPin();
        }
        set((state) => ({
          roomPin: enabled && pin ? pin : '',
          networkInfo: state.networkInfo
            ? { ...state.networkInfo, roomPinEnabled: enabled }
            : state.networkInfo,
        }));
        if (get().bundle) {
          startWs(get().bundle!.project.id);
        }
        pushToast({
          tone: 'success',
          message: enabled ? '房间 PIN 门禁已开启，新成员加入需验证 PIN' : '房间 PIN 门禁已关闭',
        });
        return true;
      } catch (error) {
        reportError(error, '设置房间 PIN 失败');
        return false;
      }
    },

    verifyRoomPin: async (pin) => {
      set({ pinSubmitting: true, pinError: null });
      try {
        const ok = await api.verifyPin(pin);
        if (!ok) {
          set({ pinSubmitting: false, pinError: 'PIN 码不正确，请输入导演设置的 4-8 位数字 PIN。' });
          return false;
        }
        setStoredRoomPin(pin);
        set({
          roomPin: pin,
          pinModalOpen: false,
          pinRequired: false,
          pinError: null,
          pinSubmitting: false,
        });
        pushToast({ tone: 'success', message: '房间 PIN 验证通过，已解锁协作' });
        await Promise.all([
          get().loadProjects(),
          get().loadNetworkInfo(),
          get().loadHealth(),
          get().loadProviders(),
        ]);
        if (get().bundle) {
          startWs(get().bundle!.project.id);
          void get().refreshBundle();
        }
        return true;
      } catch (error) {
        set({ pinSubmitting: false, pinError: messageOf(error, 'PIN 验证失败，请重试') });
        return false;
      }
    },

    /* -------------------------- Modal / drawer state ----------------------- */
    setLanModalOpen: (open) => {
      set({ lanModalOpen: open });
      if (open) void get().loadNetworkInfo();
    },

    setSettingsModalOpen: (open) => {
      set({ settingsModalOpen: open });
      if (open) void get().loadProviders();
    },

    setChatDrawerOpen: (open) => {
      set((state) => ({
        chatDrawerOpen: open,
        unreadChatCount: open ? 0 : state.unreadChatCount,
      }));
    },

    toggleChatDrawer: () => {
      get().setChatDrawerOpen(!get().chatDrawerOpen);
    },

    sendChatMessage: (content, shotRefId) => {
      const trimmed = content.trim();
      if (!trimmed) return false;
      if (!wsClient || !wsClient.isConnected()) {
        pushToast({ tone: 'warning', title: '实时协作未连接', message: '消息未发送，请等待联机恢复后重试。' });
        return false;
      }
      const ok = wsClient.sendChat(trimmed, shotRefId ?? null);
      if (!ok) {
        pushToast({ tone: 'warning', message: '消息发送失败，请重试。' });
      }
      return ok;
    },
  };
});

// Any REST 401 PIN_REQUIRED opens the blocking PIN unlock gate.
setPinRequiredHandler(() => {
  const state = useStudioStore.getState();
  if (!state.pinModalOpen) {
    useStudioStore.setState({ pinModalOpen: true, pinRequired: true, pinError: null });
  }
});

// Any REST 423 / ENTITY_LOCKED opens a lock-conflict modal and lets directors force takeover.
setLockConflictHandler(
  (info) =>
    new Promise<boolean>((resolve) => {
      clearPendingLockConflict(false);
      resolveLockConflictResolver = resolve;
      useStudioStore.setState({ lockConflict: info });
    }),
);
