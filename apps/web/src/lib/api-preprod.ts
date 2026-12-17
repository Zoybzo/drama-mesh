import type {
  Asset,
  AssetReferenceView,
  GenerateAssetViewInput,
  GenerateEpisodeScriptInput,
  GenerateOutlineInput,
  Project,
  ProjectOutline,
  QualityAutoFixInput,
  QualityCheckReport,
} from '@drama-mesh/shared';
import { ApiError } from './api';
import { getLocalIdentity, getStoredRoomPin } from './identity';

/* -------------------------------------------------------------------------- */
/* Response contracts (Wave 4A pre-production endpoints)                      */
/* -------------------------------------------------------------------------- */

export interface GenerateOutlineResponse {
  project: Project;
  outline: ProjectOutline;
  engine: string;
  revision: number;
}

export interface GenerateEpisodeScriptResponse {
  episodeNumber: number;
  title: string;
  scriptText: string;
  engine: string;
  breakdown?: unknown;
}

export interface EpisodeQualityCheckResponse {
  report: QualityCheckReport;
}

export interface AutoFixEpisodeQualityResponse {
  fixedCount: number;
  fixedNotes: string[];
  report: QualityCheckReport;
  revision: number;
}

export interface GenerateAssetViewResponse {
  asset: Asset;
  view: AssetReferenceView;
  imageUrl: string;
  engine?: string;
  fallbackReason?: string;
  revision: number;
}

export type {
  GenerateAssetViewInput,
  GenerateEpisodeScriptInput,
  GenerateOutlineInput,
  QualityAutoFixInput,
};

/* -------------------------------------------------------------------------- */
/* Request plumbing                                                           */
/* -------------------------------------------------------------------------- */

interface PreprodRequestOptions {
  method?: string;
  body?: unknown;
}

function extractErrorMessage(payload: unknown, fallback: string): { message: string; code?: string } {
  if (!payload || typeof payload !== 'object') {
    return { message: typeof payload === 'string' && payload.trim() ? payload : fallback };
  }
  const record = payload as Record<string, unknown>;
  const nested = record.error && typeof record.error === 'object'
    ? (record.error as Record<string, unknown>)
    : null;
  const rawCode = record.code ?? nested?.code;
  const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode : undefined;
  let message: string | undefined;
  if (typeof record.message === 'string' && record.message.trim()) {
    message = record.message;
  } else if (typeof record.error === 'string' && record.error.trim()) {
    message = record.error;
  } else if (typeof nested?.message === 'string' && nested.message.trim()) {
    message = nested.message;
  }
  return { message: message || fallback, code };
}

async function request<T>(path: string, options: PreprodRequestOptions = {}): Promise<T> {
  const identity = getLocalIdentity();
  const headers = new Headers();
  headers.set('Accept', 'application/json');
  headers.set('x-actor-name', encodeURIComponent(identity.name));
  headers.set('x-actor-role', identity.role);
  headers.set('x-actor-color', identity.color);
  headers.set('x-client-id', identity.clientId);
  const roomPin = getStoredRoomPin();
  if (roomPin) headers.set('x-room-pin', roomPin);

  let body: BodyInit | undefined;
  if (options.body !== undefined && options.body !== null) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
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
    const fallback = `请求失败（HTTP ${response.status}）`;
    const { message, code } = extractErrorMessage(payload, fallback);
    throw new ApiError(message, response.status, code, payload);
  }

  return payload as T;
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

/* -------------------------------------------------------------------------- */
/* Pre-production API surface                                                 */
/* -------------------------------------------------------------------------- */

export const preprodApi = {
  /** Generates / refreshes the novel → outline five-piece suite for a project. */
  generateOutline(
    projectId: string,
    input: GenerateOutlineInput,
  ): Promise<GenerateOutlineResponse> {
    return request<GenerateOutlineResponse>(`/api/projects/${enc(projectId)}/ai/generate-outline`, {
      method: 'POST',
      body: input,
    });
  },

  /** Generates a single episode script from the saved outline (optionally auto-breaking down shots). */
  generateEpisodeScript(
    projectId: string,
    input: GenerateEpisodeScriptInput,
  ): Promise<GenerateEpisodeScriptResponse> {
    return request<GenerateEpisodeScriptResponse>(
      `/api/projects/${enc(projectId)}/ai/generate-episode-script`,
      {
        method: 'POST',
        body: input,
      },
    );
  },

  /** Runs the 15-rule quality gate check for an episode. */
  getEpisodeQualityCheck(episodeId: string): Promise<EpisodeQualityCheckResponse> {
    return request<EpisodeQualityCheckResponse>(`/api/episodes/${enc(episodeId)}/quality-check`);
  },

  /** Auto-fixes all auto-fixable quality issues (optionally filtered by rule codes). */
  autoFixEpisodeQuality(
    episodeId: string,
    input?: QualityAutoFixInput,
  ): Promise<AutoFixEpisodeQualityResponse> {
    return request<AutoFixEpisodeQualityResponse>(
      `/api/episodes/${enc(episodeId)}/quality-check/auto-fix`,
      {
        method: 'POST',
        body: input ?? {},
      },
    );
  },

  /** Generates a single multi-view reference anchor (front / closeup / side_90 / back / detail). */
  generateAssetView(
    assetId: string,
    input: GenerateAssetViewInput,
  ): Promise<GenerateAssetViewResponse> {
    return request<GenerateAssetViewResponse>(`/api/assets/${enc(assetId)}/generate-view`, {
      method: 'POST',
      body: input,
    });
  },
};

export const generateOutline = preprodApi.generateOutline;
export const generateEpisodeScript = preprodApi.generateEpisodeScript;
export const getEpisodeQualityCheck = preprodApi.getEpisodeQualityCheck;
export const autoFixEpisodeQuality = preprodApi.autoFixEpisodeQuality;
export const generateAssetView = preprodApi.generateAssetView;
