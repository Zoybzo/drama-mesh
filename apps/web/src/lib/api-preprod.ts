import type {
  Asset,
  AssetReferenceView,
  BrainstormProjectInput,
  BrainstormProjectResponse,
  Episode,
  GenerateAssetViewInput,
  GenerateEpisodeScriptInput,
  GenerateOutlineInput,
  Project,
  ProjectOutline,
  QualityAutoFixInput,
  QualityCheckReport,
} from '@drama-mesh/shared';
import { request } from './api';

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
  episode?: Episode;
  revision?: number;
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

  /** Multi-turn conversational project brainstorming (stateless; no DB writes). */
  brainstormProject(input: BrainstormProjectInput): Promise<BrainstormProjectResponse> {
    return request<BrainstormProjectResponse>('/api/ai/brainstorm-project', {
      method: 'POST',
      body: input,
    });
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
export const brainstormProject = preprodApi.brainstormProject;
