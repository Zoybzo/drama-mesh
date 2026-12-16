import type {
  AiBreakdownInput,
  AiPolishScriptInput,
  Asset,
  ClaimShotInput,
  CreateAssetInput,
  CreateEpisodeInput,
  CreatePinInput,
  CreateProjectInput,
  CreateSceneInput,
  CreateShotInput,
  Episode,
  FrameTarget,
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

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  skipPinHandler?: boolean;
}

function extractErrorPayload(payload: unknown): { code?: string; message?: string } {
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

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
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
    });
  } catch (error) {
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

  return payload as T;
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
  createProject: (input: CreateProjectInput) =>
    request<{ project: Project; bundle: ProjectBundle }>('/api/projects', {
      method: 'POST',
      body: input,
    }),
  getProject: (projectId: string) => request<ProjectBundle>(`/api/projects/${enc(projectId)}`),
  updateProject: (projectId: string, input: UpdateProjectInput) =>
    request<{ project: Project }>(`/api/projects/${enc(projectId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteProject: (projectId: string) =>
    request<{ ok: true; deletedId: string }>(`/api/projects/${enc(projectId)}`, {
      method: 'DELETE',
    }),

  /* ------------------------------- Episodes ------------------------------- */
  createEpisode: (projectId: string, input: CreateEpisodeInput) =>
    request<{ episode: Episode; revision: number }>(`/api/projects/${enc(projectId)}/episodes`, {
      method: 'POST',
      body: input,
    }),
  updateEpisode: (episodeId: string, input: UpdateEpisodeInput) =>
    request<{ episode: Episode; revision: number }>(`/api/episodes/${enc(episodeId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteEpisode: (episodeId: string) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/episodes/${enc(episodeId)}`, {
      method: 'DELETE',
    }),

  /* ---------------------------- Script scenes ----------------------------- */
  createScene: (episodeId: string, input: CreateSceneInput) =>
    request<{ scene: ScriptScene; revision: number }>(`/api/episodes/${enc(episodeId)}/scenes`, {
      method: 'POST',
      body: input,
    }),
  updateScene: (sceneId: string, input: UpdateSceneInput) =>
    request<{ scene: ScriptScene; revision: number }>(`/api/scenes/${enc(sceneId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteScene: (sceneId: string) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/scenes/${enc(sceneId)}`, {
      method: 'DELETE',
    }),
  reorderScenes: (episodeId: string, ids: string[]) =>
    request<{ scenes: ScriptScene[]; revision: number }>(
      `/api/episodes/${enc(episodeId)}/scenes/reorder`,
      { method: 'POST', body: { ids } },
    ),

  /* -------------------------------- Assets -------------------------------- */
  createAsset: (projectId: string, input: CreateAssetInput) =>
    request<{ asset: Asset; revision: number }>(`/api/projects/${enc(projectId)}/assets`, {
      method: 'POST',
      body: input,
    }),
  updateAsset: (assetId: string, input: UpdateAssetInput) =>
    request<{ asset: Asset; revision: number }>(`/api/assets/${enc(assetId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteAsset: (assetId: string) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/assets/${enc(assetId)}`, {
      method: 'DELETE',
    }),
  generateAssetImage: (assetId: string) =>
    request<{ asset: Asset; imageUrl: string; revision: number }>(
      `/api/assets/${enc(assetId)}/generate-image`,
      { method: 'POST' },
    ),

  /* --------------------------------- Shots -------------------------------- */
  createShot: (episodeId: string, input: CreateShotInput) =>
    request<{ shot: Shot; revision: number }>(`/api/episodes/${enc(episodeId)}/shots`, {
      method: 'POST',
      body: input,
    }),
  updateShot: (shotId: string, input: UpdateShotInput) =>
    request<{ shot: Shot; revision: number }>(`/api/shots/${enc(shotId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteShot: (shotId: string) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/shots/${enc(shotId)}`, {
      method: 'DELETE',
    }),
  reorderShots: (episodeId: string, ids: string[]) =>
    request<{ shots: Shot[]; revision: number }>(`/api/episodes/${enc(episodeId)}/shots/reorder`, {
      method: 'POST',
      body: { ids },
    }),
  claimShot: (shotId: string, input: ClaimShotInput) =>
    request<{ shot: Shot; revision: number }>(`/api/shots/${enc(shotId)}/claim`, {
      method: 'POST',
      body: input,
    }),
  generateShotFrame: (shotId: string, frame: FrameTarget) =>
    request<{
      shot: Shot;
      imageUrl: string;
      frame: FrameTarget;
      compiledPrompt: string;
      revision: number;
    }>(`/api/shots/${enc(shotId)}/generate-frame`, {
      method: 'POST',
      body: { frame },
    }),
  generateShotVideo: (shotId: string) =>
    request<{ shot: Shot; videoUrl: string; job: RenderJob; revision: number }>(
      `/api/shots/${enc(shotId)}/generate-video`,
      { method: 'POST' },
    ),
  generateShotAudio: (shotId: string) =>
    request<{ shot: Shot; audioUrl: string; revision: number }>(
      `/api/shots/${enc(shotId)}/generate-audio`,
      { method: 'POST' },
    ),

  /* ---------------------------- Review pins ------------------------------- */
  createPin: (shotId: string, input: CreatePinInput) =>
    request<{ pin: ReviewPin; revision: number }>(`/api/shots/${enc(shotId)}/pins`, {
      method: 'POST',
      body: input,
    }),
  updatePin: (pinId: string, input: UpdatePinInput) =>
    request<{ pin: ReviewPin; revision: number }>(`/api/pins/${enc(pinId)}`, {
      method: 'PATCH',
      body: input,
    }),
  deletePin: (pinId: string) =>
    request<{ ok: true; deletedId: string; revision: number }>(`/api/pins/${enc(pinId)}`, {
      method: 'DELETE',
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
  startEpisodeMp4Export: (episodeId: string) =>
    request<{ job: RenderJob }>(`/api/episodes/${enc(episodeId)}/export/mp4`, {
      method: 'POST',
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
