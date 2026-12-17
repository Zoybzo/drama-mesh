import type {
  AgentCrewApplyInput,
  AgentCrewPlan,
  AgentCrewRunInput,
  BenchmarkAnalysisReport,
} from '@drama-mesh/shared';
import { request } from './api';

/* -------------------------------------------------------------------------- */
/* Response contracts (Wave 5A agent crew & benchmark endpoints)              */
/* -------------------------------------------------------------------------- */

export interface AgentCrewAppliedSummary {
  appliedCount: number;
  revision: number;
  notes: string[];
}

export interface AgentCrewRunResponse {
  plan: AgentCrewPlan;
  applied?: AgentCrewAppliedSummary;
}

export interface AgentCrewApplyResponse {
  appliedCount: number;
  revision: number;
  notes: string[];
}

export interface BenchmarkAnalyzeResponse {
  report: BenchmarkAnalysisReport;
}

export type {
  AgentCrewApplyInput,
  AgentCrewPlan,
  AgentCrewRunInput,
  BenchmarkAnalysisReport,
};

function enc(value: string): string {
  return encodeURIComponent(value);
}

/* -------------------------------------------------------------------------- */
/* Agent crew & benchmark API surface                                         */
/* -------------------------------------------------------------------------- */

/** Runs the multi-agent crew planner (without applying changes when applyImmediately is false). */
export async function runAgentCrew(
  projectId: string,
  input: AgentCrewRunInput,
): Promise<AgentCrewRunResponse> {
  return request<AgentCrewRunResponse>(`/api/projects/${enc(projectId)}/agent-crew/run`, {
    method: 'POST',
    body: input,
  });
}

/** Applies the user-selected subset of crew operations to the project. */
export async function applyAgentCrew(
  projectId: string,
  input: AgentCrewApplyInput,
): Promise<AgentCrewApplyResponse> {
  return request<AgentCrewApplyResponse>(`/api/projects/${enc(projectId)}/agent-crew/apply`, {
    method: 'POST',
    body: input,
  });
}

/** Uploads a benchmark short-drama video and returns its shot/pacing breakdown. */
export async function analyzeBenchmarkVideo(
  projectId: string,
  file: File,
  episodeId?: string | null,
): Promise<BenchmarkAnalyzeResponse> {
  const form = new FormData();
  form.append('file', file);
  const trimmedEpisodeId = typeof episodeId === 'string' ? episodeId.trim() : '';
  if (trimmedEpisodeId) {
    form.append('episodeId', trimmedEpisodeId);
  }
  return request<BenchmarkAnalyzeResponse>(
    `/api/projects/${enc(projectId)}/benchmark/analyze`,
    {
      method: 'POST',
      body: form,
    },
  );
}
