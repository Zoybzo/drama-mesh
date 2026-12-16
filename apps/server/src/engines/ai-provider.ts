import type {
  ProviderEndpointConfig,
  ProviderSettings,
  ProviderSettingsPublic,
  PublicProviderEndpointConfig,
  PublicTtsProviderConfig,
} from '@drama-mesh/shared';

/* -------------------------------------------------------------------------- */
/* Settings sanitization                                                       */
/* -------------------------------------------------------------------------- */

export function maskApiKey(apiKey: string): string {
  const key = (apiKey ?? '').trim();
  if (!key) return '';
  if (key.length <= 8) return `${key.slice(0, 2)}••••${key.slice(-2)}`;
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function toPublicEndpoint(endpoint: ProviderEndpointConfig): PublicProviderEndpointConfig {
  const hasApiKey = Boolean(endpoint.apiKey && endpoint.apiKey.trim().length > 0);
  return {
    enabled: Boolean(endpoint.enabled),
    baseUrl: endpoint.baseUrl ?? '',
    model: endpoint.model ?? '',
    apiKeyMasked: hasApiKey ? maskApiKey(endpoint.apiKey) : '',
    hasApiKey,
  };
}

export function toPublicProviderSettings(settings: ProviderSettings): ProviderSettingsPublic {
  const llm = toPublicEndpoint(settings.llm);
  const image = toPublicEndpoint(settings.image);
  const video = toPublicEndpoint(settings.video);
  const tts: PublicTtsProviderConfig = {
    ...toPublicEndpoint(settings.tts),
    defaultVoice: settings.tts.defaultVoice ?? '',
  };
  return { mode: settings.mode, llm, image, video, tts };
}

export function normalizeBaseUrl(baseUrl: string | undefined): string {
  return (baseUrl ?? '').trim().replace(/\/+$/, '');
}

export function llmReady(settings: ProviderSettings): boolean {
  return Boolean(
    settings.llm.enabled &&
      normalizeBaseUrl(settings.llm.baseUrl).length > 0 &&
      (settings.llm.model ?? '').trim().length > 0,
  );
}

function endpointReady(endpoint: ProviderEndpointConfig): boolean {
  return Boolean(endpoint.enabled && normalizeBaseUrl(endpoint.baseUrl).length > 0);
}

function authHeaders(apiKey: string): Record<string, string> {
  const key = (apiKey ?? '').trim();
  return key ? { Authorization: `Bearer ${key}` } : {};
}

/* -------------------------------------------------------------------------- */
/* JSON extraction from LLM text                                               */
/* -------------------------------------------------------------------------- */

export function extractJsonFromText(text: string): unknown {
  if (typeof text !== 'string') return null;
  let candidate = text.trim();
  if (!candidate) return null;
  // Strip markdown code fences if present.
  const fenceMatch = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidate = fenceMatch[1].trim();
  try {
    return JSON.parse(candidate);
  } catch {
    // Scan for balanced JSON object / array respecting strings.
    const startIndex = candidate.search(/[[{]/);
    if (startIndex >= 0) {
      const openChar = candidate[startIndex];
      const closeChar = openChar === '{' ? '}' : ']';
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = startIndex; i < candidate.length; i += 1) {
        const ch = candidate[i];
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') {
          inString = true;
          continue;
        }
        if (ch === openChar) depth += 1;
        else if (ch === closeChar) {
          depth -= 1;
          if (depth === 0) {
            try {
              return JSON.parse(candidate.slice(startIndex, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* HTTP helpers                                                                */
/* -------------------------------------------------------------------------- */

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorSnippet(response: Response): Promise<string> {
  try {
    const text = (await response.text()).replace(/\s+/g, ' ').trim();
    return text.slice(0, 240);
  } catch {
    return '';
  }
}

function describeFetchError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || /abort|timeout/i.test(error.message)) {
      return '连接超时';
    }
    return error.message.slice(0, 200);
  }
  return String(error).slice(0, 200);
}

/* -------------------------------------------------------------------------- */
/* LLM chat completions                                                        */
/* -------------------------------------------------------------------------- */

export interface LlmChatInput {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

function extractMessageContent(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown } | undefined;
  if (!first) return '';
  const content = first.message?.content ?? first.text;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

/**
 * Calls an OpenAI-compatible `/chat/completions` endpoint.
 * Returns the assistant message text or `null` when no response content exists.
 * Throws on transport / HTTP / malformed-response errors.
 */
export async function tryLlmChat(
  settings: ProviderSettings,
  input: LlmChatInput,
): Promise<string | null> {
  if (!llmReady(settings)) return null;
  const endpoint = settings.llm;
  const base = normalizeBaseUrl(endpoint.baseUrl);
  const url = `${base}/chat/completions`;
  const model = endpoint.model.trim() || 'gpt-4o-mini';
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.user },
    ],
    temperature: input.temperature ?? 0.6,
    stream: false,
  };
  const maxTokens = input.maxTokens;
  if (typeof maxTokens === 'number' && maxTokens > 0) {
    body.max_tokens = maxTokens;
  }
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(endpoint.apiKey),
      },
      body: JSON.stringify(body),
    },
    input.timeoutMs ?? 45000,
  );
  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(`LLM 请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`);
  }
  const payload = (await response.json()) as unknown;
  return extractMessageContent(payload).trim() || null;
}

/* -------------------------------------------------------------------------- */
/* Image generation                                                            */
/* -------------------------------------------------------------------------- */

export async function generateImageWithProvider(
  settings: ProviderSettings,
  prompt: string,
  options: { timeoutMs?: number } = {},
): Promise<Buffer | null> {
  const endpoint = settings.image;
  if (!endpointReady(endpoint)) return null;
  const base = normalizeBaseUrl(endpoint.baseUrl);
  const url = `${base}/images/generations`;
  const body = {
    model: endpoint.model.trim() || 'gpt-image-1',
    prompt,
    n: 1,
    size: '1024x1024',
    response_format: 'b64_json',
  };
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(endpoint.apiKey) },
      body: JSON.stringify(body),
    },
    options.timeoutMs ?? 45000,
  );
  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(`Image API 请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (/^image\//i.test(contentType)) {
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    return buffer.length > 100 ? buffer : null;
  }
  const payload = (await response.json()) as {
    data?: Array<{ b64_json?: string; url?: string }>;
    images?: Array<{ b64_json?: string; url?: string }>;
  };
  const first = payload.data?.[0] ?? payload.images?.[0];
  if (first?.b64_json) {
    const buffer = Buffer.from(first.b64_json, 'base64');
    return buffer.length > 100 ? buffer : null;
  }
  if (first?.url) {
    const imageResponse = await fetchWithTimeout(first.url, { method: 'GET' }, options.timeoutMs ?? 30000);
    if (!imageResponse.ok) return null;
    const buffer = Buffer.from(await imageResponse.arrayBuffer());
    return buffer.length > 100 ? buffer : null;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Remote TTS                                                                  */
/* -------------------------------------------------------------------------- */

export async function synthesizeRemoteSpeech(
  settings: ProviderSettings,
  text: string,
  voice?: string,
  options: { timeoutMs?: number } = {},
): Promise<Buffer | null> {
  const endpoint = settings.tts;
  if (!endpointReady(endpoint)) return null;
  const base = normalizeBaseUrl(endpoint.baseUrl);
  const url = `${base}/audio/speech`;
  const body: Record<string, unknown> = {
    model: endpoint.model.trim() || 'tts-1',
    input: text,
    voice: (voice ?? endpoint.defaultVoice ?? '').trim() || 'alloy',
    response_format: 'mp3',
  };
  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(endpoint.apiKey) },
      body: JSON.stringify(body),
    },
    options.timeoutMs ?? 45000,
  );
  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(`TTS API 请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (/application\/json/i.test(contentType)) {
    const payload = (await response.json()) as { data?: Array<{ b64_json?: string; audio?: string }> };
    const b64 = payload.data?.[0]?.b64_json ?? payload.data?.[0]?.audio;
    if (b64) {
      const buffer = Buffer.from(b64, 'base64');
      return buffer.length > 200 ? buffer : null;
    }
    return null;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  return buffer.length > 200 ? buffer : null;
}

/* -------------------------------------------------------------------------- */
/* Connectivity tests                                                          */
/* -------------------------------------------------------------------------- */

export type ProviderKind = 'llm' | 'image' | 'video' | 'tts';

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

const KIND_LABEL: Record<ProviderKind, string> = {
  llm: 'LLM 剧本引擎',
  image: 'Image 绘图引擎',
  video: 'Video 视频引擎',
  tts: 'TTS 配音引擎',
};

const LOCAL_FALLBACK_MESSAGE: Record<ProviderKind, string> = {
  llm: '未启用远程 LLM 端点，将使用内置离线剧本解析与润色引擎（0 API Key）',
  image: '未启用远程 Image 端点，将使用本地 resvg 电影视觉渲染器生成高清 PNG 定妆卡与分镜帧',
  video: '未启用远程 Video 端点，将使用本地 FFmpeg 运镜渲染管线生成 H.264 MP4 镜头',
  tts: '未启用远程 TTS 端点，将使用本地语音合成（macOS say 或内置柔和提示音轨）',
};

function getEndpoint(settings: ProviderSettings, kind: ProviderKind): ProviderEndpointConfig {
  return settings[kind];
}

function testBody(
  base: string,
  endpoint: ProviderEndpointConfig,
  kind: ProviderKind,
): { url: string; init: RequestInit } {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders(endpoint.apiKey),
  };
  const model = endpoint.model.trim();
  switch (kind) {
    case 'llm':
      return {
        url: `${base}/chat/completions`,
        init: {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 8,
            stream: false,
          }),
        },
      };
    case 'image':
      return {
        url: `${base}/images/generations`,
        init: {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: model || 'gpt-image-1',
            prompt: 'a small red circle, minimal flat icon',
            n: 1,
            size: '512x512',
            response_format: 'b64_json',
          }),
        },
      };
    case 'video':
      return {
        url: `${base}/video/generations`,
        init: {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: model || 'sora-2',
            prompt: 'a slow camera push in on a rainy neon street',
            duration: 2,
          }),
        },
      };
    case 'tts':
      return {
        url: `${base}/audio/speech`,
        init: {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: model || 'tts-1',
            input: '你好',
            voice: (endpoint as { defaultVoice?: string }).defaultVoice || 'alloy',
            response_format: 'mp3',
          }),
        },
      };
  }
}

export async function testProviderEndpoint(
  settings: ProviderSettings,
  kind: ProviderKind,
): Promise<ProviderTestResult> {
  const startedAt = Date.now();
  const endpoint = getEndpoint(settings, kind);
  if (kind === 'llm' && !settings.llm.enabled) {
    return { ok: true, message: LOCAL_FALLBACK_MESSAGE.llm, latencyMs: Math.max(0, Date.now() - startedAt) };
  }
  if (!endpoint.enabled || !normalizeBaseUrl(endpoint.baseUrl)) {
    return {
      ok: true,
      message: LOCAL_FALLBACK_MESSAGE[kind],
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }
  const base = normalizeBaseUrl(endpoint.baseUrl);
  if (!/^https?:\/\//i.test(base)) {
    return {
      ok: false,
      message: `${KIND_LABEL[kind]} Base URL 无效，需以 http:// 或 https:// 开头`,
      latencyMs: Date.now() - startedAt,
    };
  }
  try {
    const { url, init } = testBody(base, endpoint, kind);
    const response = await fetchWithTimeout(url, init, 8000);
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      const snippet = await readErrorSnippet(response);
      return {
        ok: false,
        message: `${KIND_LABEL[kind]} 连接失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`,
        latencyMs,
      };
    }
    // Consume body to avoid dangling sockets, and validate image/tts payloads lightly.
    if (kind === 'tts') {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 64) {
        return { ok: false, message: `${KIND_LABEL[kind]} 返回内容为空，未检测到有效音频`, latencyMs };
      }
    } else if (kind === 'image') {
      const contentType = response.headers.get('content-type') ?? '';
      if (/application\/json/i.test(contentType)) {
        const payload = (await response.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
        if (!payload.data?.[0]?.b64_json && !payload.data?.[0]?.url) {
          return { ok: false, message: `${KIND_LABEL[kind]} 返回 JSON 但缺少 data[0]，请确认兼容 OpenAI Images API`, latencyMs };
        }
      } else {
        await response.arrayBuffer();
      }
    } else {
      await response.text();
    }
    return { ok: true, message: `${KIND_LABEL[kind]} 连接成功（${modelLabel(endpoint)}）`, latencyMs };
  } catch (error) {
    return {
      ok: false,
      message: `${KIND_LABEL[kind]} 连接失败：${describeFetchError(error)}`,
      latencyMs: Date.now() - startedAt,
    };
  }
}

function modelLabel(endpoint: ProviderEndpointConfig): string {
  return endpoint.model.trim() || '默认模型';
}
