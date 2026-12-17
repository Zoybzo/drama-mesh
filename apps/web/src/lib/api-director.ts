import type {
  BatchDryRunPreview,
  BatchPreviewAssetsInput,
  BatchPreviewShotsInput,
  ProviderPreset,
  RenderJob,
  Shot,
} from '@drama-mesh/shared';
import { ApiError } from './api';
import { getLocalIdentity, getStoredRoomPin } from './identity';

interface ExtractLastFrameResponse {
  shot: Shot;
  imageUrl: string;
  sourceShotId: string;
  revision: number;
}

interface BatchPreviewResponse {
  preview: BatchDryRunPreview;
}

interface RetryFailedJobResponse {
  job: RenderJob;
}

interface ProviderPresetsResponse {
  presets: ProviderPreset[];
}

function directorHeaders(): Record<string, string> {
  const identity = getLocalIdentity();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-client-id': identity.clientId,
    'x-actor-name': encodeURIComponent(identity.name),
    'x-actor-role': identity.role,
    'x-actor-color': identity.color,
  };
  const pin = getStoredRoomPin();
  if (pin) headers['x-room-pin'] = pin;
  return headers;
}

async function requestJson<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers = directorHeaders();
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body,
      signal: options.signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('无法连接到本机 DramaMesh 服务，请确认服务正在运行。', 0);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const payload: unknown = isJson
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    let message = `请求失败（HTTP ${response.status}）`;
    let code: string | undefined;
    let details: unknown;
    if (payload && typeof payload === 'object') {
      const record = payload as Record<string, unknown>;
      const error = record.error;
      if (typeof record.message === 'string') message = record.message;
      if (error && typeof error === 'object') {
        const nested = error as Record<string, unknown>;
        if (typeof nested.message === 'string') message = nested.message;
        if (typeof nested.code === 'string') code = nested.code;
        details = nested.details;
      }
      if (typeof record.code === 'string') code = record.code;
      if (record.details !== undefined) details = record.details;
    }
    throw new ApiError(message, response.status, code, details);
  }

  return payload as T;
}

/** Extract the last frame of `sourceShotId`'s selected video and set it as `targetShotId`'s start frame. */
export async function extractLastFrame(
  sourceShotId: string,
  targetShotId: string,
): Promise<ExtractLastFrameResponse> {
  return requestJson<ExtractLastFrameResponse>(
    `/api/shots/${encodeURIComponent(sourceShotId)}/extract-last-frame`,
    { method: 'POST', body: { targetShotId } },
  );
}

/** Dry-run preview of a batch shot generation (no provider calls, no credits spent). */
export async function previewBatchShots(
  episodeId: string,
  input: BatchPreviewShotsInput,
): Promise<BatchPreviewResponse> {
  return requestJson<BatchPreviewResponse>(
    `/api/episodes/${encodeURIComponent(episodeId)}/batch-preview`,
    { method: 'POST', body: input },
  );
}

/** Dry-run preview of a batch asset generation. */
export async function previewBatchAssets(
  projectId: string,
  input: BatchPreviewAssetsInput,
): Promise<BatchPreviewResponse> {
  return requestJson<BatchPreviewResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/assets/batch-preview`,
    { method: 'POST', body: input },
  );
}

/** Resume a partially failed batch job by retrying only its `failedItemIds`. */
export async function retryFailedJob(jobId: string): Promise<RetryFailedJobResponse> {
  return requestJson<RetryFailedJobResponse>(
    `/api/jobs/${encodeURIComponent(jobId)}/retry-failed`,
    { method: 'POST' },
  );
}

/** Build the download URL for an external production pack (markdown or json). */
export function productionPackUrl(
  episodeId: string,
  format: 'md' | 'json' = 'md',
): string {
  const params = new URLSearchParams();
  if (format === 'json') params.set('format', 'json');
  const pin = getStoredRoomPin();
  if (pin) params.set('pin', pin);
  const query = params.toString();
  return `/api/episodes/${encodeURIComponent(episodeId)}/export/production-pack${query ? `?${query}` : ''}`;
}

/** Load the built-in provider presets from the server. */
export async function getProviderPresets(): Promise<ProviderPresetsResponse> {
  return requestJson<ProviderPresetsResponse>('/api/settings/presets');
}
