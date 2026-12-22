import type {
  AiBreakdownInput,
  AiPolishScriptInput,
  Asset,
  BatchGenerateAssetsInput,
  BatchGenerateShotsInput,
  ClaimShotInput,
  CompiledShotPrompt,
  CreateAssetInput,
  CreateEpisodeInput,
  CreatePinInput,
  CreateProjectInput,
  CreateSceneInput,
  CreateShotInput,
  Episode,
  ExportMp4Options,
  FrameTarget,
  GenerateAssetImageInput,
  HealthInfo,
  NetworkInfo,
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
  UpdateAssetInput,
  UpdateEpisodeInput,
  UpdatePinInput,
  UpdateProjectInput,
  UpdateSceneInput,
  UpdateShotInput,
} from '@drama-mesh/shared';
import { getLocalIdentity, getStoredRoomPin } from './identity';

export type ProviderKind = 'llm' | 'image' | 'video' | 'tts';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type PinRequiredHandler = () => void;
let pinRequiredHandler: PinRequiredHandler | null = null;

/** Registers the callback fired whenever the server answers 401 PIN_REQUIRED. */
export function setPinRequiredHandler(handler: PinRequiredHandler | null): void {
  pinRequiredHandler = handler;
}

export interface LockConflictInfo {
  entityType?: string;
  entityId?: string;
  holderName?: string;
  holderRole?: string;
  holderColor?: string;
  message: string;
}

/** Resolves `true` when the request should be replayed with `x-lock-force: 1`. */
type LockConflictHandler = (info: LockConflictInfo) => Promise<boolean>;
let lockConflictHandler: LockConflictHandler | null = null;

export function setLockConflictHandler(handler: LockConflictHandler | null): void {
  lockConflictHandler = handler;
}

export interface RequestExtraOptions {
  headers?: Record<string, string>;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  skipPinHandler?: boolean;
  skipLockHandler?: boolean;
  signal?: AbortSignal;
  /** `'text'` returns the raw response body without `JSON.parse` (for downloads / markdown). */
  responseType?: 'json' | 'text';
}

export function extractErrorPayload(payload: unknown): { code?: string; message?: string } {
  if (!payload || typeof payload !== 'object') {
    return typeof payload === 'string' ? { message: payload } : {};
  }
  const record = payload as Record<string, unknown>;
  let code: string | undefined;
  let message: string | undefined;

  const rawCode = record.code ?? (record.error as Record<string, unknown> | undefined)?.code;
  if (typeof rawCode === 'string') code = rawCode;

  if (typeof record.message === 'string' && record.message.trim()) {
    message = record.message;
  } else if (typeof record.error === 'string' && record.error.trim()) {
    message = record.error;
    if (!code) code = record.error;
  } else if (record.error && typeof record.error === 'object') {
    const nestedMessage = (record.error as Record<string, unknown>).message;
    if (typeof nestedMessage === 'string' && nestedMessage.trim()) message = nestedMessage;
  }

  return { code, message };
}

function extractLockConflict(payload: unknown, fallbackMessage: string): LockConflictInfo {
  if (!payload || typeof payload !== 'object') return { message: fallbackMessage };
  const record = payload as Record<string, unknown>;
  const details =
    record.details && typeof record.details === 'object'
      ? (record.details as Record<string, unknown>)
      : record;
  const holderRecord =
    (details.holder && typeof details.holder === 'object'
      ? (details.holder as Record<string, unknown>)
      : undefined) ??
    (record.lock && typeof record.lock === 'object'
      ? (record.lock as Record<string, unknown>)
      : undefined) ??
    (details.lock && typeof details.lock === 'object'
      ? (details.lock as Record<string, unknown>)
      : undefined);
  const code = (record.error as Record<string, unknown> | undefined)?.code;
  const lock = record.lock && typeof record.lock === 'object' ? (record.lock as Record<string, unknown>) : undefined;
  const entityType =
    typeof details.entityType === 'string'
      ? details.entityType
      : typeof record.entityType === 'string'
        ? record.entityType
        : undefined;
  const entityId =
    typeof details.entityId === 'string'
      ? details.entityId
      : typeof record.entityId === 'string'
        ? record.entityId
        : undefined;
  const holderName =
    typeof holderRecord?.holderName === 'string'
      ? holderRecord.holderName
      : typeof holderRecord?.name === 'string'
        ? holderRecord.name
        : typeof details.holderName === 'string'
          ? details.holderName
          : typeof lock?.holderName === 'string'
            ? lock.holderName
            : undefined;
  const holderRole =
    typeof holderRecord?.holderRole === 'string'
      ? holderRecord.holderRole
      : typeof holderRecord?.role === 'string'
        ? holderRecord.role
        : typeof details.holderRole === 'string'
          ? details.holderRole
          : typeof lock?.holderRole === 'string'
            ? lock.holderRole
            : undefined;
  const holderColor =
    typeof holderRecord?.holderColor === 'string'
      ? holderRecord.holderColor
      : typeof holderRecord?.color === 'string'
        ? holderRecord.color
        : undefined;
  const message =
    typeof record.message === 'string' && record.message.trim()
      ? record.message
      : typeof code === 'string' && !fallbackMessage
        ? code
        : fallbackMessage;
  return {
    entityType,
    entityId,
    holderName,
    holderRole,
    holderColor,
    message,
  };
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const identity = getLocalIdentity();
  const headers = new Headers();
  headers.set('Accept', 'application/json');
  headers.set('x-actor-name', encodeURIComponent(identity.name));
  headers.set('x-actor-role', identity.role);
  headers.set('x-actor-color', identity.color);
  headers.set('x-client-id', identity.clientId);
  const roomPin = getStoredRoomPin();
  if (roomPin) headers.set('x-room-pin', roomPin);
  if (options.headers) {
    for (const [key, value] of Object.entries(options.headers)) {
      headers.set(key, value);
    }
  }

  let body: BodyInit | undefined;
  if (options.body !== undefined && options.body !== null) {
    if (options.body instanceof FormData) {
      body = options.body;
    } else if (typeof options.body === 'string') {
      headers.set('Content-Type', 'application/json');
      body = options.body;
    } else {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.body);
    }
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(
      '无法连接到 DramaMesh 服务，请确认后端已启动并检查局域网连接。',
      0,
      'NETWORK_ERROR',
      error,
    );
  }

  const text = await response.text();
  let payload: unknown = undefined;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const { code, message } = extractErrorPayload(payload);
    const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    const effectiveCode =
      code ??
      (typeof (record?.error as Record<string, unknown> | undefined)?.code === 'string'
        ? ((record?.error as Record<string, unknown>).code as string)
        : undefined);

    if (response.status === 423 || effectiveCode === 'ENTITY_LOCKED') {
      const info = extractLockConflict(payload, message || '该内容正在被其他协作者编辑');
      const alreadyForced = headers.get('x-lock-force') === '1';
      if (lockConflictHandler && !options.skipLockHandler && !alreadyForced) {
        const force = await lockConflictHandler(info);
        if (force && identity.role === 'director') {
          return request<T>(path, {
            ...options,
            headers: { ...options.headers, 'x-lock-force': '1' },
            skipLockHandler: true,
          });
        }
      }
      throw new ApiError(
        message ||
          (info.holderName
            ? `该内容正在被 ${info.holderName} 编辑，请稍后重试或由导演强制接管。`
            : '该内容正在被其他协作者编辑，请稍后重试。'),
        response.status,
        effectiveCode || 'ENTITY_LOCKED',
        payload,
      );
    }

    const pinRequired =
      response.status === 401 ||
      code === 'PIN_REQUIRED' ||
      record?.pinRequired === true ||
      record?.code === 'PIN_REQUIRED';
    if (pinRequired && !options.skipPinHandler) {
      pinRequiredHandler?.();
    }
    throw new ApiError(
      message || `请求失败（HTTP ${response.status}）`,
      response.status,
      code,
      payload,
    );
  }

  if (options.responseType === 'text') {
    return text as T;
  }

  return payload as T;
}

/** Same 401 PIN / 423 lock / ApiError pipeline as `request`, but always returns raw text. */
export function requestText(
  path: string,
  options: Omit<RequestOptions, 'responseType'> = {},
): Promise<string> {
  return request<string>(path, { ...options, responseType: 'text' });
}

async function verifyPin(pin: string): Promise<boolean> {
  try {
    const res = await request<{ ok: boolean }>('/api/network/verify-pin', {
      method: 'POST',
      body: { pin },
      skipPinHandler: true,
    });
    return Boolean(res?.ok);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 400)) {
      return false;
    }
    throw error;
  }
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

/**
 * Resolves a backend media URL for <img>/<video>/<audio> and download links.
 *
 * When the room PIN gate is enabled the server requires `x-room-pin` or `?pin=`
 * for `/media/*`. Browser media elements cannot send custom headers, so the PIN
 * saved by this device is appended to the query string. Non-media URLs and
 * empty values are returned unchanged.
 */
export function mediaUrl(url?: string | null): string {
  if (!url) return '';
  if (!url.startsWith('/media/')) return url;
  const pin = getStoredRoomPin();
  if (!pin) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}pin=${encodeURIComponent(pin)}`;
}

export const api = {
  /* ----------------------------- Health & LAN ----------------------------- */
  getHealth: () => request<HealthInfo>('/api/health'),
  getNetworkInfo: () => request<NetworkInfo>('/api/network/info'),
  setRoomPin: (pin: string | null) =>
    request<{ ok: true; roomPinEnabled: boolean }>('/api/network/pin', {
      method: 'POST',
      body: { pin },
    }),
  verifyPin,

  /* ------------------------------- Projects ------------------------------- */
  listProjects: () => request<{ projects: ProjectSummary[] }>('/api/projects'),
  createProject: (input: CreateProjectInput, extra?: RequestExtraOptions) =>
    request<{ project: Project; bundle: ProjectBundle }>('/api/projects', {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  getProject: (projectId: string) => request<ProjectBundle>(`/api/projects/${enc(projectId)}`),
  updateProject: (projectId: string, input: UpdateProjectInput, extra?: RequestExtraOptions) =>
    request<{ project: Project }>(`/api/projects/${enc(projectId)}`, {
      method: 'PATCH',
      body: input,
      headers: extra?.headers,
    }),
  deleteProject: (projectId: string, extra?: RequestExtraOptions) =>
    request<{ ok: true; deletedId: string }>(`/api/projects/${enc(projectId)}`, {
      method: 'DELETE',
      headers: extra?.headers,
    }),

  /* ------------------------------- Episodes ------------------------------- */
  createEpisode: (projectId: string, input: CreateEpisodeInput, extra?: RequestExtraOptions) =>
    request<{ episode: Episode; revision: number }>(`/api/projects/${enc(projectId)}/episodes`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  updateEpisode: (episodeId: string, input: UpdateEpisodeInput, extra?: RequestExtraOptions) =>
    request<{ episode: Episode; revision: number }>(`/api/episodes/${enc(episodeId)}`, {
      method: 'PATCH',
      body: input,
      headers: extra?.headers,
    }),
  deleteEpisode: (episodeId: string, extra?: RequestExtraOptions) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/episodes/${enc(episodeId)}`, {
      method: 'DELETE',
      headers: extra?.headers,
    }),
  getEpisodeJobs: (episodeId: string, extra?: RequestExtraOptions) =>
    request<{ jobs: RenderJob[] }>(`/api/episodes/${enc(episodeId)}/jobs`, {
      headers: extra?.headers,
    }),

  /* ---------------------------- Script scenes ----------------------------- */
  createScene: (episodeId: string, input: CreateSceneInput, extra?: RequestExtraOptions) =>
    request<{ scene: ScriptScene; revision: number }>(`/api/episodes/${enc(episodeId)}/scenes`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  updateScene: (sceneId: string, input: UpdateSceneInput, extra?: RequestExtraOptions) =>
    request<{ scene: ScriptScene; revision: number }>(`/api/scenes/${enc(sceneId)}`, {
      method: 'PATCH',
      body: input,
      headers: extra?.headers,
    }),
  deleteScene: (sceneId: string, extra?: RequestExtraOptions) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/scenes/${enc(sceneId)}`, {
      method: 'DELETE',
      headers: extra?.headers,
    }),
  reorderScenes: (episodeId: string, ids: string[], extra?: RequestExtraOptions) =>
    request<{ scenes: ScriptScene[]; revision: number }>(
      `/api/episodes/${enc(episodeId)}/scenes/reorder`,
      { method: 'POST', body: { ids }, headers: extra?.headers },
    ),

  /* -------------------------------- Assets -------------------------------- */
  createAsset: (projectId: string, input: CreateAssetInput, extra?: RequestExtraOptions) =>
    request<{ asset: Asset; revision: number }>(`/api/projects/${enc(projectId)}/assets`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  updateAsset: (assetId: string, input: UpdateAssetInput, extra?: RequestExtraOptions) =>
    request<{ asset: Asset; revision: number }>(`/api/assets/${enc(assetId)}`, {
      method: 'PATCH',
      body: input,
      headers: extra?.headers,
    }),
  deleteAsset: (assetId: string, extra?: RequestExtraOptions) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/assets/${enc(assetId)}`, {
      method: 'DELETE',
      headers: extra?.headers,
    }),
  generateAssetImage: (assetId: string, input?: GenerateAssetImageInput) =>
    request<{
      asset: Asset;
      imageUrl: string;
      revision: number;
      engine?: string;
      fallbackReason?: string;
    }>(`/api/assets/${enc(assetId)}/generate-image`, {
      method: 'POST',
      ...(input?.sheetStyle ? { body: input } : {}),
    }),
  batchGenerateAssets: (
    projectId: string,
    input: BatchGenerateAssetsInput,
    extra?: RequestExtraOptions,
  ) =>
    request<{ job: RenderJob }>(`/api/projects/${enc(projectId)}/assets/batch-generate`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),

  /* --------------------------------- Shots -------------------------------- */
  createShot: (episodeId: string, input: CreateShotInput, extra?: RequestExtraOptions) =>
    request<{ shot: Shot; revision: number }>(`/api/episodes/${enc(episodeId)}/shots`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  updateShot: (shotId: string, input: UpdateShotInput, extra?: RequestExtraOptions) =>
    request<{ shot: Shot; revision: number }>(`/api/shots/${enc(shotId)}`, {
      method: 'PATCH',
      body: input,
      headers: extra?.headers,
    }),
  deleteShot: (shotId: string, extra?: RequestExtraOptions) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/shots/${enc(shotId)}`, {
      method: 'DELETE',
      headers: extra?.headers,
    }),
  reorderShots: (episodeId: string, ids: string[], extra?: RequestExtraOptions) =>
    request<{ shots: Shot[]; revision: number }>(`/api/episodes/${enc(episodeId)}/shots/reorder`, {
      method: 'POST',
      body: { ids },
      headers: extra?.headers,
    }),
  claimShot: (shotId: string, input: ClaimShotInput) =>
    request<{ shot: Shot; revision: number }>(`/api/shots/${enc(shotId)}/claim`, {
      method: 'POST',
      body: input,
    }),
  generateShotFrame: (
    shotId: string,
    frame: FrameTarget,
    extra?: RequestExtraOptions,
  ) =>
    request<{
      shot: Shot;
      imageUrl: string;
      frame: FrameTarget;
      compiledPrompt: string | CompiledShotPrompt;
      revision: number;
      engine?: string;
      fallbackReason?: string;
    }>(`/api/shots/${enc(shotId)}/generate-frame`, {
      method: 'POST',
      body: { frame },
      headers: extra?.headers,
    }),
  generateShotVideo: (shotId: string, extra?: RequestExtraOptions) =>
    request<{
      shot: Shot;
      videoUrl: string;
      job: RenderJob;
      revision: number;
      engine?: string;
      fallbackReason?: string;
    }>(`/api/shots/${enc(shotId)}/generate-video`, {
      method: 'POST',
      headers: extra?.headers,
    }),
  generateShotAudio: (shotId: string, extra?: RequestExtraOptions) =>
    request<{
      shot: Shot;
      audioUrl: string;
      revision: number;
      engine?: string;
      fallbackReason?: string;
    }>(`/api/shots/${enc(shotId)}/generate-audio`, {
      method: 'POST',
      headers: extra?.headers,
    }),
  selectShotTake: (shotId: string, input: SelectShotTakeInput, extra?: RequestExtraOptions) =>
    request<{ shot: Shot; revision: number }>(`/api/shots/${enc(shotId)}/takes/select`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  batchGenerateShots: (
    episodeId: string,
    input: BatchGenerateShotsInput,
    extra?: RequestExtraOptions,
  ) =>
    request<{ job: RenderJob }>(`/api/episodes/${enc(episodeId)}/batch-generate`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),

  /* ---------------------------- Review pins ------------------------------- */
  createPin: (shotId: string, input: CreatePinInput, extra?: RequestExtraOptions) =>
    request<{ pin: ReviewPin; revision: number }>(`/api/shots/${enc(shotId)}/pins`, {
      method: 'POST',
      body: input,
      headers: extra?.headers,
    }),
  updatePin: (pinId: string, input: UpdatePinInput, extra?: RequestExtraOptions) =>
    request<{ pin: ReviewPin; revision: number }>(`/api/pins/${enc(pinId)}`, {
      method: 'PATCH',
      body: input,
      headers: extra?.headers,
    }),
  deletePin: (pinId: string, extra?: RequestExtraOptions) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/pins/${enc(pinId)}`, {
      method: 'DELETE',
      headers: extra?.headers,
    }),

  /* ---------------------------------- AI ---------------------------------- */
  aiBreakdown: (projectId: string, input: AiBreakdownInput, episodeId?: string | null) => {
    const query = episodeId ? `?episodeId=${enc(episodeId)}` : '';
    return request<{
      episode: Episode;
      scenes: ScriptScene[];
      createdAssets: Asset[];
      createdShots: Shot[];
      engine: string;
      revision: number;
      frameJob?: RenderJob;
    }>(`/api/projects/${enc(projectId)}/ai/breakdown${query}`, {
      method: 'POST',
      body: input,
    });
  },
  polishScript: (projectId: string, input: AiPolishScriptInput) =>
    request<{ polishedText: string; highlights: string[]; engine: string }>(
      `/api/projects/${enc(projectId)}/ai/polish-script`,
      { method: 'POST', body: input },
    ),

  /* -------------------------------- Upload -------------------------------- */
  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ url: string; filename: string; mimeType: string; size: number }>('/api/upload', {
      method: 'POST',
      body: form,
    });
  },

  /* --------------------------------- Export ------------------------------- */
  startEpisodeMp4Export: (
    episodeId: string,
    options?: ExportMp4Options,
    extra?: RequestExtraOptions,
  ) =>
    request<{ job: RenderJob }>(`/api/episodes/${enc(episodeId)}/export/mp4`, {
      method: 'POST',
      body: options ?? {},
      headers: extra?.headers,
    }),
  getJob: (jobId: string) => request<{ job: RenderJob }>(`/api/jobs/${enc(jobId)}`),
  exportUrl: (episodeId: string, kind: 'srt' | 'shotlist' | 'storyboard-html') => {
    const path =
      kind === 'srt'
        ? 'export/srt'
        : kind === 'shotlist'
          ? 'export/shotlist'
          : 'export/storyboard-html';
    const pin = getStoredRoomPin();
    return `/api/episodes/${enc(episodeId)}/${path}${pin ? `?pin=${enc(pin)}` : ''}`;
  },

  /* ------------------------------- Settings ------------------------------- */
  getProviderSettings: () => request<ProviderSettingsPublic>('/api/settings/providers'),
  saveProviderSettings: (input: ProviderSettingsInput) =>
    request<ProviderSettingsPublic>('/api/settings/providers', { method: 'PUT', body: input }),
  testProvider: (kind: ProviderKind) =>
    request<{ ok: boolean; message: string; latencyMs: number }>('/api/settings/providers/test', {
      method: 'POST',
      body: { kind },
    }),
};
