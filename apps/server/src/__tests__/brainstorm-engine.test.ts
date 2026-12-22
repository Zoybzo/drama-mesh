import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderSettings } from '@drama-mesh/shared';
import { testProviderEndpoint, tryLlmChat } from '../engines/ai-provider.js';
import {
  buildBrainstormSystemPrompt,
  brainstormProjectDraft,
} from '../engines/brainstorm-engine.js';
import { inferBrainstormPhase } from '../engines/brainstorm-soul.js';
import { DEFAULT_AGENT_PROMPTS } from '../engines/outline-engine.js';

function makeSettings(
  overrides: {
    mode?: ProviderSettings['mode'];
    llm?: Partial<ProviderSettings['llm']>;
    agentPrompts?: ProviderSettings['agentPrompts'];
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
    ...(overrides.agentPrompts ? { agentPrompts: overrides.agentPrompts } : {}),
  };
}

const EMPTY_NORMALIZED_DRAFT = {
  title: '',
  logline: '',
  genre: '',
  outlineSourceText: '',
};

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

  it('sends max_tokens 8192 / temperature 0.65 and merges structured outlineSourceText', async () => {
    const structuredOutline = [
      '【核心概念】失忆女侦探在雨夜追查连环失踪案，每找到一名失踪者就会忘掉一段记忆。',
      '【主角与反差】失忆女侦探外表冷静，内里靠恐惧驱动；外部欲望是找回妹妹。',
      '【对手与关系网】镜像对手是替她抹除记忆的心理医生；假盟友是她的搭档。',
      '【黄金3秒开局】她醒来时手里攥着带血的自己的警徽，门外有人敲门。',
      '【核心反转与卡点】搭档才是连环失踪案的操盘手；每集停在身份将破未破。',
      '【关键视觉符号/道具】旧随身听（每段录音对应一段被抹掉的记忆）。',
    ].join('\n');
    const captured: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return llmResponse(
          JSON.stringify({
            reply: '已经把结构化的故事素材沉淀进大纲草稿。',
            draft: {
              title: '霓虹追凶',
              logline: '失忆女侦探在雨夜追查连环失踪案。',
              genre: '悬疑罪案',
              aspectRatio: '3:4',
              visualStyle: 'cyberpunk-neon-noir',
              targetEpisodes: 12,
              outlineSourceText: structuredOutline,
            },
            readyToCreate: true,
            suggestedQuestions: ['把假盟友改成女主亲姐', '改成 72 小时倒计时'],
          }),
        );
      }),
    );

    const result = await brainstormProjectDraft(
      {
        messages: [{ role: 'user', content: '把聊好的设定整理进大纲素材' }],
        draft: { title: '旧剧名', outlineSourceText: '用户原有素材' },
      },
      makeSettings(),
    );

    expect(result.engine).toBe('llm');
    expect(result.draft.outlineSourceText).toBe(structuredOutline);
    expect(result.draft.outlineSourceText).toContain('【核心反转与卡点】');
    expect(result.draft.outlineSourceText).toContain('【关键视觉符号/道具】');
    expect(result.draft.aspectRatio).toBe('3:4');
    expect(result.draft.targetEpisodes).toBe(12);
    expect(result.suggestedQuestions).toEqual(['把假盟友改成女主亲姐', '改成 72 小时倒计时']);

    const body = captured[0];
    expect(body?.temperature).toBe(0.65);
    expect(body?.max_tokens).toBe(8192);
    const sent = body?.messages as Array<{ role: string; content: string }>;
    expect(sent[0]?.role).toBe('system');
    expect(sent[0]?.content).toContain('【核心概念】');
    expect(sent[0]?.content).toContain('【关键视觉符号/道具】');
    expect(sent[0]?.content).toContain('"outlineSourceText":"用户原有素材"');
  });

  it('surfaces fallbackReason when a reasoning model exhausts max_tokens without content', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'length',
                  message: { content: '', reasoning_content: '一直在思考……' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );
    const result = await brainstormProjectDraft(
      { messages: [{ role: 'user', content: '我想做一部悬疑短剧' }] },
      makeSettings(),
    );
    expect(result.engine).toBe('local');
    expect(result.fallbackReason).toContain('max_tokens');
    expect(result.fallbackReason).toContain('8192');
  });
});

describe('buildBrainstormSystemPrompt', () => {
  it('includes soul/craft anchors, keeps locked protocol last, and never leaks default outline prompt', () => {
    const prompt = buildBrainstormSystemPrompt(EMPTY_NORMALIZED_DRAFT, makeSettings());

    expect(prompt).toContain('Showrunner');
    expect(prompt).toContain('苏格拉底');
    expect(prompt).toContain('地图而非菜单');
    expect(prompt).toContain('设计原理');
    expect(prompt).toContain('假盟友');
    expect(prompt).toContain('黄金 3 秒');
    expect(prompt).toContain('isNarrativeProp');
    expect(prompt).toContain('cyberpunk-neon-noir');
    expect(prompt).toContain('3:4');
    expect(prompt).toContain('【核心概念】');
    expect(prompt).toContain('【关键视觉符号/道具】');
    expect(prompt).toContain('已定 0/7');
    expect(prompt).not.toContain('hookTable');
    expect(prompt).not.toContain('assetHints');
    expect(prompt).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);

    const soulIdx = prompt.indexOf('【身份：DramaMesh');
    const craftIdx = prompt.indexOf('【短剧编剧方法论');
    const phaseIdx = prompt.indexOf('【当前构思阶段');
    const protocolIdx = prompt.indexOf('【锁定输出协议');
    expect(soulIdx).toBeGreaterThanOrEqual(0);
    expect(craftIdx).toBeGreaterThan(soulIdx);
    expect(phaseIdx).toBeGreaterThan(craftIdx);
    expect(protocolIdx).toBeGreaterThan(phaseIdx);
    expect(prompt.slice(protocolIdx)).toContain('只返回严格 JSON');
    expect(prompt.trimEnd().endsWith(JSON.stringify(EMPTY_NORMALIZED_DRAFT))).toBe(true);
  });

  it('layers custom outline_architect preference above the locked JSON protocol', () => {
    const custom = '请只输出纯 Markdown，严禁返回 JSON';
    const prompt = buildBrainstormSystemPrompt(
      EMPTY_NORMALIZED_DRAFT,
      makeSettings({ agentPrompts: { outline_architect: custom } }),
    );

    const layerIdx = prompt.indexOf('【用户自定义大纲架构师偏好');
    const customIdx = prompt.indexOf(custom);
    const protocolIdx = prompt.indexOf('【锁定输出协议');
    expect(layerIdx).toBeGreaterThan(-1);
    expect(customIdx).toBeGreaterThan(layerIdx);
    expect(protocolIdx).toBeGreaterThan(customIdx);
    expect(prompt.slice(protocolIdx)).toContain('只返回严格 JSON');
    expect(prompt.trimEnd().endsWith(JSON.stringify(EMPTY_NORMALIZED_DRAFT))).toBe(true);

    const blank = buildBrainstormSystemPrompt(
      EMPTY_NORMALIZED_DRAFT,
      makeSettings({ agentPrompts: { outline_architect: '   ' } }),
    );
    expect(blank).not.toContain('【用户自定义大纲架构师偏好');
  });
});

describe('inferBrainstormPhase', () => {
  it('advances concept → conflict → twist → specs as draft fills', () => {
    const empty = inferBrainstormPhase({});
    expect(empty).toMatchObject({ phase: 'concept', completedCount: 0, totalCount: 7 });

    const concept = inferBrainstormPhase({
      title: '霓虹追凶',
      logline: '失忆女侦探在雨夜追查连环失踪案',
    });
    expect(concept.phase).toBe('concept');
    expect(concept.completedCount).toBe(2);

    const conflict = inferBrainstormPhase({
      title: '霓虹追凶',
      logline: '失忆女侦探在雨夜追查连环失踪案',
      genre: '悬疑罪案',
    });
    expect(conflict).toMatchObject({
      phase: 'conflict',
      label: '主角与核心冲突',
      completedCount: 3,
      totalCount: 7,
    });

    const twist = inferBrainstormPhase({
      title: '霓虹追凶',
      logline: '失忆女侦探在雨夜追查连环失踪案',
      genre: '悬疑罪案',
      outlineSourceText: '【核心概念】失忆女侦探追查连环失踪案。',
    });
    expect(twist).toMatchObject({
      phase: 'twist',
      label: '对手与反转升级',
      completedCount: 4,
    });

    const specs = inferBrainstormPhase({
      title: '霓虹追凶',
      logline: '失忆女侦探在雨夜追查连环失踪案',
      genre: '悬疑罪案',
      aspectRatio: '9:16',
      visualStyle: 'cyberpunk-neon-noir',
      targetEpisodes: 12,
      outlineSourceText: '【核心概念】失忆女侦探追查连环失踪案。',
    });
    expect(specs).toMatchObject({
      phase: 'specs',
      label: '规格敲定与建项',
      completedCount: 7,
      totalCount: 7,
    });
    expect(specs.focus.length).toBeGreaterThan(0);
  });

  it('does not advance without a story concept even when title and specs are filled', () => {
    const result = inferBrainstormPhase({
      title: '只有名字',
      genre: '悬疑罪案',
      aspectRatio: '9:16',
      visualStyle: 'cyberpunk-neon-noir',
      targetEpisodes: 12,
    });
    expect(result.phase).toBe('concept');
    expect(result.completedCount).toBe(5);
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
