import type {
  ActionCard,
  ActionCardOption,
  ActionCardQuestion,
  ActionCardSubmission,
  Asset,
  AssetReferenceView,
  BrainstormProjectInput,
  BrainstormProjectResponse,
  Episode,
  GenerateAssetViewInput,
  GenerateEpisodeScriptInput,
  GenerateOutlineInput,
  ImportOutlineAssetsInput,
  OutlineChatHistoryResponse,
  OutlineChatRequestInput,
  OutlineChatSeedResponse,
  OutlineChatSendResponse,
  OutlineChatUndoResponse,
  Project,
  ProjectOutline,
  QualityAutoFixInput,
  QualityCheckReport,
  SeedOutlineChatInput,
  StageChatHistoryResponse,
  StageChatRequestInput,
  StageChatSendResponse,
  StageChatStage,
  StageChatUndoRequestInput,
  StageChatUndoResponse,
} from '@drama-mesh/shared';
import { request } from './api';

/* -------------------------------------------------------------------------- */
/* Response contracts (Wave 4A pre-production endpoints)                      */
/* -------------------------------------------------------------------------- */

export interface GenerateOutlineResponse {
  project: Project;
  outline: ProjectOutline;
  engine: string;
  fallbackReason?: string;
  revision: number;
}

export interface GenerateEpisodeScriptResponse {
  episodeNumber: number;
  title: string;
  scriptText: string;
  engine: string;
  fallbackReason?: string;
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

export interface ImportOutlineAssetsResponse {
  created: Asset[];
  skippedCount: number;
  totalHints: number;
  revision: number;
}

export type {
  ActionCard,
  ActionCardOption,
  ActionCardQuestion,
  ActionCardSubmission,
  GenerateAssetViewInput,
  GenerateEpisodeScriptInput,
  GenerateOutlineInput,
  ImportOutlineAssetsInput,
  OutlineChatHistoryResponse,
  OutlineChatMessage,
  OutlineChatRequestInput,
  OutlineChatSeedResponse,
  OutlineChatSendResponse,
  OutlineChatUndoResponse,
  QualityAutoFixInput,
  SeedOutlineChatInput,
  StageChatHistoryResponse,
  StageChatMessage,
  StageChatRequestInput,
  StageChatSendResponse,
  StageChatStage,
  StageChatUndoRequestInput,
  StageChatUndoResponse,
  OutlineChatPhase,
  OutlineChatRole,
} from '@drama-mesh/shared';

export type { OutlineChatEngine } from '@drama-mesh/shared';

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

  /** Loads the persisted outline chat history (seeded brainstorm + outline edits). */
  getOutlineChat(projectId: string): Promise<OutlineChatHistoryResponse> {
    return request<OutlineChatHistoryResponse>(
      `/api/projects/${enc(projectId)}/ai/outline-chat`,
    );
  },

  /** Idempotently seeds pre-creation brainstorm messages; ignored if history exists. */
  seedOutlineChat(
    projectId: string,
    input: SeedOutlineChatInput,
  ): Promise<OutlineChatSeedResponse> {
    return request<OutlineChatSeedResponse>(
      `/api/projects/${enc(projectId)}/ai/outline-chat/seed`,
      {
        method: 'POST',
        body: input,
      },
    );
  },

  /** Sends one message in the outline chat and applies any incremental patch to the outline. */
  sendOutlineChatMessage(
    projectId: string,
    input: OutlineChatRequestInput,
  ): Promise<OutlineChatSendResponse> {
    return request<OutlineChatSendResponse>(
      `/api/projects/${enc(projectId)}/ai/outline-chat`,
      {
        method: 'POST',
        body: input,
      },
    );
  },

  /** Restores the previous outline snapshot stored on the latest undoable assistant message. */
  undoOutlineChat(projectId: string): Promise<OutlineChatUndoResponse> {
    return request<OutlineChatUndoResponse>(
      `/api/projects/${enc(projectId)}/ai/outline-chat/undo`,
      { method: 'POST' },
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

  /** Idempotently imports narrative assets from the saved story outline. */
  importAssetsFromOutline(
    projectId: string,
    input?: ImportOutlineAssetsInput,
  ): Promise<ImportOutlineAssetsResponse> {
    return request<ImportOutlineAssetsResponse>(
      `/api/projects/${enc(projectId)}/assets/import-from-outline`,
      input?.keys !== undefined
        ? { method: 'POST', body: { keys: input.keys } }
        : { method: 'POST' },
    );
  },

  /** Loads persistent AI copilot history for assets / script / storyboard stages. */
  getStageChat(
    projectId: string,
    stage: StageChatStage,
    episodeId?: string | null,
  ): Promise<StageChatHistoryResponse> {
    const params = new URLSearchParams({ stage });
    if (episodeId) params.set('episodeId', episodeId);
    return request<StageChatHistoryResponse>(
      `/api/projects/${enc(projectId)}/ai/stage-chat?${params.toString()}`,
    );
  },

  /** Sends one message in a stage AI copilot and applies any incremental entity patches. */
  sendStageChatMessage(
    projectId: string,
    input: StageChatRequestInput,
  ): Promise<StageChatSendResponse> {
    return request<StageChatSendResponse>(`/api/projects/${enc(projectId)}/ai/stage-chat`, {
      method: 'POST',
      body: input,
    });
  },

  /** Restores the previous snapshot stored on the latest undoable stage copilot message. */
  undoStageChat(
    projectId: string,
    input: StageChatUndoRequestInput,
  ): Promise<StageChatUndoResponse> {
    return request<StageChatUndoResponse>(`/api/projects/${enc(projectId)}/ai/stage-chat/undo`, {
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
export const getOutlineChat = preprodApi.getOutlineChat;
export const seedOutlineChat = preprodApi.seedOutlineChat;
export const sendOutlineChatMessage = preprodApi.sendOutlineChatMessage;
export const undoOutlineChat = preprodApi.undoOutlineChat;
export const getStageChat = preprodApi.getStageChat;
export const sendStageChatMessage = preprodApi.sendStageChatMessage;
export const undoStageChat = preprodApi.undoStageChat;
export const importAssetsFromOutline = preprodApi.importAssetsFromOutline;
