import type {
  AgentCrewApplyInput,
  AgentCrewPlan,
  AgentCrewRunInput,
  BenchmarkAnalysisReport,
} from '@drama-mesh/shared';
import { ApiError } from './api';
import { getLocalIdentity, getStoredRoomPin } from './identity';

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

/* -------------------------------------------------------------------------- */
/* Request plumbing                                                           */
/* -------------------------------------------------------------------------- */

function crewHeaders(): Record<string, string> {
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

function extractError(
  payload: unknown,
  status: number,
): { message: string; code?: string; details?: unknown } {
  let message = `请求失败（HTTP ${status}）`;
  let code: string | undefined;
  let details: unknown;

  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const error = record.error;
    if (typeof record.message === 'string' && record.message.trim()) {
      message = record.message;
    }
    if (error && typeof error === 'object') {
      const nested = error as Record<string, unknown>;
      if (typeof nested.message === 'string' && nested.message.trim()) {
        message = nested.message;
      } else if (typeof nested.message === 'string') {
        message = nested.message;
      }
      if (typeof nested.code === 'string') code = nested.code;
      details = nested.details;
    } else if (typeof error === 'string' && error.trim()) {
      message = error;
    }
    if (typeof record.code === 'string') code = record.code;
    if (record.details !== undefined) details = record.details;
  } else if (typeof payload === 'string' && payload.trim()) {
    message = payload.trim().slice(0, 400);
  }

  return { message, code, details };
}

async function parseResponse(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return response.json().catch(() => null);
  }
  return response.text().catch(() => '');
}

async function request<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: BodyInit | null } = {},
): Promise<T> {
  const headers = crewHeaders();
  if (typeof options.body === 'string') {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      cache: 'no-store',
    });
  } catch (error) {
    throw new ApiError(
      '无法连接到本机 DramaMesh 服务，请确认服务正在运行。',
      0,
      'NETWORK_ERROR',
      error,
    );
  }

  const payload = await parseResponse(response);
  if (!response.ok) {
    const { message, code, details } = extractError(payload, response.status);
    throw new ApiError(message, response.status, code, details);
  }
  return payload as T;
}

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
    body: JSON.stringify(input),
  });
}

/** Applies the user-selected subset of crew operations to the project. */
export async function applyAgentCrew(
  projectId: string,
  input: AgentCrewApplyInput,
): Promise<AgentCrewApplyResponse> {
  return request<AgentCrewApplyResponse>(`/api/projects/${enc(projectId)}/agent-crew/apply`, {
    method: 'POST',
    body: JSON.stringify(input),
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
