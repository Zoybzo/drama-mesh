import type {
  BatchDryRunPreview,
  BatchPreviewAssetsInput,
  BatchPreviewShotsInput,
  ProviderPreset,
  RenderJob,
  Shot,
} from '@drama-mesh/shared';
import { request } from './api';
import { getStoredRoomPin } from './identity';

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

/** Extract the last frame of `sourceShotId`'s selected video and set it as `targetShotId`'s start frame. */
export async function extractLastFrame(
  sourceShotId: string,
  targetShotId: string,
): Promise<ExtractLastFrameResponse> {
  return request<ExtractLastFrameResponse>(
    `/api/shots/${encodeURIComponent(sourceShotId)}/extract-last-frame`,
    { method: 'POST', body: { targetShotId } },
  );
}

/** Dry-run preview of a batch shot generation (no provider calls, no credits spent). */
export async function previewBatchShots(
  episodeId: string,
  input: BatchPreviewShotsInput,
): Promise<BatchPreviewResponse> {
  return request<BatchPreviewResponse>(
    `/api/episodes/${encodeURIComponent(episodeId)}/batch-preview`,
    { method: 'POST', body: input },
  );
}

/** Dry-run preview of a batch asset generation. */
export async function previewBatchAssets(
  projectId: string,
  input: BatchPreviewAssetsInput,
): Promise<BatchPreviewResponse> {
  return request<BatchPreviewResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/assets/batch-preview`,
    { method: 'POST', body: input },
  );
}

/** Resume a partially failed batch job by retrying only its `failedItemIds`. */
export async function retryFailedJob(jobId: string): Promise<RetryFailedJobResponse> {
  return request<RetryFailedJobResponse>(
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
  return request<ProviderPresetsResponse>('/api/settings/presets');
}
