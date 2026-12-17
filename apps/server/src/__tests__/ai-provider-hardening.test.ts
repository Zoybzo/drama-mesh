import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProviderSettings } from '@drama-mesh/shared';
import {
  assertSafeExternalUrl,
  extractVideoDirect,
  fetchWithTimeout,
  generateImageWithProvider,
  generateVideoWithProvider,
  readResponseBytesWithLimit,
  resolvePollUrl,
  validateExternalUrl,
} from '../engines/ai-provider.js';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(128, 0x01),
]);

function makeSettings(overrides: {
  image?: Partial<ProviderSettings['image']>;
  video?: Partial<ProviderSettings['video']>;
} = {}): ProviderSettings {
  return {
    mode: 'hybrid',
    llm: {
      enabled: false,
      baseUrl: 'http://93.184.216.34/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
    },
    image: {
      enabled: true,
      baseUrl: 'http://93.184.216.34/v1',
      apiKey: 'sk-image-secret',
      model: 'gpt-image-1',
      ...overrides.image,
    },
    video: {
      enabled: true,
      baseUrl: 'http://93.184.216.34/v1',
      apiKey: 'sk-video-secret',
      model: 'sora-2',
      asyncMode: 'auto',
      pollPath: '',
      ...overrides.video,
    },
    tts: {
      enabled: false,
      baseUrl: '',
      apiKey: '',
      model: 'tts-1',
      defaultVoice: 'alloy',
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AI provider SSRF hardening', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('blocks IPv4-mapped IPv6 hex metadata/loopback/private addresses', () => {
    expect(() => validateExternalUrl('http://[::ffff:169.254.169.254]/latest/meta-data')).toThrow(
      /云元数据/,
    );
    expect(() => validateExternalUrl('http://[::ffff:127.0.0.1]/')).toThrow(/本机回环/);
    expect(() =>
      validateExternalUrl('http://[::ffff:127.0.0.1]/', { allowLoopback: false }),
    ).toThrow(/本机回环/);
    expect(() => validateExternalUrl('http://[::ffff:10.0.0.1]/')).toThrow(/内网|保留/);
    expect(() => validateExternalUrl('http://[::ffff:192.168.1.10]/')).toThrow(/内网|保留/);
    expect(validateExternalUrl('http://[::ffff:127.0.0.1]/', { allowLoopback: true })).toBe(
      'http://[::ffff:127.0.0.1]/',
    );
  });

  it('does not falsely reject public domains starting with fc/fd/fe8-feb', () => {
    expect(validateExternalUrl('https://fd.example.com/v1')).toBe('https://fd.example.com/v1');
    expect(validateExternalUrl('https://fc-api.example.com/v1')).toBe(
      'https://fc-api.example.com/v1',
    );
    expect(validateExternalUrl('https://fe8-cdn.example.com/v1')).toBe(
      'https://fe8-cdn.example.com/v1',
    );
    expect(validateExternalUrl('https://feb.example.org/v1')).toBe('https://feb.example.org/v1');
    expect(() => validateExternalUrl('http://[fd00::1]/')).toThrow(/内网|保留/);
    expect(() => validateExternalUrl('http://[fe80::1]/')).toThrow(/内网|保留/);
  });

  it('validates DNS resolutions and blocks private/loopback/metadata results', async () => {
    const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
    await expect(
      assertSafeExternalUrl('https://cdn.example.test/file.png', { lookup: publicLookup }),
    ).resolves.toBe('https://cdn.example.test/file.png');

    await expect(
      assertSafeExternalUrl('https://evil.example.test/file.png', {
        lookup: async () => [{ address: '10.0.0.5', family: 4 }],
      }),
    ).rejects.toThrow(/解析到内网/);

    await expect(
      assertSafeExternalUrl('https://evil.example.test/file.png', {
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).rejects.toThrow(/解析到内网/);

    await expect(
      assertSafeExternalUrl('https://evil.example.test/file.png', {
        lookup: async () => [{ address: '169.254.169.254', family: 4 }],
      }),
    ).rejects.toThrow(/解析到内网/);

    await expect(
      assertSafeExternalUrl('https://evil.example.test/file.png', {
        lookup: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '192.168.0.8', family: 4 },
        ],
      }),
    ).rejects.toThrow(/解析到内网/);

    const notFound = Object.assign(new Error('getaddrinfo ENOTFOUND mock.example.test'), {
      code: 'ENOTFOUND',
    });
    await expect(
      assertSafeExternalUrl('https://mock.example.test/v1', {
        lookup: async () => {
          throw notFound;
        },
      }),
    ).resolves.toBe('https://mock.example.test/v1');

    // allowLocal opt-in skips the DNS rejection for local model integrations.
    await expect(
      assertSafeExternalUrl('https://local.example.test/v1', {
        allowLocal: true,
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).resolves.toBe('https://local.example.test/v1');
  });

  it('blocks redirects to cloud metadata and loopback without issuing a second request', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchWithTimeout('http://93.184.216.34/start', { method: 'GET' })).rejects.toThrow(
      /云元数据/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const loopbackMock = vi.fn(async () =>
      new Response(null, {
        status: 307,
        headers: { location: 'http://127.0.0.1:8080/internal' },
      }),
    );
    vi.stubGlobal('fetch', loopbackMock);
    await expect(fetchWithTimeout('http://93.184.216.34/start', { method: 'GET' })).rejects.toThrow(
      /本机回环/,
    );
    expect(loopbackMock).toHaveBeenCalledTimes(1);
  });

  it('strips sensitive headers on cross-origin redirects and downgrades POST to GET', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://93.184.216.35/final' },
        });
      }
      return new Response('ok', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await fetchWithTimeout(
      'http://93.184.216.34/start',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-token',
          Cookie: 'session=abc',
          'X-Api-Key': 'secret-key',
          'Content-Type': 'application/json',
          'X-Trace': 'keep-me',
        },
        body: JSON.stringify({ hello: 'world' }),
      },
      5000,
    );
    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);

    const firstHeaders = calls[0]!.init.headers as Record<string, string>;
    expect(firstHeaders.Authorization).toBe('Bearer secret-token');
    expect(firstHeaders.Cookie).toBe('session=abc');
    expect(firstHeaders['X-Api-Key']).toBe('secret-key');
    expect(calls[0]!.init.redirect).toBe('manual');

    const secondHeaders = calls[1]!.init.headers as Record<string, string>;
    const lowerNames = Object.keys(secondHeaders).map((name) => name.toLowerCase());
    expect(lowerNames).not.toContain('authorization');
    expect(lowerNames).not.toContain('cookie');
    expect(lowerNames).not.toContain('x-api-key');
    expect(secondHeaders['X-Trace']).toBe('keep-me');
    expect(calls[1]!.init.method).toBe('GET');
    expect(calls[1]!.init.body).toBeUndefined();
  });

  it('caps redirect chains at five hops', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: '/loop' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchWithTimeout('http://93.184.216.34/loop', { method: 'GET' })).rejects.toThrow(
      /重定向次数过多/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});

describe('AI provider response size limits', () => {
  it('rejects responses exceeding Content-Length before reading the stream', async () => {
    const response = new Response('tiny', {
      status: 200,
      headers: { 'content-length': '1024' },
    });
    await expect(readResponseBytesWithLimit(response, 100, '图片响应')).rejects.toThrow(
      /Content-Length 1024 字节 > 100 字节/,
    );
  });

  it('rejects streamed bodies once cumulative bytes exceed the limit', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });
    const response = new Response(stream, { status: 200 });
    await expect(readResponseBytesWithLimit(response, 100, '图片响应')).rejects.toThrow(
      /响应体积超过上限/,
    );

    const ok = await readResponseBytesWithLimit(new Response(new Uint8Array(50)), 100, '图片响应');
    expect(ok.length).toBe(50);
  });

  it('applies the image size limit inside generateImageWithProvider', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(new Uint8Array(200), {
        status: 200,
        headers: { 'content-type': 'image/png', 'content-length': String(40 * 1024 * 1024) },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(generateImageWithProvider(makeSettings(), 'a red circle')).rejects.toThrow(
      /图片响应.*响应体积超过上限/,
    );
  });
});

describe('AI provider OpenAI compatibility retries', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('drops seed and negative_prompt after a gpt-image-1 400 Unknown parameter response', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init: RequestInit = {}) => {
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      bodies.push(body);
      if ('seed' in body || 'negative_prompt' in body) {
        const field = 'seed' in body ? 'seed' : 'negative_prompt';
        return jsonResponse({ error: { message: `Unknown parameter: '${field}'.` } }, 400);
      }
      return jsonResponse({ data: [{ b64_json: PNG_BYTES.toString('base64') }] });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateImageWithProvider(makeSettings(), 'shot frame', {
      aspectRatio: '9:16',
      seed: 12345,
      negativePrompt: 'blurry, watermark',
    });
    expect(result).not.toBeNull();
    expect(result!.length).toBe(PNG_BYTES.length);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]!.seed).toBe(12345);
    expect(bodies[0]!.negative_prompt).toBe('blurry, watermark');
    expect(bodies[0]!.response_format).toBe('b64_json');
    expect(bodies[1]!.seed).toBeUndefined();
    expect(bodies[1]!.negative_prompt).toBeUndefined();
    expect(bodies[1]!.response_format).toBeUndefined();
  });

  it('keeps the real /images/edits 400 error text when primary and fallback sizes match', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toContain('/images/edits');
      return new Response(
        JSON.stringify({ error: { message: "Unknown parameter: 'input_fidelity'." } }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      generateImageWithProvider(makeSettings(), 'character portrait', {
        aspectRatio: '1:1',
        referenceImageBuffers: [
          {
            buffer: PNG_BYTES,
            mimeType: 'image/png',
            filename: 'reference.png',
          },
        ],
      }),
    ).rejects.toThrow(/HTTP 400.*Unknown parameter: 'input_fidelity'/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('AI provider video polling hardening', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('aborts a pending video poll loop immediately via AbortSignal', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('/video/generations') && !String(url).includes('/video/tasks')) {
        return jsonResponse({ id: 'job-1', status: 'queued' });
      }
      return jsonResponse({ id: 'job-1', status: 'processing' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const startedAt = Date.now();
    const promise = generateVideoWithProvider(
      makeSettings(),
      { prompt: 'slow dolly in', durationSec: 4 },
      {
        asyncMode: 'async',
        pollIntervalMs: 10_000,
        pollTimeoutMs: 60_000,
        timeoutMs: 60_000,
        signal: controller.signal,
      },
    );
    const timer = setTimeout(() => controller.abort(), 30);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    clearTimeout(timer);
    expect(Date.now() - startedAt).toBeLessThan(2000);
    // Aborted during the wait between submits and the first poll request.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('omits Authorization for cross-origin poll URLs and sends it same-origin', async () => {
    const seenAuth: Array<{ url: string; auth: string | undefined }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      seenAuth.push({ url: String(url), auth: headers.Authorization });
      if (String(url).endsWith('/video/generations')) {
        return jsonResponse({ id: 'job-2', status: 'queued' });
      }
      if (String(url).includes('/video/tasks/job-2')) {
        return jsonResponse({ id: 'job-2', status: 'processing' });
      }
      return jsonResponse({ status: 'failed', message: 'stop polling' });
    });
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const promise = generateVideoWithProvider(
      makeSettings(),
      { prompt: 'test' },
      {
        asyncMode: 'async',
        pollPath: 'http://93.184.216.35/status',
        pollIntervalMs: 10,
        pollTimeoutMs: 3000,
        timeoutMs: 3000,
        signal: controller.signal,
      },
    );
    await expect(promise).rejects.toThrow(/Video 生成失败/);
    const submit = seenAuth.find((entry) => entry.url.endsWith('/video/generations'));
    const poll = seenAuth.find((entry) => entry.url.startsWith('http://93.184.216.35/status'));
    expect(submit?.auth).toBe('Bearer sk-video-secret');
    expect(poll).toBeTruthy();
    expect(poll?.url).toContain('id=job-2');
    expect(poll?.auth).toBeUndefined();
  });

  it('surfaces malformed poll JSON as a clear error instead of an uncaught exception', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/video/generations')) {
        return jsonResponse({ id: 'job-3', status: 'queued' });
      }
      return new Response('not-json', { status: 200, headers: { 'content-type': 'text/plain' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      generateVideoWithProvider(
        makeSettings(),
        { prompt: 'test' },
        { asyncMode: 'async', pollIntervalMs: 10, pollTimeoutMs: 1000, timeoutMs: 1000 },
      ),
    ).rejects.toThrow(/轮询响应解析失败/);
  });

  it('handles resolvePollUrl full URLs, placeholders, query strings and defaults', () => {
    expect(resolvePollUrl('https://api.example.com/v1', undefined, 'job-1')).toBe(
      'https://api.example.com/v1/video/generations/job-1',
    );
    expect(resolvePollUrl('https://api.example.com/v1', '/video/generations/{id}', 'job 1')).toBe(
      'https://api.example.com/v1/video/generations/job%201',
    );
    expect(
      resolvePollUrl('https://api.example.com/v1', 'https://poll.example.com/tasks/{id}', 'job-1'),
    ).toBe('https://poll.example.com/tasks/job-1');
    expect(
      resolvePollUrl('https://api.example.com/v1', 'https://poll.example.com/tasks/job-1', 'job-1'),
    ).toBe('https://poll.example.com/tasks/job-1');
    expect(
      resolvePollUrl('https://api.example.com/v1', 'https://poll.example.com/tasks', 'job-1'),
    ).toBe('https://poll.example.com/tasks?id=job-1');
    expect(
      resolvePollUrl('https://api.example.com/v1', '/custom/status?token=abc', 'job-1'),
    ).toBe('https://api.example.com/v1/custom/status?token=abc&id=job-1');
  });

  it('extracts object-shaped errors and ignores success messages in extractVideoDirect', () => {
    const objectError = extractVideoDirect({
      id: 'task-1',
      status: 'failed',
      error: { message: '内容违规' },
    });
    expect(objectError.error).toBe('内容违规');
    expect(objectError.status).toBe('failed');

    const nestedError = extractVideoDirect({
      output: { error: { message: 'nested failure' } },
    });
    expect(nestedError.error).toBe('nested failure');

    const success = extractVideoDirect({
      id: 'task-2',
      status: 'completed',
      message: 'success',
      url: 'https://cdn.example.com/video.mp4',
    });
    expect(success.error).toBeUndefined();
    expect(success.url).toBe('https://cdn.example.com/video.mp4');

    const bareSuccess = extractVideoDirect({
      message: 'success',
      url: 'https://cdn.example.com/video.mp4',
    });
    expect(bareSuccess.error).toBeUndefined();

    const failedMessage = extractVideoDirect({ status: 'failed', message: 'quota exceeded' });
    expect(failedMessage.error).toBe('quota exceeded');
  });
});

describe('Settings agentPrompts role validation', () => {
  let t: TestApp;
  let directorHeaders: Record<string, string>;

  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
    directorHeaders = actorHeaders('总导演·林', 'director', '#F59E0B', 'hardening-director');
  }, 60_000);

  afterAll(async () => {
    await t?.cleanup();
  });

  it('rejects unknown agentPrompts role keys and accepts valid ones', async () => {
    const base = {
      mode: 'local_studio',
      llm: {
        enabled: false,
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        model: 'gpt-4o-mini',
      },
      image: {
        enabled: false,
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        model: 'gpt-image-1',
      },
      video: {
        enabled: false,
        baseUrl: '',
        apiKey: '',
        model: '',
        asyncMode: 'auto',
        pollPath: '',
      },
      tts: {
        enabled: false,
        baseUrl: 'https://api.example.com/v1',
        apiKey: '',
        model: 'tts-1',
        defaultVoice: 'alloy',
      },
    };

    const rejected = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      headers: directorHeaders,
      body: { ...base, agentPrompts: { unknown_role: 'should not persist' } },
    });
    expect(rejected.status).toBe(400);
    expect(JSON.stringify(rejected.body)).toMatch(/unknown_role|VALIDATION_ERROR|不支持/);

    const rejectedEmpty = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      headers: directorHeaders,
      body: { ...base, agentPrompts: { hacker: '' } },
    });
    expect(rejectedEmpty.status).toBe(400);

    const accepted = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      headers: directorHeaders,
      body: {
        ...base,
        agentPrompts: {
          outline_architect: '大纲提示词',
          quality_reviewer: '质检提示词',
        },
      },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.agentPrompts).toEqual({
      outline_architect: '大纲提示词',
      quality_reviewer: '质检提示词',
    });
  });
});
