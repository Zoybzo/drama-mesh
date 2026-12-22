import { randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import type {
  ProviderEndpointConfig,
  ProviderSettings,
  ProviderSettingsPublic,
  PublicProviderEndpointConfig,
  PublicTtsProviderConfig,
  PublicVideoProviderConfig,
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
  const videoBase = toPublicEndpoint(settings.video);
  const video: PublicVideoProviderConfig = {
    ...videoBase,
    asyncMode: settings.video.asyncMode ?? 'auto',
    pollPath: settings.video.pollPath ?? '',
  };
  const tts: PublicTtsProviderConfig = {
    ...toPublicEndpoint(settings.tts),
    defaultVoice: settings.tts.defaultVoice ?? '',
  };
  const publicSettings: ProviderSettingsPublic = { mode: settings.mode, llm, image, video, tts };
  if (settings.agentPrompts && Object.keys(settings.agentPrompts).length > 0) {
    publicSettings.agentPrompts = { ...settings.agentPrompts };
  }
  return publicSettings;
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

function isOpenCodeGoUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return host === 'opencode.ai' || host.endsWith('.opencode.ai');
  } catch {
    return false;
  }
}

/**
 * OpenCode Go requires a stable `x-opencode-session` header (and recommends an
 * identifying `User-Agent`) for routing and prompt caching.
 */
function opencodeGoHeaders(baseUrl: string, sessionId?: string): Record<string, string> {
  if (!isOpenCodeGoUrl(baseUrl)) return {};
  const id = sessionId?.trim() || randomUUID();
  return {
    'User-Agent': 'drama-mesh/0.1.0',
    'x-opencode-session': id,
  };
}

/* -------------------------------------------------------------------------- */
/* SSRF protection                                                             */
/* -------------------------------------------------------------------------- */

export interface ExternalUrlLookupResult {
  address: string;
  family?: number;
}

export type ExternalUrlLookup = (
  hostname: string,
) => Promise<ReadonlyArray<ExternalUrlLookupResult>>;

export interface ExternalUrlOptions {
  /** Explicitly allow loopback hosts (used by tests / local model integrations). */
  allowLoopback?: boolean;
  /** Allow loopback and private/reserved hosts for local model integrations. */
  allowLocal?: boolean;
  /** Optional DNS resolver override (mainly for tests). */
  lookup?: ExternalUrlLookup;
}

const LOCAL_MODEL_PORTS = new Set(['11434', '8188', '7860']);

function envAllowsLocalAi(): boolean {
  const flag = (process.env.DRAMA_MESH_ALLOW_LOCAL_AI ?? '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

function isTestEnv(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function ipv4Parts(host: string): number[] | null {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => part < 0 || part > 255)) return null;
  return parts;
}

/**
 * Parses IPv4-mapped IPv6 hosts in both dotted-decimal form
 * (`::ffff:127.0.0.1`) and the canonical hex form Node's URL parser emits
 * (`::ffff:7f00:1` for `http://[::ffff:127.0.0.1]/`).
 */
function hexMappedIpv4Parts(host: string): number[] | null {
  const match = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!match) return null;
  const high = Number.parseInt(match[1]!, 16);
  const low = Number.parseInt(match[2]!, 16);
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
  return [(high >> 8) & 0xff, high & 0xff, (low >> 8) & 0xff, low & 0xff];
}

function mappedIpv4Parts(host: string): number[] | null {
  if (!host.startsWith('::ffff:')) return null;
  const decimal = ipv4Parts(host.slice(7));
  if (decimal) return decimal;
  return hexMappedIpv4Parts(host);
}

function isPrivateOrReservedIpv4(v4: number[]): boolean {
  const [a, b] = v4;
  if (a === 10) return true;
  if (a === 172 && b! >= 16 && b! <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b! >= 64 && b! <= 127) return true;
  if (a === 127) return true;
  return false;
}

function isMetadataHost(host: string): boolean {
  return (
    host === 'metadata.google.internal' ||
    host.endsWith('.metadata.google.internal') ||
    host === 'metadata' ||
    host === '169.254.169.254' ||
    host === 'fd00:ec2::254'
  );
}

function isLoopbackHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  const v4 = ipv4Parts(host);
  if (v4 && v4[0] === 127) return true;
  const mapped = mappedIpv4Parts(host);
  if (mapped && mapped[0] === 127) return true;
  return false;
}

function isPrivateOrReservedHost(host: string): boolean {
  if (isMetadataHost(host) || isLoopbackHost(host)) return true;
  if (host === '0.0.0.0' || host === '::' || host === '[::]') return true;
  const v4 = ipv4Parts(host);
  if (v4) return isPrivateOrReservedIpv4(v4);
  const mapped = mappedIpv4Parts(host);
  if (mapped) return isPrivateOrReservedIpv4(mapped);
  // Only inspect IPv6 ULA / link-local prefixes for actual IPv6 literals so
  // public domains such as `fd.example.com` or `fc-api.example.com` are not
  // falsely rejected.
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd')) return true;
    if (host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) {
      return true;
    }
  }
  return false;
}

function allowsAllLocal(options: ExternalUrlOptions): boolean {
  return envAllowsLocalAi() || options.allowLocal === true;
}

/**
 * Validates that a URL is safe to call from the server: http(s) only, never
 * cloud metadata endpoints, and no private/loopback hosts unless they are an
 * explicitly allowed local model port, the test environment, or opted in via
 * DRAMA_MESH_ALLOW_LOCAL_AI=1.
 */
export function validateExternalUrl(rawUrl: string, options: ExternalUrlOptions = {}): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('外部 URL 不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`外部 URL 格式无效：${rawUrl.slice(0, 80)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`外部 URL 仅允许 http/https 协议：${parsed.protocol}`);
  }
  const host = normalizeHostname(parsed.hostname);
  if (!host) throw new Error('外部 URL 缺少主机名');
  const mappedV4 = mappedIpv4Parts(host);
  if (isMetadataHost(host) || (mappedV4 && isMetadataHost(mappedV4.join('.')))) {
    throw new Error('已阻止访问云元数据地址');
  }
  const allowAllLocal = allowsAllLocal(options);
  const explicitLocalDenied = options.allowLoopback === false || options.allowLocal === false;
  const mappedLoopback = Boolean(mappedV4 && mappedV4[0] === 127);
  const allowLoopback =
    allowAllLocal ||
    options.allowLoopback === true ||
    // Implicit test-environment loopback allowance covers plain local test
    // servers (127.0.0.1 / localhost / ::1) only; obfuscated mapped forms stay
    // blocked unless explicitly opted in.
    (!explicitLocalDenied && !mappedLoopback && isTestEnv());

  if (isLoopbackHost(host)) {
    if (allowLoopback) return rawUrl.trim();
    if (LOCAL_MODEL_PORTS.has(parsed.port)) return rawUrl.trim();
    throw new Error(
      '已阻止访问本机回环地址（仅允许 11434/8188/7860 本地模型端口，或设置 DRAMA_MESH_ALLOW_LOCAL_AI=1）',
    );
  }

  if (isPrivateOrReservedHost(host)) {
    if (allowAllLocal) return rawUrl.trim();
    throw new Error('已阻止访问内网/保留网段地址');
  }

  return rawUrl.trim();
}

function isDnsNotFoundError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return (
    typeof code === 'string' &&
    ['ENOTFOUND', 'EAI_NONAME', 'ENODATA', 'NXDOMAIN', 'EAI_AGAIN', 'EAI_FAIL'].includes(
      code.toUpperCase(),
    )
  );
}

/**
 * Async companion to {@link validateExternalUrl}: also resolves non-IP
 * hostnames and rejects any that resolve to private/loopback/reserved ranges
 * (DNS rebinding / internal service SSRF). Lookup failures such as ENOTFOUND
 * are passed through so mocked fetch / offline tests behave like a normal
 * fetch failure, while real network fetches will fail on their own.
 */
export async function assertSafeExternalUrl(
  rawUrl: string,
  options: ExternalUrlOptions = {},
): Promise<string> {
  const safeUrl = validateExternalUrl(rawUrl, options);
  const parsed = new URL(safeUrl);
  const host = normalizeHostname(parsed.hostname);
  if (ipv4Parts(host) || host.includes(':')) return safeUrl;
  if (allowsAllLocal(options)) return safeUrl;
  // Literal loopback hostnames (`localhost`, `*.localhost`) already passed the
  // loopback policy check above; no DNS lookup is needed for them.
  if (isLoopbackHost(host)) return safeUrl;
  const lookup: ExternalUrlLookup =
    options.lookup ?? ((hostname) => dnsLookup(hostname, { all: true }));
  let records: ReadonlyArray<ExternalUrlLookupResult>;
  try {
    records = await lookup(host);
  } catch (error) {
    if (isDnsNotFoundError(error)) return safeUrl;
    throw new Error(`外部 URL 域名解析失败（${host}）：${describeFetchError(error)}`);
  }
  for (const record of records ?? []) {
    if (!record || typeof record.address !== 'string') continue;
    const address = normalizeHostname(record.address);
    if (
      isLoopbackHost(address) &&
      (options.allowLoopback === true || allowsAllLocal(options))
    ) {
      continue;
    }
    if (isMetadataHost(address) || isPrivateOrReservedHost(address)) {
      throw new Error(`已阻止访问解析到内网/保留网段地址的域名（${host} → ${address}）`);
    }
  }
  return safeUrl;
}

/* -------------------------------------------------------------------------- */
/* JSON extraction from LLM text                                               */
/* -------------------------------------------------------------------------- */

function repairJsonString(raw: string): string {
  // 1) Escape raw unescaped control chars only inside JSON string literals.
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      const code = ch.charCodeAt(0);
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      if (code < 0x20) {
        out += `\\u${code.toString(16).padStart(4, '0')}`;
        continue;
      }
      out += ch;
      continue;
    }
    if (ch === '"') inString = true;
    out += ch;
  }
  // 2) Remove trailing commas before } or ] outside strings.
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let i = 0; i < out.length; i += 1) {
    const ch = out[i]!;
    if (inString) {
      if (escaped) {
        cleaned += ch;
        escaped = false;
      } else if (ch === '\\') {
        cleaned += ch;
        escaped = true;
      } else {
        if (ch === '"') inString = false;
        cleaned += ch;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j]!)) j += 1;
      if (j < out.length && (out[j] === '}' || out[j] === ']')) {
        continue;
      }
    }
    cleaned += ch;
  }
  return cleaned;
}

function tryParseJson(candidate: string): unknown {
  try {
    return JSON.parse(candidate);
  } catch {
    try {
      return JSON.parse(repairJsonString(candidate));
    } catch {
      return undefined;
    }
  }
}

export function extractJsonFromText(text: string): unknown {
  if (typeof text !== 'string') return null;
  let candidate = text.trim();
  if (!candidate) return null;
  // Strip markdown code fences if present.
  const fenceMatch = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidate = fenceMatch[1].trim();
  const direct = tryParseJson(candidate);
  if (direct !== undefined) return direct;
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
          const sliceParsed = tryParseJson(candidate.slice(startIndex, i + 1));
          return sliceParsed !== undefined ? sliceParsed : null;
        }
      }
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* HTTP helpers                                                                */
/* -------------------------------------------------------------------------- */

const MAX_REDIRECTS = 5;
const SENSITIVE_HEADER_NAMES = ['authorization', 'proxy-authorization', 'cookie', 'x-api-key'];
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

function headerEntries(headers: RequestInit['headers']): Array<[string, string]> {
  if (!headers) return [];
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return [...headers.entries()];
  }
  if (Array.isArray(headers)) {
    return headers.map(([name, value]) => [String(name), String(value)] as [string, string]);
  }
  return Object.entries(headers as Record<string, string>).map(([name, value]) => [name, String(value)]);
}

function toMutableHeaders(headers: RequestInit['headers']): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of headerEntries(headers)) result[name] = value;
  return result;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

function stripSensitiveHeaders(headers: RequestInit['headers']): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of headerEntries(headers)) {
    if (SENSITIVE_HEADER_NAMES.includes(name.toLowerCase())) continue;
    result[name] = value;
  }
  return result;
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function combineSignals(
  timeoutMs: number,
  external?: AbortSignal | null,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onExternalAbort = (): void => {
    controller.abort(external?.reason ?? abortError());
  };
  if (external) {
    if (external.aborted) {
      controller.abort(external.reason ?? abortError());
    } else {
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function abortError(): Error {
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal | null): void {
  if (signal?.aborted) throw abortError();
}

interface FetchWithTimeoutOptions extends RequestInit {
  /** Optional DNS resolver override forwarded to assertSafeExternalUrl. */
  lookup?: ExternalUrlLookup;
}

/**
 * fetch() wrapper with manual redirect handling: every hop is re-validated
 * (http/https, metadata, private/reserved IP, DNS resolution), redirects are
 * capped at {@link MAX_REDIRECTS}, and cross-origin hops strip sensitive
 * headers such as Authorization / Cookie / X-Api-Key. The caller-provided
 * AbortSignal is combined with the per-request timeout.
 */
export async function fetchWithTimeout(
  url: string,
  init: FetchWithTimeoutOptions = {},
  timeoutMs = 45000,
): Promise<Response> {
  const { signal: externalSignal, lookup, body: initialBody, ...requestInit } = init;
  const { signal, cleanup } = combineSignals(timeoutMs, externalSignal);
  let currentUrl = url;
  let method = (requestInit.method ?? 'GET').toUpperCase();
  let headers = toMutableHeaders(requestInit.headers);
  let body = initialBody;
  let redirects = 0;
  let initialHost = '';
  let initialOrigin = '';
  try {
    const parsedInitial = new URL(currentUrl);
    initialHost = normalizeHostname(parsedInitial.hostname);
    initialOrigin = parsedInitial.origin;
  } catch {
    // validateExternalUrl below will surface the malformed URL error.
  }
  try {
    while (true) {
      throwIfAborted(externalSignal);
      if (redirects === 0) {
        await assertSafeExternalUrl(currentUrl, { lookup });
      } else {
        const nextHost = normalizeHostname(new URL(currentUrl).hostname);
        // Redirects from a non-loopback origin to loopback are never allowed,
        // even in test/allowLoopback environments where direct loopback calls
        // are used for local mock servers.
        if (
          isLoopbackHost(nextHost) &&
          (!isLoopbackHost(initialHost) || originOf(currentUrl) !== initialOrigin)
        ) {
          throw new Error('已阻止重定向到本机回环地址');
        }
        await assertSafeExternalUrl(currentUrl, { lookup });
      }
      const response = await fetch(currentUrl, {
        ...requestInit,
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        redirect: 'manual',
        signal,
      });
      if (!isRedirectStatus(response.status)) return response;
      const location = response.headers.get('location');
      if (!location) return response;
      // Drain the redirect body to free the underlying socket.
      try {
        await response.arrayBuffer();
      } catch {
        // Ignore body drain failures.
      }
      if (redirects >= MAX_REDIRECTS) {
        throw new Error(`外部请求重定向次数过多（超过 ${MAX_REDIRECTS} 次）`);
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new Error(`外部请求重定向地址无效：${location.slice(0, 80)}`);
      }
      const crossOrigin = originOf(nextUrl) !== originOf(currentUrl);
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && method === 'POST')
      ) {
        method = 'GET';
        body = undefined;
        headers = Object.fromEntries(
          Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'content-type'),
        );
      }
      if (crossOrigin) {
        headers = stripSensitiveHeaders(headers);
      }
      currentUrl = nextUrl;
      redirects += 1;
    }
  } finally {
    cleanup();
  }
}

async function readErrorSnippet(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    return text.slice(0, 4000);
  } catch {
    return '';
  }
}

/**
 * Reads a Response body as a Buffer while enforcing a hard byte ceiling.
 * Both the Content-Length header and the streamed byte count are checked;
 * exceeding either immediately cancels the reader and throws a clear error.
 */
export async function readResponseBytesWithLimit(
  response: Response,
  maxBytes: number,
  label: string,
): Promise<Buffer> {
  const rawDeclared = response.headers.get('content-length');
  const declared = rawDeclared !== null && rawDeclared.trim() !== '' ? Number(rawDeclared) : NaN;
  if (Number.isFinite(declared) && declared > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel failures.
    }
    throw new Error(
      `${label} 响应体积超过上限（Content-Length ${declared} 字节 > ${maxBytes} 字节）`,
    );
  }
  const stream = response.body;
  if (!stream) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) {
      throw new Error(`${label} 响应体积超过上限（${buffer.length} 字节 > ${maxBytes} 字节）`);
    }
    return buffer;
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel failures.
        }
        throw new Error(`${label} 响应体积超过上限（已读取 ${total} 字节 > ${maxBytes} 字节）`);
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release failures.
    }
  }
  return Buffer.concat(chunks, total);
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

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/* -------------------------------------------------------------------------- */
/* LLM chat completions                                                        */
/* -------------------------------------------------------------------------- */

export interface LlmChatInput {
  system: string;
  /** Latest user message (used when `messages` is omitted). */
  user?: string;
  /** Optional full multi-turn history; when non-empty it takes precedence over `user`. */
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Optional stable session ID forwarded as `x-opencode-session` for OpenCode Go endpoints. */
  sessionId?: string;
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
  validateExternalUrl(base);
  const url = `${base}/chat/completions`;
  const model = endpoint.model.trim() || 'gpt-4o-mini';
  const history =
    input.messages && input.messages.length > 0
      ? input.messages
      : [{ role: 'user' as const, content: input.user ?? '' }];
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'system', content: input.system }, ...history],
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
        ...opencodeGoHeaders(base, input.sessionId),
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
  const content = extractMessageContent(payload).trim();
  if (content) return content;
  if (payload && typeof payload === 'object') {
    const first = (
      payload as {
        choices?: Array<{
          finish_reason?: unknown;
          message?: { reasoning_content?: unknown };
        }>;
      }
    ).choices?.[0];
    const finishReason = typeof first?.finish_reason === 'string' ? first.finish_reason : '';
    const hasReasoning =
      typeof first?.message?.reasoning_content === 'string' &&
      first.message.reasoning_content.trim().length > 0;
    if (finishReason === 'length') {
      throw new Error(
        hasReasoning
          ? `LLM 思考过程耗尽 max_tokens（${maxTokens ?? '默认'}），未生成正式回复`
          : `LLM 输出达到 max_tokens（${maxTokens ?? '默认'}）上限被截断，返回内容为空`,
      );
    }
    if (hasReasoning) {
      throw new Error('LLM 仅返回思考过程（reasoning_content），正式回复为空');
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Image format detection + generation                                         */
/* -------------------------------------------------------------------------- */

export interface DetectedImageFormat {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  extension: '.png' | '.jpg' | '.webp';
}

export function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (!buffer || buffer.length < 12) return null;
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: '.png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg' };
  }
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: '.webp' };
  }
  return null;
}

export interface ProviderImageReference {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

/** Backwards/forwards-compatible alias used by frame-service references. */
export type ReferenceImageInput = ProviderImageReference;

export interface ProviderImageOptions {
  aspectRatio?: string;
  negativePrompt?: string;
  seed?: number;
  referenceImageBuffers?: ProviderImageReference[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface ImageSizePair {
  primary: string;
  fallback: string;
}

function imageSizeForAspect(aspectRatio: string | undefined): ImageSizePair {
  switch ((aspectRatio ?? '').trim()) {
    case '9:16':
      return { primary: '1024x1536', fallback: '1024x1792' };
    case '16:9':
      return { primary: '1536x1024', fallback: '1792x1024' };
    case '3:4':
      return { primary: '1024x1365', fallback: '1024x1024' };
    case '4:3':
      return { primary: '1365x1024', fallback: '1024x1024' };
    case '1:1':
      return { primary: '1024x1024', fallback: '1024x1024' };
    default:
      return { primary: '1024x1024', fallback: '1024x1024' };
  }
}

/** Maps an aspect ratio to a standard external image API size (primary + fallback). */
export function getProviderImageSize(aspectRatio: string | undefined): ImageSizePair {
  return imageSizeForAspect(aspectRatio);
}

function extractImageCandidate(payload: unknown): { b64?: string; url?: string } | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  const arrays = [obj.data, obj.images, obj.result, obj.output];
  for (const candidate of arrays) {
    if (Array.isArray(candidate) && candidate.length > 0) {
      const first = candidate[0];
      if (first && typeof first === 'object') {
        const item = first as Record<string, unknown>;
        if (typeof item.b64_json === 'string' && item.b64_json) return { b64: item.b64_json };
        if (typeof item.base64 === 'string' && item.base64) return { b64: item.base64 };
        if (typeof item.url === 'string' && item.url) return { url: item.url };
      } else if (typeof first === 'string' && first.length > 64) {
        return { b64: first };
      }
    } else if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const item = candidate as Record<string, unknown>;
      if (typeof item.b64_json === 'string' && item.b64_json) return { b64: item.b64_json };
      if (typeof item.url === 'string' && item.url) return { url: item.url };
    }
  }
  if (typeof obj.b64_json === 'string' && obj.b64_json) return { b64: obj.b64_json };
  if (typeof obj.url === 'string' && obj.url) return { url: obj.url };
  if (typeof obj.image === 'string' && obj.image) {
    return obj.image.startsWith('http') ? { url: obj.image } : { b64: obj.image };
  }
  return null;
}

function decodeBase64Image(value: string): Buffer | null {
  const cleaned = value.replace(/^data:[^;]+;base64,/i, '').trim();
  if (!cleaned) return null;
  const buffer = Buffer.from(cleaned, 'base64');
  return buffer.length > 64 ? buffer : null;
}

async function downloadImageUrl(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  validateExternalUrl(url);
  const response = await fetchWithTimeout(
    url,
    { method: 'GET', ...(signal ? { signal } : {}) },
    timeoutMs,
  );
  if (!response.ok) return null;
  const buffer = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES, '图片下载');
  if (buffer.length <= 64) return null;
  const format = detectImageFormat(buffer);
  if (!format && /text\/html/i.test(response.headers.get('content-type') ?? '')) return null;
  return buffer;
}

async function parseImageResponse(
  response: Response,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  const contentType = response.headers.get('content-type') ?? '';
  if (/^image\//i.test(contentType) || /application\/octet-stream/i.test(contentType)) {
    const buffer = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES, '图片响应');
    return buffer.length > 64 ? buffer : null;
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  const candidate = extractImageCandidate(payload);
  if (!candidate) return null;
  if (candidate.b64) return decodeBase64Image(candidate.b64);
  if (candidate.url) return downloadImageUrl(candidate.url, timeoutMs, signal);
  return null;
}

export async function generateImageWithProvider(
  settings: ProviderSettings,
  prompt: string,
  options: ProviderImageOptions = {},
): Promise<Buffer | null> {
  const endpoint = settings.image;
  if (!endpointReady(endpoint)) return null;
  const base = normalizeBaseUrl(endpoint.baseUrl);
  validateExternalUrl(base);
  const timeoutMs = options.timeoutMs ?? 90000;
  const model = endpoint.model.trim() || 'gpt-image-1';
  const sizes = imageSizeForAspect(options.aspectRatio);
  const refs = options.referenceImageBuffers ?? [];
  const headers = { ...authHeaders(endpoint.apiKey) };

  const referenceImagesJson = refs.map(
    (ref) => `data:${ref.mimeType || 'image/png'};base64,${ref.buffer.toString('base64')}`,
  );

  const buildGenerationBody = (): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model,
      prompt,
      n: 1,
      size: sizes.primary,
      response_format: 'b64_json',
    };
    if (typeof options.seed === 'number' && Number.isFinite(options.seed)) body.seed = options.seed;
    if (options.negativePrompt && options.negativePrompt.trim().length > 0) {
      body.negative_prompt = options.negativePrompt.trim();
    }
    if (referenceImagesJson.length > 0) body.reference_images = referenceImagesJson;
    return body;
  };

  const postGeneration = async (body: Record<string, unknown>): Promise<Response> =>
    fetchWithTimeout(
      `${base}/images/generations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        ...(options.signal ? { signal: options.signal } : {}),
      },
      timeoutMs,
    );

  // Prefer /images/edits multipart when reference images are supplied.
  if (refs.length > 0) {
    const tryEdits = async (size: string): Promise<Response> => {
      const form = new FormData();
      form.append('model', model);
      form.append('prompt', prompt);
      form.append('size', size);
      form.append('n', '1');
      for (const ref of refs) {
        const blob = new Blob([new Uint8Array(ref.buffer)], {
          type: ref.mimeType || 'image/png',
        });
        form.append('image[]', blob, ref.filename || 'reference.png');
      }
      return fetchWithTimeout(
        `${base}/images/edits`,
        {
          method: 'POST',
          headers,
          body: form,
          ...(options.signal ? { signal: options.signal } : {}),
        },
        timeoutMs,
      );
    };
    let editsResponse = await tryEdits(sizes.primary);
    let editsErrorSnippet = '';
    if (editsResponse.status === 400) {
      // Read the body once: a Response body can only be consumed once, so keep
      // the snippet if we do not retry; if we retry, the new response owns a
      // fresh body and the old snippet is discarded.
      editsErrorSnippet = await readErrorSnippet(editsResponse);
      if (/size|尺寸|resolution|分辨/i.test(editsErrorSnippet) || sizes.primary !== sizes.fallback) {
        editsResponse = await tryEdits(sizes.fallback);
        editsErrorSnippet = '';
      }
    }
    if (editsResponse.ok) {
      return parseImageResponse(editsResponse, Math.min(timeoutMs, 30000), options.signal);
    }
    if (![404, 405, 501].includes(editsResponse.status)) {
      const snippet = editsErrorSnippet || (await readErrorSnippet(editsResponse));
      throw new Error(
        `Image API 请求失败（HTTP ${editsResponse.status}）${snippet ? `：${snippet}` : ''}`,
      );
    }
    // 404/405/501: fall through to /images/generations.
  }

  const generationBody = buildGenerationBody();
  let response = await postGeneration(generationBody);
  if (response.status === 400) {
    const snippet = await readErrorSnippet(response);
    const lower = snippet.toLowerCase();
    const retryBody: Record<string, unknown> = { ...generationBody };
    // gpt-image-1 rejects response_format on some deployments — drop it and decode b64/url.
    delete retryBody.response_format;
    const genericParamError =
      /unknown|unsupported|unrecognized|unexpected|extra|not allowed|additional|无效|不支持|未知/i.test(lower);
    const mentions = (pattern: RegExp): boolean => pattern.test(lower);
    const mentionsSize = mentions(/size|尺寸|resolution|分辨|1024x|1024×/);
    const mentionsSeed = mentions(/seed/);
    const mentionsNegativePrompt = mentions(/negative_prompt|negative prompt/);
    const mentionsReferenceImages = mentions(/reference_images|reference images/);
    // OpenAI gpt-image-1 rejects non-standard fields (seed, negative_prompt,
    // reference_images). On a generic parameter error drop all compatibility
    // fields in a single retry; otherwise drop only the offending field.
    if ('seed' in retryBody && (mentionsSeed || (genericParamError && !mentionsSize))) {
      delete retryBody.seed;
    }
    if (
      'negative_prompt' in retryBody &&
      (mentionsNegativePrompt || (genericParamError && !mentionsSize))
    ) {
      delete retryBody.negative_prompt;
    }
    if (
      'reference_images' in retryBody &&
      (mentionsReferenceImages || (genericParamError && !mentionsSize))
    ) {
      delete retryBody.reference_images;
    }
    if (
      mentionsSize ||
      (generationBody.size !== sizes.fallback &&
        /invalid|unsupported|不支持|must be|allowed/i.test(lower) &&
        !/response_format|seed|negative|reference_images/i.test(lower))
    ) {
      retryBody.size = sizes.fallback;
    }
    response = await postGeneration(retryBody);
  }
  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(`Image API 请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`);
  }
  return parseImageResponse(response, Math.min(timeoutMs, 30000), options.signal);
}

/* -------------------------------------------------------------------------- */
/* Image-to-video generation (sync + async polling)                            */
/* -------------------------------------------------------------------------- */

export type VideoAsyncModeOption = 'auto' | 'sync' | 'async';

export interface ProviderVideoInput {
  prompt: string;
  durationSec?: number;
  aspectRatio?: string;
  cameraMove?: string;
  seed?: number;
  startFrameDataUrl?: string;
  endFrameDataUrl?: string;
  /** Extra reference image URLs / data URLs passed through to the provider. */
  referenceImages?: string[];
}

export interface VideoProgressInfo {
  status: string;
  progress?: number;
  attempt: number;
  jobId?: string;
}

export interface ProviderVideoOptions {
  timeoutMs?: number;
  asyncMode?: VideoAsyncModeOption;
  pollPath?: string;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (info: VideoProgressInfo) => void;
}

const VIDEO_POLL_INTERVAL_MS = 2000;
const VIDEO_POLL_TIMEOUT_MS = 180000;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string' && value.length > 0);
}

function extractObjectError(value: unknown): string | undefined {
  if (typeof value === 'string') return value.length > 0 ? value : undefined;
  const record = asRecord(value);
  if (!record) return undefined;
  return firstString(record.message, record.msg, record.error, record.detail, record.reason);
}

function isSuccessMessage(message: string | undefined): boolean {
  return Boolean(message && /^(success|succeeded|ok|completed|done|finished)\b/i.test(message.trim()));
}

export function extractVideoDirect(payload: unknown): { b64?: string; url?: string; id?: string; status?: string; error?: string } {
  if (!payload || typeof payload !== 'object') return {};
  const obj = payload as Record<string, unknown>;
  const data = obj.data;
  const item =
    asRecord(data) ??
    (Array.isArray(data) && data.length > 0 ? asRecord(data[0]) : undefined) ??
    {};
  const output = asRecord(obj.output);
  const content = asRecord(obj.content);
  const video = asRecord(obj.video);
  const nestedResult = asRecord(obj.result);
  const itemOutput = asRecord(item.output);
  const itemContent = asRecord(item.content);
  const works = Array.isArray(obj.works) ? obj.works : Array.isArray(item.works) ? item.works : [];
  const firstWork = works.length > 0 ? asRecord(works[0]) : undefined;
  const workResource = firstWork ? asRecord(firstWork.resource) : undefined;
  const baseResp = asRecord(obj.base_resp) ?? asRecord(item.base_resp);
  const records = [obj, item, output, content, video, nestedResult, itemOutput, itemContent, firstWork, workResource].filter(
    (record): record is Record<string, unknown> => Boolean(record),
  );

  const direct: { b64?: string; url?: string; id?: string; status?: string; error?: string } = {};
  const b64 = firstString(...records.map((record) => record.b64_json));
  if (b64) direct.b64 = b64;
  const urlCandidate = firstString(
    obj.video_url,
    obj.url,
    obj.download_url,
    output?.video_url,
    output?.url,
    output?.download_url,
    content?.video_url,
    content?.url,
    content?.download_url,
    video?.url,
    nestedResult?.url,
    nestedResult?.video_url,
    workResource?.resource,
    workResource?.url,
    item.video_url,
    item.url,
    item.download_url,
    itemOutput?.video_url,
    itemOutput?.url,
    itemContent?.video_url,
    itemContent?.url,
  );
  if (urlCandidate) direct.url = urlCandidate;
  const idCandidate = firstString(
    obj.id,
    obj.task_id,
    obj.job_id,
    obj.file_id,
    output?.id,
    output?.task_id,
    output?.job_id,
    output?.file_id,
    content?.id,
    content?.task_id,
    content?.job_id,
    content?.file_id,
    item.id,
    item.task_id,
    item.job_id,
    item.file_id,
    firstWork?.id,
    firstWork?.task_id,
    firstWork?.file_id,
    firstWork?.task_id_str,
  );
  if (idCandidate) direct.id = idCandidate;
  const statusCandidate = firstString(
    obj.status,
    obj.state,
    obj.task_status,
    output?.status,
    output?.state,
    output?.task_status,
    content?.status,
    content?.state,
    content?.task_status,
    item.status,
    item.state,
    item.task_status,
    firstWork?.status,
    firstWork?.task_status,
  );
  if (statusCandidate) direct.status = statusCandidate.toLowerCase();
  let failedBaseResp: string | undefined;
  if (baseResp) {
    const code = baseResp.status_code;
    if (code !== undefined && code !== 0 && code !== '0') {
      failedBaseResp = firstString(baseResp.status_msg, baseResp.status_message);
    }
  }
  const errorCandidate = firstString(
    extractObjectError(obj.error),
    obj.fail_reason,
    isSuccessMessage(firstString(obj.message)) ? undefined : firstString(obj.message),
    extractObjectError(output?.error),
    output?.fail_reason,
    extractObjectError(content?.error),
    content?.fail_reason,
    extractObjectError(item.error),
    isSuccessMessage(firstString(item.message)) ? undefined : firstString(item.message),
    item.fail_reason,
    extractObjectError(firstWork?.error),
    failedBaseResp,
  );
  if (errorCandidate) direct.error = errorCandidate;
  return direct;
}
async function downloadVideoUrl(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  validateExternalUrl(url);
  const response = await fetchWithTimeout(
    url,
    { method: 'GET', ...(signal ? { signal } : {}) },
    timeoutMs,
  );
  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(`视频下载失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`);
  }
  const buffer = await readResponseBytesWithLimit(response, MAX_VIDEO_BYTES, '视频下载');
  if (buffer.length === 0) throw new Error('视频下载失败：返回空内容');
  return buffer;
}

function decodeBase64Video(value: string): Buffer {
  const cleaned = value.replace(/^data:[^;]+;base64,/i, '').trim();
  const buffer = Buffer.from(cleaned, 'base64');
  if (buffer.length === 0) throw new Error('视频解码失败：base64 内容为空');
  return buffer;
}

export function resolvePollUrl(base: string, pollPath: string | undefined, jobId: string): string {
  const template = (pollPath ?? '').trim() || '/video/generations/{id}';
  const encoded = encodeURIComponent(jobId);
  if (template.includes('{id}')) {
    const path = template.replace(/\{id\}/g, encoded);
    return /^https?:\/\//i.test(path) ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  }
  if (/^https?:\/\//i.test(template)) {
    // Full absolute poll URL without a {id} placeholder: keep it as-is when the
    // job id is already present in the query/path; otherwise append id=.
    const endsWithId =
      new RegExp(`(?:[?&]id=|[?&]task_id=|[?&]job_id=|\\/${encoded}(?:\\?|$))`).test(template) ||
      new URL(template).searchParams.has('id') ||
      new URL(template).searchParams.has('task_id') ||
      new URL(template).searchParams.has('job_id');
    if (endsWithId) return template;
    const url = new URL(template);
    url.searchParams.set('id', jobId);
    return url.toString();
  }
  const path = `${template.startsWith('/') ? '' : '/'}${template}`;
  if (path.includes('?')) {
    const separator = path.endsWith('?') || path.endsWith('&') ? '' : '&';
    return `${base}${path}${separator}id=${encoded}`;
  }
  return `${base}${path.replace(/\/+$/, '')}/${encoded}`;
}

function isFailedStatus(status: string | undefined): boolean {
  return Boolean(
    status &&
      /^(failed|failure|error|cancelled|canceled|task_failed|task_fail|generate_failed)$|(?:^|_)(failed|failure|error|cancelled|canceled)(?:$|_)/i.test(
        status,
      ),
  );
}

function isSucceededStatus(status: string | undefined): boolean {
  return Boolean(
    status &&
      /^(succeeded|succeed|completed|complete|success|done|finished)$|(?:^|_)(succeeded|success|completed|finished)(?:$|_)/i.test(
        status,
      ),
  );
}

/**
 * Generates an image-to-video clip via an OpenAI-compatible video endpoint.
 * Supports providers that return video bytes/URLs synchronously AND providers
 * that return a task id which must be polled until completion.
 */
export async function generateVideoWithProvider(
  settings: ProviderSettings,
  input: ProviderVideoInput,
  options: ProviderVideoOptions = {},
): Promise<Buffer | null> {
  const endpoint = settings.video;
  if (!endpointReady(endpoint)) return null;
  const base = normalizeBaseUrl(endpoint.baseUrl);
  validateExternalUrl(base);
  const model = endpoint.model.trim() || 'sora-2';
  const timeoutMs = options.timeoutMs ?? 90000;
  const signal = options.signal;
  throwIfAborted(signal);
  const asyncMode: VideoAsyncModeOption =
    (options.asyncMode as VideoAsyncModeOption | undefined) ??
    (endpoint.asyncMode as VideoAsyncModeOption | undefined) ??
    'auto';
  const pollPath = options.pollPath !== undefined ? options.pollPath : endpoint.pollPath;
  const headers = { 'Content-Type': 'application/json', ...authHeaders(endpoint.apiKey) };

  const body: Record<string, unknown> = {
    model,
    prompt: input.prompt,
    duration: input.durationSec ?? 4,
    aspect_ratio: input.aspectRatio ?? '9:16',
  };
  if (input.cameraMove) body.camera_move = input.cameraMove;
  if (typeof input.seed === 'number' && Number.isFinite(input.seed)) body.seed = input.seed;
  if (input.startFrameDataUrl) {
    body.image = input.startFrameDataUrl;
    body.first_frame_image = input.startFrameDataUrl;
  }
  if (input.endFrameDataUrl) {
    body.last_frame_image = input.endFrameDataUrl;
  }
  if (input.referenceImages && input.referenceImages.length > 0) {
    body.reference_images = input.referenceImages;
  }

  const response = await fetchWithTimeout(
    `${base}/video/generations`,
    { method: 'POST', headers, body: JSON.stringify(body), ...(signal ? { signal } : {}) },
    timeoutMs,
  );
  if (!response.ok) {
    const snippet = await readErrorSnippet(response);
    throw new Error(`Video API 请求失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ''}`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (/^video\//i.test(contentType) || /application\/octet-stream/i.test(contentType)) {
    const buffer = await readResponseBytesWithLimit(response, MAX_VIDEO_BYTES, '视频响应');
    if (buffer.length < 128) throw new Error('Video API 返回了无效的视频内容');
    return buffer;
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    // Some providers mislabel binary MP4 responses; try reading as bytes.
    throw new Error('Video API 返回了无法解析的响应');
  }

  let direct = extractVideoDirect(payload);
  if (isFailedStatus(direct.status)) {
    throw new Error(`Video 生成失败${direct.error ? `：${direct.error}` : ''}`);
  }
  if (direct.url && !direct.b64) {
    return downloadVideoUrl(direct.url, Math.min(timeoutMs, 60000), signal);
  }
  if (direct.b64) return decodeBase64Video(direct.b64);
  if (!direct.id) {
    throw new Error('Video API 响应缺少视频地址或任务 ID');
  }
  if (asyncMode === 'sync') {
    // Sync mode expects a direct URL/bytes; still accept a completed payload with URL.
    throw new Error('Video API 未返回同步视频结果（缺少 video_url/url/b64_json）');
  }

  const jobId = direct.id;
  const intervalMs = Math.max(10, options.pollIntervalMs ?? VIDEO_POLL_INTERVAL_MS);
  const pollTimeoutMs = Math.max(intervalMs, options.pollTimeoutMs ?? VIDEO_POLL_TIMEOUT_MS);
  const deadline = Date.now() + pollTimeoutMs;
  let attempt = 0;
  let lastStatus = direct.status ?? 'queued';
  options.onProgress?.({ status: lastStatus, attempt, jobId });

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())), signal);
    throwIfAborted(signal);
    attempt += 1;
    const pollUrl = resolvePollUrl(base, pollPath, jobId);
    validateExternalUrl(pollUrl);
    const crossOriginPoll = originOf(pollUrl) !== originOf(base);
    const pollResponse = await fetchWithTimeout(
      pollUrl,
      {
        method: 'GET',
        headers: crossOriginPoll ? {} : authHeaders(endpoint.apiKey),
        ...(signal ? { signal } : {}),
      },
      timeoutMs,
    );
    if (!pollResponse.ok) {
      const snippet = await readErrorSnippet(pollResponse);
      throw new Error(`Video 轮询失败（HTTP ${pollResponse.status}）${snippet ? `：${snippet}` : ''}`);
    }
    const pollContentType = pollResponse.headers.get('content-type') ?? '';
    if (/^video\//i.test(pollContentType)) {
      const buffer = await readResponseBytesWithLimit(pollResponse, MAX_VIDEO_BYTES, '视频轮询');
      if (buffer.length < 128) throw new Error('Video 轮询返回了无效的视频内容');
      return buffer;
    }
    let pollPayload: unknown;
    try {
      pollPayload = (await pollResponse.json()) as unknown;
    } catch {
      throw new Error('Video 轮询响应解析失败');
    }
    direct = extractVideoDirect(pollPayload);
    lastStatus = direct.status ?? lastStatus;
    const pollProgress =
      pollPayload && typeof pollPayload === 'object' && typeof (pollPayload as { progress?: unknown }).progress === 'number'
        ? (pollPayload as { progress: number }).progress
        : undefined;
    options.onProgress?.({ status: lastStatus, progress: pollProgress, attempt, jobId });
    if (isFailedStatus(lastStatus)) {
      throw new Error(`Video 生成失败${direct.error ? `：${direct.error}` : ''}`);
    }
    if (direct.url) {
      return downloadVideoUrl(direct.url, Math.min(timeoutMs, 60000), signal);
    }
    if (direct.b64) return decodeBase64Video(direct.b64);
    if (isSucceededStatus(lastStatus)) {
      if (direct.error) throw new Error(`Video 生成失败：${direct.error}`);
      throw new Error('Video 任务已完成但未返回视频地址');
    }
  }
  throw new Error(`Video 生成轮询超时（任务 ${jobId}，状态 ${lastStatus}）`);
}

/* -------------------------------------------------------------------------- */
/* Remote TTS                                                                  */
/* -------------------------------------------------------------------------- */

export async function synthesizeRemoteSpeech(
  settings: ProviderSettings,
  text: string,
  voice?: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Buffer | null> {
  const endpoint = settings.tts;
  if (!endpointReady(endpoint)) return null;
  const base = normalizeBaseUrl(endpoint.baseUrl);
  validateExternalUrl(base);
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
      ...(options.signal ? { signal: options.signal } : {}),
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
  const buffer = await readResponseBytesWithLimit(response, MAX_AUDIO_BYTES, '音频响应');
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
          headers: {
            ...headers,
            ...opencodeGoHeaders(base, 'dramamesh-provider-test'),
          },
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
            size: '1024x1024',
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
            aspect_ratio: '9:16',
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
    validateExternalUrl(base);
  } catch (error) {
    return {
      ok: false,
      message: `${KIND_LABEL[kind]} Base URL 被安全策略拒绝：${describeFetchError(error)}`,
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
    // Consume body to avoid dangling sockets, and validate image/tts/video payloads lightly.
    if (kind === 'tts') {
      const buffer = await readResponseBytesWithLimit(response, MAX_AUDIO_BYTES, '音频响应');
      if (buffer.length < 64) {
        return { ok: false, message: `${KIND_LABEL[kind]} 返回内容为空，未检测到有效音频`, latencyMs };
      }
    } else if (kind === 'image') {
      const contentType = response.headers.get('content-type') ?? '';
      if (/application\/json/i.test(contentType)) {
        const payload = (await response.json()) as unknown;
        if (!extractImageCandidate(payload)) {
          return { ok: false, message: `${KIND_LABEL[kind]} 返回 JSON 但缺少 data[0]，请确认兼容 OpenAI Images API`, latencyMs };
        }
      } else if (/^image\//i.test(contentType)) {
        const buffer = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES, '图片响应');
        if (buffer.length < 64) {
          return { ok: false, message: `${KIND_LABEL[kind]} 返回内容为空，未检测到有效图片`, latencyMs };
        }
      } else {
        const buffer = await readResponseBytesWithLimit(response, MAX_IMAGE_BYTES, '图片响应');
        if (buffer.length < 64) {
          return { ok: false, message: `${KIND_LABEL[kind]} 返回内容为空`, latencyMs };
        }
      }
    } else if (kind === 'video') {
      const contentType = response.headers.get('content-type') ?? '';
      if (/^video\//i.test(contentType) || /application\/octet-stream/i.test(contentType)) {
        const buffer = await readResponseBytesWithLimit(response, MAX_VIDEO_BYTES, '视频响应');
        if (buffer.length < 128) {
          return { ok: false, message: `${KIND_LABEL[kind]} 返回视频内容为空`, latencyMs };
        }
      } else if (/application\/json/i.test(contentType)) {
        const payload = (await response.json()) as unknown;
        const parsed = extractVideoDirect(payload);
        if (isFailedStatus(parsed.status)) {
          return {
            ok: false,
            message: `${KIND_LABEL[kind]} 任务失败${parsed.error ? `：${parsed.error}` : ''}`,
            latencyMs,
          };
        }
        if (!parsed.id && !parsed.url && !parsed.b64) {
          return {
            ok: false,
            message: `${KIND_LABEL[kind]} 返回 JSON 但缺少任务 ID 或视频 URL，请确认兼容 Video API`,
            latencyMs,
          };
        }
      } else {
        const buffer = await readResponseBytesWithLimit(response, MAX_VIDEO_BYTES, '视频响应');
        if (buffer.length < 32) {
          return { ok: false, message: `${KIND_LABEL[kind]} 返回内容为空`, latencyMs };
        }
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
