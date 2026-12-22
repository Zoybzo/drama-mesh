import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderSettings } from '@drama-mesh/shared';
import { testProviderEndpoint, tryLlmChat } from '../engines/ai-provider.js';
import { brainstormProjectDraft } from '../engines/brainstorm-engine.js';

function makeSettings(
  overrides: {
    mode?: ProviderSettings['mode'];
    llm?: Partial<ProviderSettings['llm']>;
  } = {},
): ProviderSettings {
  return {
    mode: overrides.mode ?? 'hybrid',
    llm: {
      enabled: true,
      baseUrl: 'http://93.184.216.34/v1',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
      ...overrides.llm,
    },
    image: { enabled: false, baseUrl: '', apiKey: '', model: '' },
    video: {
      enabled: false,
      baseUrl: '',
      apiKey: '',
      model: '',
      asyncMode: 'auto',
      pollPath: '',
    },
    tts: { enabled: false, baseUrl: '', apiKey: '', model: '', defaultVoice: '' },
  };
}

function llmResponse(content: string, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function offlineSettings(): ProviderSettings {
  return makeSettings({ mode: 'local_studio', llm: { enabled: false } });
}

describe('brainstormProjectDraft', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('offline mode extracts ratio, style, genre, episodes, title and story (engine: local)', async () => {
    const result = await brainstormProjectDraft(
      {
        messages: [
          {
            role: 'user',
            content:
              '我想拍一部港风悬疑短剧，叫《雨夜霓虹》，16:9 横屏，20集，讲的是失忆女侦探在雨夜追查连环失踪案。',
          },
        ],
      },
      offlineSettings(),
    );

    expect(result.engine).toBe('local');
    expect(result.draft.title).toBe('雨夜霓虹');
    expect(result.draft.aspectRatio).toBe('16:9');
    expect(result.draft.visualStyle).toBe('retro-hongkong-film');
    expect(result.draft.genre).toContain('悬疑');
    expect(result.draft.targetEpisodes).toBe(20);
    expect(result.draft.logline).toContain('失忆女侦探');
    expect(result.draft.outlineSourceText).toContain('失忆女侦探');
    expect(result.readyToCreate).toBe(true);
    expect(result.reply.length).toBeGreaterThan(0);
    expect(result.suggestedQuestions.length).toBeGreaterThanOrEqual(2);
    expect(result.suggestedQuestions.length).toBeLessThanOrEqual(4);
  });

  it('preserves user-authored draft fields that the latest message does not mention', async () => {
    const result = await brainstormProjectDraft(
      {
        messages: [{ role: 'user', content: '再加一句：她发现凶手竟是自己失散多年的姐姐。' }],
        draft: {
          title: '用户剧名',
          logline: '用户写的梗概',
          genre: '古装权谋',
          aspectRatio: '3:4',
          visualStyle: 'chinese-ink-wuxia',
          targetEpisodes: 8,
          outlineSourceText: '用户原有大纲设定',
        },
      },
      offlineSettings(),
    );

    expect(result.engine).toBe('local');
    expect(result.draft.title).toBe('用户剧名');
    expect(result.draft.logline).toBe('用户写的梗概');
    expect(result.draft.genre).toBe('古装权谋');
    expect(result.draft.aspectRatio).toBe('3:4');
    expect(result.draft.visualStyle).toBe('chinese-ink-wuxia');
    expect(result.draft.targetEpisodes).toBe(8);
    expect(result.draft.outlineSourceText).toContain('用户原有大纲设定');
    expect(result.draft.outlineSourceText).toContain('失散多年的姐姐');
    expect(result.readyToCreate).toBe(true);
  });

  it('hybrid LLM: parses markdown-fenced JSON, updates draft, and sends full multi-turn history', async () => {
    const captured: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return llmResponse(
        [
          '```json',
          JSON.stringify({
            reply: '好，已按你的想法整理成提案。',
            draft: {
              title: '霓虹追凶',
              logline: '失忆女侦探在雨夜霓虹城追查连环失踪案。',
              genre: '悬疑罪案',
              aspectRatio: '16:9',
              visualStyle: 'anime-cel-shaded',
              targetEpisodes: 24,
              outlineSourceText: '主角失忆，靠一本旧笔记追查连环失踪案。',
            },
            readyToCreate: true,
            suggestedQuestions: ['把风格换成港风复古胶片', '目标改成 12 集'],
          }),
          '```',
        ].join('\n'),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const messages = [
      { role: 'user' as const, content: '我想做一个悬疑漫剧。' },
      { role: 'assistant' as const, content: '主角和核心冲突想怎么设定？' },
      { role: 'user' as const, content: '失忆女侦探追查连环失踪案，做成动漫风格，24集。' },
    ];
    const result = await brainstormProjectDraft(
      { messages, draft: { title: '', logline: '', genre: '', targetEpisodes: 10 } },
      makeSettings(),
    );

    expect(result.engine).toBe('llm');
    expect(result.reply).toContain('提案');
    expect(result.draft.title).toBe('霓虹追凶');
    expect(result.draft.aspectRatio).toBe('16:9');
    expect(result.draft.visualStyle).toBe('anime-cel-shaded');
    expect(result.draft.targetEpisodes).toBe(24);
    expect(result.readyToCreate).toBe(true);
    expect(result.suggestedQuestions).toEqual(['把风格换成港风复古胶片', '目标改成 12 集']);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = captured[0];
    const sentMessages = body?.messages as Array<{ role: string; content: string }>;
    expect(sentMessages[0]?.role).toBe('system');
    expect(sentMessages[0]?.content).toContain('cyberpunk-neon-noir');
    expect(sentMessages[0]?.content).toContain('3:4');
    expect(sentMessages.slice(1)).toEqual(messages);
  });

  it('sanitizes invalid LLM aspectRatio/visualStyle: keeps valid old draft values or drops dirty ones', async () => {
    const badJson = JSON.stringify({
      reply: '好的',
      draft: {
        title: '',
        aspectRatio: '1:1',
        visualStyle: 'not-a-style',
        targetEpisodes: 999,
      },
      readyToCreate: true,
      suggestedQuestions: [],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => llmResponse(badJson)),
    );

    const withBase = await brainstormProjectDraft(
      {
        messages: [{ role: 'user', content: '调整一下' }],
        draft: {
          title: '旧剧名',
          aspectRatio: '9:16',
          visualStyle: 'cyberpunk-neon-noir',
        },
      },
      makeSettings(),
    );
    expect(withBase.engine).toBe('llm');
    expect(withBase.draft.title).toBe('旧剧名');
    expect(withBase.draft.aspectRatio).toBe('9:16');
    expect(withBase.draft.visualStyle).toBe('cyberpunk-neon-noir');
    expect(withBase.draft.targetEpisodes).toBe(120);

    const withoutBase = await brainstormProjectDraft(
      { messages: [{ role: 'user', content: '先随便看看' }] },
      makeSettings(),
    );
    expect(withoutBase.engine).toBe('llm');
    expect(withoutBase.draft.aspectRatio).toBeUndefined();
    expect(withoutBase.draft.visualStyle).toBeUndefined();
    expect(JSON.stringify(withoutBase.draft)).not.toContain('1:1');
    expect(JSON.stringify(withoutBase.draft)).not.toContain('not-a-style');
  });

  it('falls back to local guide when LLM returns HTTP 500 or unparseable payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream error', { status: 500 })),
    );
    const onHttpError = await brainstormProjectDraft(
      { messages: [{ role: 'user', content: '我想做一部港风悬疑短剧，10集。' }] },
      makeSettings(),
    );
    expect(onHttpError.engine).toBe('local');
    expect(onHttpError.draft.visualStyle).toBe('retro-hongkong-film');
    expect(onHttpError.draft.targetEpisodes).toBe(10);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => llmResponse('这不是 JSON，只是普通文本 { broken')),
    );
    const onBadJson = await brainstormProjectDraft(
      { messages: [{ role: 'user', content: '竖屏甜宠，叫《心动信号》' }] },
      makeSettings(),
    );
    expect(onBadJson.engine).toBe('local');
    expect(onBadJson.draft.aspectRatio).toBe('9:16');
    expect(onBadJson.draft.title).toBe('心动信号');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => llmResponse(JSON.stringify({ reply: '缺少 draft 字段' }))),
    );
    const onMissingDraft = await brainstormProjectDraft(
      { messages: [{ role: 'user', content: '想做一个古风武侠故事' }] },
      makeSettings(),
    );
    expect(onMissingDraft.engine).toBe('local');
    expect(onMissingDraft.draft.visualStyle).toBe('chinese-ink-wuxia');
  });
});

describe('tryLlmChat message compatibility', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses provided messages[] when present', async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> });
        return llmResponse('ok');
      }),
    );
    const history = [
      { role: 'user' as const, content: '第一轮' },
      { role: 'assistant' as const, content: '追问' },
      { role: 'user' as const, content: '第二轮' },
    ];
    const reply = await tryLlmChat(makeSettings(), {
      system: '系统提示',
      messages: history,
      user: '第二轮',
    });
    expect(reply).toBe('ok');
    expect(bodies[0]?.messages).toEqual([{ role: 'system', content: '系统提示' }, ...history]);
  });

  it('keeps legacy single-turn [system, user] payload when messages is omitted', async () => {
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> });
        return llmResponse('legacy ok');
      }),
    );
    const reply = await tryLlmChat(makeSettings(), { system: 'S', user: 'U' });
    expect(reply).toBe('legacy ok');
    expect(bodies[0]?.messages).toEqual([
      { role: 'system', content: 'S' },
      { role: 'user', content: 'U' },
    ]);
  });

  it('sends x-opencode-session and custom User-Agent only for OpenCode Go endpoints', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
        return llmResponse('ok');
      }),
    );

    const openCodeSettings = makeSettings({
      llm: {
        baseUrl: 'https://opencode.ai/inference/go/openai/v1',
        model: 'deepseek-v4.1-flash',
      },
    });
    await tryLlmChat(openCodeSettings, {
      system: 'S',
      user: 'U',
      sessionId: 'sess-stable-123',
    });
    const pingResult = await testProviderEndpoint(openCodeSettings, 'llm');
    expect(pingResult.ok).toBe(true);

    await tryLlmChat(makeSettings({ llm: { baseUrl: 'https://api.openai.com/v1' } }), {
      system: 'S',
      user: 'U',
    });

    expect(calls[0]?.headers['x-opencode-session']).toBe('sess-stable-123');
    expect(calls[0]?.headers['User-Agent']).toBe('drama-mesh/0.1.0');
    expect(calls[1]?.headers['x-opencode-session']).toBe('dramamesh-provider-test');
    expect(calls[1]?.headers['User-Agent']).toBe('drama-mesh/0.1.0');
    expect(calls[2]?.headers['x-opencode-session']).toBeUndefined();
    expect(calls[2]?.headers['User-Agent']).toBeUndefined();
  });
});
