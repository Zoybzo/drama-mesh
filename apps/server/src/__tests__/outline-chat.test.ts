import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectOutline, ProviderSettings } from '@drama-mesh/shared';
import { migrate } from '../db/schema.js';
import { DEFAULT_PROVIDER_SETTINGS } from '../db/store.js';
import { SqliteDatabase } from '../db/sqlite.js';
import {
  applyOutlinePatch,
  buildOutlineChatSystemPrompt,
  chatEditOutline,
} from '../engines/outline-chat-engine.js';
import { DEFAULT_AGENT_PROMPTS } from '../engines/outline-engine.js';
import { SCRIPT_SKILL_MODULES } from '../engines/script-skill.js';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

function makeOutline(): ProjectOutline {
  return {
    sourceSummary: '被家族抛弃的私生女重回豪门宴会，当众撕开继母伪善面具。',
    adaptationNotes: '强钩子、快节奏，每集结尾留卡点。',
    coreConflict: '林夏要在三集内夺回母亲留下的股权，同时查出当年火灾真相。',
    targetEpisodeCount: 3,
    characters: [
      {
        name: '林夏',
        role: '女主',
        motivation: '夺回股权并查清母亲死因',
        arc: '从隐忍蛰伏到当众反击',
        appearanceHint: '冷白皮，黑色礼服，眼神锋利',
        voiceHint: '语速慢，句子短，带压着的火气',
      },
      {
        name: '顾沉',
        role: '男主 / 表面盟友',
        motivation: '借林夏之手扳倒继母',
        arc: '从旁观试探到暗中递刀',
        appearanceHint: '深灰西装，金丝眼镜',
        voiceHint: '客气、克制，尾音带笑',
      },
      {
        name: '继母',
        role: '反派',
        motivation: '保住吞下的股权与体面',
        arc: '从居高临下到当众破防',
        appearanceHint: '香槟色套裙，翡翠耳坠',
        voiceHint: '柔声细语，句句带刺',
      },
    ],
    hookTable: [
      { episodeNumber: 1, timestampHint: '0-5s', hookType: '身份反差', summary: '私生女被赶出宴会厅' },
      { episodeNumber: 2, timestampHint: '结尾 10s', hookType: '反转', summary: '顾沉递来继母的转账记录' },
      { episodeNumber: 3, timestampHint: '结尾 10s', hookType: '卡点', summary: '林夏当众播放录音' },
    ],
    episodes: [
      {
        episodeNumber: 1,
        title: '被赶出宴会厅',
        summary: '林夏回府参加认亲宴，被继母当众羞辱。',
        cliffhanger: '她转身时摸到母亲留下的旧钥匙。',
        keyLocations: ['酒店宴会厅'],
        keyCharacters: ['林夏', '继母'],
      },
      {
        episodeNumber: 2,
        title: '盟友递刀',
        summary: '顾沉以合作名义接近，递来一份转账记录。',
        cliffhanger: '转账记录上的签名竟是林夏的生父。',
        keyLocations: ['酒店露台'],
        keyCharacters: ['林夏', '顾沉'],
      },
      {
        episodeNumber: 3,
        title: '当众反击',
        summary: '林夏在股东会上播放证据，继母试图抢走录音笔。',
        cliffhanger: '录音里突然传出林夏母亲的声音。',
        keyLocations: ['集团会议室'],
        keyCharacters: ['林夏', '继母', '顾沉'],
      },
    ],
    assetHints: [
      { type: 'character', name: '林夏', note: '黑色礼服为主形象', isNarrativeProp: false },
      { type: 'character', name: '顾沉', note: '金丝眼镜贯穿全剧' },
      { type: 'scene', name: '酒店宴会厅', note: '水晶灯与香槟塔，夜戏' },
      { type: 'prop', name: '旧钥匙', note: '母亲遗物，铜质齿痕' },
      { type: 'prop', name: '录音笔', note: '银灰色，屏幕有裂痕' },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeSettings(
  overrides: {
    mode?: ProviderSettings['mode'];
    llm?: Partial<ProviderSettings['llm']>;
    agentPrompts?: ProviderSettings['agentPrompts'];
  } = {},
): ProviderSettings {
  const base = structuredClone(DEFAULT_PROVIDER_SETTINGS);
  return {
    ...base,
    mode: overrides.mode ?? 'hybrid',
    llm: {
      ...base.llm,
      enabled: true,
      baseUrl: 'http://93.184.216.34/v1',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
      ...overrides.llm,
    },
    ...(overrides.agentPrompts ? { agentPrompts: overrides.agentPrompts } : {}),
  };
}

function llmChatResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const META = {
  id: 'proj-outline-chat',
  title: '宴会反击',
  logline: '私生女回府当众反击继母。',
  genre: '都市复仇',
  visualStyle: '电影质感都市',
  aspectRatio: '9:16',
};

/* -------------------------------------------------------------------------- */
/* Mock LLM HTTP server (route-level tests)                                   */
/* -------------------------------------------------------------------------- */

interface MockLlmServer {
  url: string;
  calls: Array<{ headers: http.IncomingHttpHeaders; body: any }>;
  setContent: (content: string) => void;
  setStatus: (status: number) => void;
  close: () => Promise<void>;
}

async function startMockLlm(initialContent = '{}'): Promise<MockLlmServer> {
  let content = initialContent;
  let status = 200;
  const calls: MockLlmServer['calls'] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
    });
    req.on('end', () => {
      let parsed: any = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = raw;
      }
      calls.push({ headers: req.headers, body: parsed });
      res.writeHead(status, { 'content-type': 'application/json' });
      if (status >= 400) {
        res.end(JSON.stringify({ error: { message: 'mock llm failure' } }));
        return;
      }
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    calls,
    setContent: (next) => {
      content = next;
    },
    setStatus: (next) => {
      status = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function configureHybrid(t: TestApp, mockUrl: string, agentPrompts?: ProviderSettings['agentPrompts']): void {
  const settings = makeSettings({
    llm: { baseUrl: mockUrl, model: 'mock-model', apiKey: 'sk-test' },
    ...(agentPrompts ? { agentPrompts } : {}),
  });
  t.instance.store.saveSettings(settings);
}

async function createProjectWithOutline(
  t: TestApp,
  title: string,
  options: { withOutline?: boolean } = {},
): Promise<{ projectId: string; outline: ProjectOutline | null }> {
  const { project } = t.instance.store.createProject(
    {
      title,
      logline: '私生女回府当众反击继母。',
      genre: '都市复仇',
      visualStyle: '电影质感都市',
      aspectRatio: '9:16',
    },
    '测试导演',
  );
  if (options.withOutline === false) return { projectId: project.id, outline: null };
  const outline = makeOutline();
  const updated = t.instance.store.updateProject(project.id, { outline });
  expect(updated).toBeTruthy();
  return { projectId: project.id, outline };
}

/* -------------------------------------------------------------------------- */
/* Schema / store persistence                                                 */
/* -------------------------------------------------------------------------- */

describe('outline_chat_messages schema & store persistence', () => {
  it('auto-creates table and index when migrating an old database lacking them', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dramamesh-outline-chat-schema-'));
    const db = new SqliteDatabase(path.join(dir, 'legacy.sqlite'));
    try {
      // Simulate a legacy DB created before outline_chat_messages existed.
      db.exec(`
        CREATE TABLE projects (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      migrate(db);
      const table = db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'outline_chat_messages'`,
      );
      const index = db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_outline_chat_project'`,
      );
      expect(table?.name).toBe('outline_chat_messages');
      expect(index?.name).toBe('idx_outline_chat_project');
    } finally {
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps seed idempotent, preserves insertion order, and cascades on project delete', async () => {
    const t = await makeTestApp();
    try {
      const { projectId } = await createProjectWithOutline(t, '种子与级联');
      const seeded = t.instance.store.seedOutlineChat(projectId, [
        { role: 'user', content: '我想做豪门复仇短剧' },
        { role: 'assistant', content: '女主最想夺回什么？' },
        { role: 'user', content: '股权，还有母亲的死因' },
      ]);
      expect(seeded).toEqual({ seeded: true, count: 3 });

      const again = t.instance.store.seedOutlineChat(projectId, [
        { role: 'user', content: '这条不应该被写入' },
      ]);
      expect(again).toEqual({ seeded: false, count: 3 });

      const messages = t.instance.store.listOutlineChat(projectId);
      expect(messages.map((message) => message.content)).toEqual([
        '我想做豪门复仇短剧',
        '女主最想夺回什么？',
        '股权，还有母亲的死因',
      ]);
      expect(messages.every((message) => message.phase === 'brainstorm')).toBe(true);

      t.instance.store.appendOutlineChat({
        projectId,
        role: 'assistant',
        content: '已把第3集卡点改狠。',
        engine: 'llm',
        phase: 'outline',
        changesSummary: '把第3集卡点改为假盟友背刺',
        previousOutline: makeOutline(),
        suggestedQuestions: ['再加强第2集钩子', '给顾沉加一个秘密身份'],
      });
      expect(t.instance.store.getLastUndoableOutlineChat(projectId)).toBeDefined();

      expect(t.instance.store.deleteProject(projectId)).toBe(true);
      const remaining = t.instance.db.get<{ count: number }>(
        'SELECT COUNT(*) AS count FROM outline_chat_messages WHERE project_id = ?',
        projectId,
      );
      expect(Number(remaining?.count ?? -1)).toBe(0);
    } finally {
      await t.cleanup();
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Incremental patch engine                                                   */
/* -------------------------------------------------------------------------- */

describe('applyOutlinePatch', () => {
  it('merges only mentioned episode / character / hook / asset entries and preserves everything else', () => {
    const current = makeOutline();
    const next = applyOutlinePatch(current, {
      episodes: [{ episodeNumber: 3, cliffhanger: '假盟友顾沉当众背刺，林夏被保安请出会场' }],
      characters: [{ name: '顾沉', arc: '从递刀盟友到当众背刺' }],
      hookTable: [{ episodeNumber: 2, summary: '顾沉递来的转账记录来自林夏生父' }],
      assetHints: [{ type: 'prop', name: '录音笔', note: '银灰色，裂痕屏幕里有母亲遗言' }],
    });
    expect(next).not.toBeNull();
    const merged = next!;

    // Mentioned entries changed.
    expect(merged.episodes[2]?.cliffhanger).toBe('假盟友顾沉当众背刺，林夏被保安请出会场');
    expect(merged.episodes[2]?.title).toBe('当众反击');
    expect(merged.episodes[2]?.summary).toBe('林夏在股东会上播放证据，继母试图抢走录音笔。');
    expect(merged.episodes[2]?.keyLocations).toEqual(['集团会议室']);
    expect(merged.characters.find((item) => item.name === '顾沉')?.arc).toBe(
      '从递刀盟友到当众背刺',
    );
    expect(merged.hookTable.find((item) => item.episodeNumber === 2)?.summary).toBe(
      '顾沉递来的转账记录来自林夏生父',
    );
    expect(
      merged.assetHints.find((item) => item.type === 'prop' && item.name === '录音笔')?.note,
    ).toBe('银灰色，裂痕屏幕里有母亲遗言');

    // Unmentioned entries untouched.
    expect(merged.episodes[0]).toEqual(current.episodes[0]);
    expect(merged.episodes[1]).toEqual(current.episodes[1]);
    expect(merged.characters.find((item) => item.name === '林夏')).toEqual(
      current.characters.find((item) => item.name === '林夏'),
    );
    expect(merged.characters.find((item) => item.name === '继母')).toEqual(
      current.characters.find((item) => item.name === '继母'),
    );
    expect(merged.hookTable.find((item) => item.episodeNumber === 1)).toEqual(
      current.hookTable.find((item) => item.episodeNumber === 1),
    );
    expect(merged.hookTable.find((item) => item.episodeNumber === 3)).toEqual(
      current.hookTable.find((item) => item.episodeNumber === 3),
    );
    expect(
      merged.assetHints.filter((item) => !(item.type === 'prop' && item.name === '录音笔')),
    ).toEqual(
      current.assetHints.filter((item) => !(item.type === 'prop' && item.name === '录音笔')),
    );
    expect(merged.coreConflict).toBe(current.coreConflict);
    expect(merged.sourceSummary).toBe(current.sourceSummary);
    expect(merged.targetEpisodeCount).toBe(current.targetEpisodeCount);
    expect(merged.characters).toHaveLength(current.characters.length);
    expect(merged.episodes).toHaveLength(current.episodes.length);
    expect(merged.assetHints).toHaveLength(current.assetHints.length);
    expect(merged.updatedAt).not.toBe(current.updatedAt);
  });

  it('supports explicit removals without deleting unmentioned items and can add new entries', () => {
    const current = makeOutline();
    const next = applyOutlinePatch(current, {
      removeEpisodeNumbers: [2],
      removeCharacterNames: ['继母'],
      removeHookEpisodeNumbers: [3],
      removeAssetHints: [{ type: 'prop', name: '旧钥匙' }],
      episodes: [
        {
          episodeNumber: 4,
          title: '母亲的声音',
          summary: '录音里母亲留下最后一句提醒。',
          cliffhanger: '真凶就在股东会现场。',
          keyLocations: ['集团会议室'],
          keyCharacters: ['林夏', '顾沉'],
        },
      ],
      characters: [{ name: '继母的律师', role: '新反派', motivation: '替继母销毁证据' }],
      hookTable: [{ episodeNumber: 4, hookType: '卡点', summary: '真凶浮出水面' }],
    });
    expect(next).not.toBeNull();
    const merged = next!;

    expect(merged.episodes.map((item) => item.episodeNumber)).toEqual([1, 3, 4]);
    expect(merged.episodes.find((item) => item.episodeNumber === 4)?.title).toBe('母亲的声音');
    expect(merged.episodes.find((item) => item.episodeNumber === 1)).toEqual(current.episodes[0]);
    expect(merged.episodes.find((item) => item.episodeNumber === 3)).toEqual(current.episodes[2]);

    expect(merged.characters.map((item) => item.name)).toEqual(['林夏', '顾沉', '继母的律师']);
    expect(merged.characters[0]).toEqual(current.characters[0]);
    expect(merged.characters[1]).toEqual(current.characters[1]);

    expect(merged.hookTable.map((item) => item.episodeNumber)).toEqual([1, 2, 4]);

    expect(merged.assetHints.map((item) => `${item.type}:${item.name}`)).toEqual([
      'character:林夏',
      'character:顾沉',
      'scene:酒店宴会厅',
      'prop:录音笔',
    ]);
  });

  it('returns null when patch is a no-op or final outline fails validation', () => {
    const current = makeOutline();
    expect(applyOutlinePatch(current, {})).toBeNull();
    expect(
      applyOutlinePatch(current, { episodes: [{ episodeNumber: 1, title: '被赶出宴会厅' }] }),
    ).toBeNull();
    expect(
      applyOutlinePatch(current, { episodes: [{ episodeNumber: 0, title: '非法集数' }] }),
    ).toBeNull();
    expect(applyOutlinePatch(current, { targetEpisodeCount: 999 })).toBeNull();
    expect(applyOutlinePatch(current, { targetEpisodeCount: 999, episodes: [] })).toBeNull();
  });

  it('creates a first outline from null only when complete episodes + characters are provided', () => {
    expect(applyOutlinePatch(null, { coreConflict: '只有冲突' })).toBeNull();
    const created = applyOutlinePatch(null, {
      coreConflict: '林夏当众反击继母',
      episodes: [
        {
          episodeNumber: 1,
          title: '宴会反击',
          summary: '林夏播放录音，继母破防。',
          cliffhanger: '顾沉在门外鼓掌。',
        },
      ],
      characters: [{ name: '林夏', role: '女主', motivation: '夺回股权' }],
    });
    expect(created).not.toBeNull();
    expect(created!.episodes).toHaveLength(1);
    expect(created!.characters).toHaveLength(1);
    expect(created!.sourceSummary).toBe('');
    expect(created!.targetEpisodeCount).toBe(10);
    expect(created!.updatedAt).not.toBe('');
  });
});

/* -------------------------------------------------------------------------- */
/* System prompt layering                                                     */
/* -------------------------------------------------------------------------- */

describe('buildOutlineChatSystemPrompt', () => {
  it('layers soul → craft → custom architect → project meta/outline → locked protocol last', () => {
    const outline = makeOutline();
    const custom = 'CUSTOM-ARCHITECT-RULE-XYZ：改大纲时优先保住女主高光。';
    const prompt = buildOutlineChatSystemPrompt(
      META,
      outline,
      makeSettings({ agentPrompts: { outline_architect: custom } }),
    );

    const soulIndex = prompt.indexOf('DramaMesh 的短剧策划助手');
    const craftIndex = prompt.indexOf('内部参考（只在对当前讨论真有帮助时自然用到');
    const customIndex = prompt.indexOf(custom);
    const metaIndex = prompt.indexOf('【当前项目元信息】');
    const outlineIndex = prompt.indexOf(JSON.stringify(outline));
    const rulesIndex = prompt.indexOf('【增量修改保护规则');
    const protocolIndex = prompt.indexOf('【锁定输出协议');

    expect(customIndex).toBeGreaterThan(-1);
    expect(soulIndex).toBeGreaterThanOrEqual(0);
    expect(craftIndex).toBeGreaterThan(-1);
    expect(metaIndex).toBeGreaterThan(-1);
    expect(outlineIndex).toBeGreaterThan(-1);
    expect(rulesIndex).toBeGreaterThan(-1);
    expect(protocolIndex).toBeGreaterThan(-1);
    expect(soulIndex).toBeLessThan(craftIndex);
    expect(craftIndex).toBeLessThan(customIndex);
    expect(customIndex).toBeLessThan(metaIndex);
    expect(metaIndex).toBeLessThan(outlineIndex);
    expect(outlineIndex).toBeLessThan(protocolIndex);
    // Protocol is the LAST section — nothing appended after it.
    expect(prompt.slice(prompt.indexOf('【锁定输出协议')).trimEnd().endsWith('。')).toBe(true);
    expect(prompt).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);
  });

  it('never leaks the default outline_architect prompt and ignores unrelated custom roles', () => {
    const outline = makeOutline();
    const plain = buildOutlineChatSystemPrompt(META, outline, makeSettings());
    expect(plain).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);
    expect(plain).toContain(JSON.stringify(outline));

    const otherRole = buildOutlineChatSystemPrompt(
      META,
      outline,
      makeSettings({ agentPrompts: { script_writer: 'ONLY-SCRIPT-WRITER-CUSTOM' } }),
    );
    expect(otherRole).not.toContain('ONLY-SCRIPT-WRITER-CUSTOM');
    expect(otherRole).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);

    const blankCustom = buildOutlineChatSystemPrompt(
      META,
      outline,
      makeSettings({ agentPrompts: { outline_architect: '   ' } }),
    );
    expect(blankCustom).not.toContain('【用户自定义大纲架构师偏好');
    expect(blankCustom).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);
  });

  it('tells the model to point to 生成初版 when there is no outline yet', () => {
    const prompt = buildOutlineChatSystemPrompt(META, null, makeSettings());
    expect(prompt).toContain('null');
    expect(prompt).toContain('生成初版');
    expect(prompt).toContain('【锁定输出协议');
  });

  it('injects only the active script skill module as the conversation progresses', () => {
    const intake = buildOutlineChatSystemPrompt(
      { ...META, logline: '' },
      null,
      makeSettings(),
      0,
    );
    const outline = buildOutlineChatSystemPrompt(
      { ...META, logline: '' },
      null,
      makeSettings(),
      2,
    );
    const refine = buildOutlineChatSystemPrompt(META, makeOutline(), makeSettings(), 0);
    const handoff = buildOutlineChatSystemPrompt(META, makeOutline(), makeSettings(), 1);

    expect(intake).toContain(SCRIPT_SKILL_MODULES.intake);
    expect(intake).not.toContain(SCRIPT_SKILL_MODULES.outline);
    expect(outline).toContain(SCRIPT_SKILL_MODULES.outline);
    expect(outline).not.toContain(SCRIPT_SKILL_MODULES.intake);
    expect(refine).toContain(SCRIPT_SKILL_MODULES.refine);
    expect(refine).not.toContain(SCRIPT_SKILL_MODULES.handoff);
    expect(handoff).toContain(SCRIPT_SKILL_MODULES.handoff);
    expect(handoff).not.toContain(SCRIPT_SKILL_MODULES.refine);

    for (const prompt of [intake, outline, refine, handoff]) {
      expect(prompt).toContain('"actionCard":null');
      expect(prompt).toContain('【锁定输出协议');
      expect(prompt.slice(prompt.indexOf('【锁定输出协议')).trimEnd().endsWith('。')).toBe(true);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* chatEditOutline engine                                                     */
/* -------------------------------------------------------------------------- */

describe('chatEditOutline', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('falls back to local guidance offline without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatEditOutline(
      {
        project: META,
        outline: null,
        history: [],
        message: '我想做豪门复仇短剧',
      },
      makeSettings({ mode: 'local_studio' }),
    );
    expect(result.engine).toBe('local');
    expect(result.outlineUpdated).toBe(false);
    expect(result.outline).toBeNull();
    expect(result.reply).toContain('生成初版');
    expect(result.suggestedQuestions.length).toBeGreaterThan(0);
    expect(result.actionCard?.questions[0]?.id).toBe('outline-next');
    expect(result.actionCard?.questions[0]?.options.map((option) => option.label)).toEqual([
      '生成初版大纲',
      '先聊故事方向',
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns a next-step actionCard offline when the outline is already complete', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const current = makeOutline();

    const result = await chatEditOutline(
      { project: META, outline: current, history: [], message: '接下来做什么？' },
      makeSettings({ mode: 'local_studio' }),
    );

    expect(result.engine).toBe('local');
    expect(result.outline).toEqual(current);
    expect(result.actionCard?.questions[0]?.id).toBe('next-step');
    expect(result.actionCard?.questions[0]?.options.map((option) => option.label)).toEqual([
      '去资产定妆',
      '生成第 1 集剧本',
      '继续调整大纲',
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls LLM with stable OpenCode session, history, custom prompt, and merges incremental patch', async () => {
    const current = makeOutline();
    const bodies: any[] = [];
    const headers: Array<Record<string, string>> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      headers.push((init?.headers ?? {}) as Record<string, string>);
      return llmChatResponse(
        [
          '```json',
          JSON.stringify({
            reply: '已把第3集结尾改成假盟友背刺，其他集和人物都没动。',
            outlineUpdated: true,
            changesSummary: '把第3集卡点改为假盟友背刺',
            outlinePatch: {
              episodes: [{ episodeNumber: 3, cliffhanger: '顾沉当众背刺，林夏被请出会场' }],
            },
            suggestedQuestions: ['让顾沉在第2集就露出破绽', '把继母的结局提前到第3集'],
          }),
          '```',
        ].join('\n'),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await chatEditOutline(
      {
        project: { ...META, id: 'proj-session-1' },
        outline: current,
        history: [
          { role: 'user', content: '我想做豪门复仇短剧' },
          { role: 'assistant', content: '女主最想夺回什么？' },
        ],
        message: '把第3集结尾改狠一点，让假盟友背刺',
      },
      makeSettings({
        llm: { baseUrl: 'https://opencode.ai/inference/go/openai/v1' },
        agentPrompts: { outline_architect: 'CUSTOM-ARCHITECT-RULE-XYZ' },
      }),
    );

    expect(result.engine).toBe('llm');
    expect(result.outlineUpdated).toBe(true);
    expect(result.changesSummary).toBe('把第3集卡点改为假盟友背刺');
    expect(result.reply).toContain('假盟友背刺');
    expect(result.suggestedQuestions).toEqual([
      '让顾沉在第2集就露出破绽',
      '把继母的结局提前到第3集',
    ]);
    expect(result.outline?.episodes[2]?.cliffhanger).toBe('顾沉当众背刺，林夏被请出会场');
    expect(result.outline?.episodes[0]).toEqual(current.episodes[0]);
    expect(result.outline?.episodes[1]).toEqual(current.episodes[1]);
    expect(result.outline?.characters).toEqual(current.characters);
    expect(result.outline?.hookTable).toEqual(current.hookTable);
    expect(result.outline?.assetHints).toEqual(current.assetHints);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(headers[0]?.['x-opencode-session']).toBe('dramamesh-outline-chat-proj-session-1');
    const sentMessages = bodies[0]?.messages as Array<{ role: string; content: string }>;
    expect(sentMessages[0]?.role).toBe('system');
    expect(sentMessages[0]?.content).toContain('CUSTOM-ARCHITECT-RULE-XYZ');
    expect(sentMessages[0]?.content).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);
    expect(sentMessages[0]?.content).toContain('【锁定输出协议');
    expect(sentMessages.slice(1)).toEqual([
      { role: 'user', content: '我想做豪门复仇短剧' },
      { role: 'assistant', content: '女主最想夺回什么？' },
      { role: 'user', content: '把第3集结尾改狠一点，让假盟友背刺' },
    ]);
  });

  it('passes through a valid actionCard without disturbing incremental outlinePatch merge', async () => {
    const current = makeOutline();
    const actionCard = {
      title: '大纲改好了，下一步？',
      questions: [
        {
          id: 'next-step',
          label: '接下来先做什么？',
          options: [
            { value: 'assets', label: '去资产定妆', description: '先锁定角色与场景形象' },
            { value: 'episode-1', label: '生成第 1 集剧本', description: '从第一集开始写' },
          ],
        },
      ],
      allowNote: true,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        llmChatResponse(
          JSON.stringify({
            reply: '已把第 3 集结尾改狠，其他集和人物都没动。',
            outlineUpdated: true,
            changesSummary: '把第3集卡点改狠',
            outlinePatch: {
              episodes: [{ episodeNumber: 3, cliffhanger: '顾沉在股东会上反手递出录音' }],
            },
            suggestedQuestions: ['继续改第 2 集', '先看人物'],
            actionCard,
          }),
        ),
      ),
    );

    const result = await chatEditOutline(
      {
        project: META,
        outline: current,
        history: [],
        message: '把第 3 集结尾改狠一点',
      },
      makeSettings(),
    );

    expect(result.engine).toBe('llm');
    expect(result.fallbackReason).toBeUndefined();
    expect(result.actionCard).toEqual(actionCard);
    expect(result.outlineUpdated).toBe(true);
    expect(result.outline?.episodes[2]?.cliffhanger).toBe('顾沉在股东会上反手递出录音');
    expect(result.outline?.episodes[0]).toEqual(current.episodes[0]);
    expect(result.outline?.episodes[1]).toEqual(current.episodes[1]);
    expect(result.outline?.characters).toEqual(current.characters);
    expect(result.outline?.hookTable).toEqual(current.hookTable);
    expect(result.outline?.assetHints).toEqual(current.assetHints);
  });

  it('ignores a malformed actionCard while still merging the outline patch', async () => {
    const current = makeOutline();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        llmChatResponse(
          JSON.stringify({
            reply: '已把第 3 集结尾改严，其他没动。',
            outlineUpdated: true,
            changesSummary: '把第3集卡点改严',
            outlinePatch: {
              episodes: [{ episodeNumber: 3, cliffhanger: '林夏在股东会现场放出母亲录音' }],
            },
            suggestedQuestions: ['继续改第 2 集', '先看人物'],
            actionCard: {
              title: '坏卡片',
              questions: [{ id: 'q', label: 'Q', options: [{ value: '', label: '' }] }],
            },
          }),
        ),
      ),
    );

    const result = await chatEditOutline(
      {
        project: META,
        outline: current,
        history: [],
        message: '第 3 集结尾再严一点',
      },
      makeSettings(),
    );

    expect(result.engine).toBe('llm');
    expect(result.fallbackReason).toBeUndefined();
    expect(result.actionCard ?? null).toBeNull();
    expect(result.outlineUpdated).toBe(true);
    expect(result.outline?.episodes[2]?.cliffhanger).toBe('林夏在股东会现场放出母亲录音');
    expect(result.outline?.episodes[0]).toEqual(current.episodes[0]);
    expect(result.outline?.episodes[1]).toEqual(current.episodes[1]);
    expect(result.outline?.characters).toEqual(current.characters);
    expect(result.outline?.hookTable).toEqual(current.hookTable);
    expect(result.outline?.assetHints).toEqual(current.assetHints);
  });

  it('does not report an update when outlineUpdated is false or the patch changes nothing', async () => {
    const current = makeOutline();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        llmChatResponse(
          JSON.stringify({
            reply: '只是讨论方向，没有改大纲。',
            outlineUpdated: false,
            changesSummary: '不该出现',
            outlinePatch: { episodes: [{ episodeNumber: 3, cliffhanger: '偷改的卡点' }] },
            suggestedQuestions: ['那第3集应该怎么改？', '要不要先加一个人物？'],
          }),
        ),
      ),
    );
    const noUpdate = await chatEditOutline(
      { project: META, outline: current, history: [], message: '我们聊聊方向' },
      makeSettings(),
    );
    expect(noUpdate.engine).toBe('llm');
    expect(noUpdate.outlineUpdated).toBe(false);
    expect(noUpdate.outline).toEqual(current);
    expect(noUpdate.changesSummary).toBe('');
    expect(noUpdate.suggestedQuestions.length).toBeGreaterThan(0);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        llmChatResponse(
          JSON.stringify({
            reply: '好的。',
            outlineUpdated: true,
            changesSummary: '假装改了',
            outlinePatch: { episodes: [{ episodeNumber: 3, title: '当众反击' }] },
            suggestedQuestions: [],
          }),
        ),
      ),
    );
    const noOp = await chatEditOutline(
      { project: META, outline: current, history: [], message: '再确认一下' },
      makeSettings(),
    );
    expect(noOp.engine).toBe('llm');
    expect(noOp.outlineUpdated).toBe(false);
    expect(noOp.outline).toEqual(current);
    expect(noOp.changesSummary).toBe('');
  });

  it('degrades gracefully to local guidance on HTTP failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
      }),
    );
    const current = makeOutline();
    const result = await chatEditOutline(
      { project: META, outline: current, history: [], message: '把第3集改狠一点' },
      makeSettings(),
    );
    expect(result.engine).toBe('local');
    expect(result.outlineUpdated).toBe(false);
    expect(result.outline).toEqual(current);
    expect(result.fallbackReason).toBeTruthy();
    expect(result.reply.length).toBeGreaterThan(0);
    expect(result.suggestedQuestions.length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalled();
  });

  it('degrades gracefully to local guidance on unparseable LLM output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => llmChatResponse('完全不是 JSON 的回答')),
    );
    const current = makeOutline();
    const result = await chatEditOutline(
      { project: META, outline: current, history: [], message: '把第3集改狠一点' },
      makeSettings(),
    );
    expect(result.engine).toBe('local');
    expect(result.outlineUpdated).toBe(false);
    expect(result.outline).toEqual(current);
    expect(result.fallbackReason).toBe('unparseable-llm-response');
  });
});

/* -------------------------------------------------------------------------- */
/* HTTP routes end-to-end                                                     */
/* -------------------------------------------------------------------------- */

describe('outline chat HTTP routes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('seeds idempotently, applies incremental edits, persists snapshots, and undoes multiple steps', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const customPrompt = 'CUSTOM-ROUTE-ARCHITECT：对白要更狠。';
      configureHybrid(t, mock.url, { outline_architect: customPrompt });
      const { projectId, outline: original } = await createProjectWithOutline(t, '端到端大纲对话');
      const headers = actorHeaders('编剧');

      // Seed twice: second call must be a no-op.
      const seed1 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat/seed`,
        {
          headers,
          body: {
            messages: [
              { role: 'user', content: '我想做豪门复仇短剧' },
              { role: 'assistant', content: '女主最想夺回什么？' },
            ],
          },
        },
      );
      expect(seed1.status).toBe(200);
      expect(seed1.body).toEqual({ seeded: true, count: 2 });

      const seed2 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat/seed`,
        {
          headers,
          body: { messages: [{ role: 'user', content: '重复种子不应写入' }] },
        },
      );
      expect(seed2.status).toBe(200);
      expect(seed2.body).toEqual({ seeded: false, count: 2 });

      const history0 = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${projectId}/ai/outline-chat`,
      );
      expect(history0.status).toBe(200);
      expect(history0.body.messages).toHaveLength(2);
      expect(history0.body.messages.map((message: any) => message.content)).toEqual([
        '我想做豪门复仇短剧',
        '女主最想夺回什么？',
      ]);
      expect(history0.body.messages.every((message: any) => message.phase === 'brainstorm')).toBe(
        true,
      );
      expect(history0.body.canUndo).toBe(false);
      expect(history0.body.latestUndoMessageId).toBeNull();

      const rev0 = t.instance.store.getProject(projectId)!.revision;

      // First real edit: episode 3 cliffhanger only.
      mock.setContent(
        JSON.stringify({
          reply: '已把第3集卡点改成假盟友背刺，其余剧集与人物未动。',
          outlineUpdated: true,
          changesSummary: '把第3集卡点改为假盟友背刺',
          outlinePatch: {
            episodes: [{ episodeNumber: 3, cliffhanger: '顾沉当众背刺，林夏被请出会场' }],
          },
          suggestedQuestions: ['让顾沉在第2集就露出破绽', '把继母的结局提前'],
        }),
      );
      const edit1 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat`,
        { headers, body: { message: '把第3集结尾改狠一点，让假盟友背刺' } },
      );
      expect(edit1.status).toBe(200);
      expect(edit1.body.outlineUpdated).toBe(true);
      expect(edit1.body.engine).toBe('llm');
      expect(edit1.body.revision).toBe(rev0 + 1);
      expect(edit1.body.canUndo).toBe(true);
      expect(edit1.body.latestUndoMessageId).toBe(edit1.body.assistantMessage.id);
      expect(edit1.body.userMessage.phase).toBe('outline');
      expect(edit1.body.assistantMessage.phase).toBe('outline');
      expect(edit1.body.assistantMessage.engine).toBe('llm');
      expect(edit1.body.assistantMessage.changesSummary).toBe('把第3集卡点改为假盟友背刺');
      expect(edit1.body.assistantMessage.suggestedQuestions).toEqual([
        '让顾沉在第2集就露出破绽',
        '把继母的结局提前',
      ]);
      expect(edit1.body.outline.episodes[2].cliffhanger).toBe('顾沉当众背刺，林夏被请出会场');
      expect(edit1.body.outline.episodes[0]).toEqual(original.episodes[0]);
      expect(edit1.body.outline.episodes[1]).toEqual(original.episodes[1]);
      expect(edit1.body.outline.characters).toEqual(original.characters);
      expect(edit1.body.outline.hookTable).toEqual(original.hookTable);
      expect(edit1.body.outline.assetHints).toEqual(original.assetHints);

      // Prompt + history + session passed through to the LLM.
      expect(mock.calls).toHaveLength(1);
      const sent = mock.calls[0]!.body.messages as Array<{ role: string; content: string }>;
      expect(sent[0]?.role).toBe('system');
      expect(sent[0]?.content).toContain(customPrompt);
      expect(sent[0]?.content).not.toContain(DEFAULT_AGENT_PROMPTS.outline_architect);
      expect(sent[0]?.content).toContain(JSON.stringify(original));
      expect(sent.slice(1)).toEqual([
        { role: 'user', content: '我想做豪门复仇短剧' },
        { role: 'assistant', content: '女主最想夺回什么？' },
        { role: 'user', content: '把第3集结尾改狠一点，让假盟友背刺' },
      ]);

      const firstAssistantRow = t.instance.db.get<{ previous_outline: string | null }>(
        'SELECT previous_outline FROM outline_chat_messages WHERE id = ?',
        edit1.body.assistantMessage.id,
      );
      expect(JSON.parse(firstAssistantRow?.previous_outline ?? 'null')).toEqual(original);

      // Second real edit: character motivation only; episode 3 edit stays.
      mock.setContent(
        JSON.stringify({
          reply: '顾沉动机更具体了：他要查清灭门真相。',
          outlineUpdated: true,
          changesSummary: '补充顾沉动机',
          outlinePatch: {
            characters: [{ name: '顾沉', motivation: '查清灭门真相并保护林夏' }],
          },
          suggestedQuestions: ['给顾沉加隐藏身份', '让继母怀疑顾沉'],
        }),
      );
      const edit2 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat`,
        { headers, body: { message: '把顾沉的动机改得更具体一点' } },
      );
      expect(edit2.status).toBe(200);
      expect(edit2.body.outlineUpdated).toBe(true);
      expect(edit2.body.revision).toBe(rev0 + 2);
      expect(edit2.body.canUndo).toBe(true);
      expect(edit2.body.latestUndoMessageId).toBe(edit2.body.assistantMessage.id);
      expect(edit2.body.outline.episodes[2].cliffhanger).toBe('顾沉当众背刺，林夏被请出会场');
      expect(
        edit2.body.outline.characters.find((item: any) => item.name === '顾沉').motivation,
      ).toBe('查清灭门真相并保护林夏');
      expect(
        edit2.body.outline.characters.find((item: any) => item.name === '顾沉').arc,
      ).toBe('从旁观试探到暗中递刀');
      expect(
        edit2.body.outline.characters.find((item: any) => item.name === '林夏'),
      ).toEqual(original.characters[0]);

      // Non-mutating chat: revision and undo pointer must not move.
      mock.setContent(
        JSON.stringify({
          reply: '先想清楚最终反派再动手。',
          outlineUpdated: true,
          changesSummary: '假装改了',
          outlinePatch: { episodes: [{ episodeNumber: 3, title: '当众反击' }] },
          suggestedQuestions: ['结局要不要再加一层反转？', '要不要加一个帮凶？'],
        }),
      );
      const edit3 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat`,
        { headers, body: { message: '结局还能怎么改？' } },
      );
      expect(edit3.status).toBe(200);
      expect(edit3.body.outlineUpdated).toBe(false);
      expect(edit3.body.revision).toBe(rev0 + 2);
      expect(edit3.body.canUndo).toBe(true);
      expect(edit3.body.latestUndoMessageId).toBe(edit2.body.assistantMessage.id);
      expect(edit3.body.assistantMessage.changesSummary).toBeNull();
      const noopRow = t.instance.db.get<{ previous_outline: string | null }>(
        'SELECT previous_outline FROM outline_chat_messages WHERE id = ?',
        edit3.body.assistantMessage.id,
      );
      expect(noopRow?.previous_outline).toBeNull();

      const historyBeforeUndo = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${projectId}/ai/outline-chat`,
      );
      expect(historyBeforeUndo.body.messages).toHaveLength(8);
      expect(
        historyBeforeUndo.body.messages.filter((m: any) => m.phase === 'brainstorm'),
      ).toHaveLength(2);
      expect(
        historyBeforeUndo.body.messages.filter((m: any) => m.phase === 'outline'),
      ).toHaveLength(6);

      // Undo #1: restore to state after edit1 (顾沉 back to original, ep3 edit kept).
      const undo1 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat/undo`,
        { headers },
      );
      expect(undo1.status).toBe(200);
      expect(undo1.body.undoneMessageId).toBe(edit2.body.assistantMessage.id);
      expect(undo1.body.revision).toBe(rev0 + 3);
      expect(undo1.body.outline.episodes[2].cliffhanger).toBe(
        '顾沉当众背刺，林夏被请出会场',
      );
      expect(
        undo1.body.outline.characters.find((item: any) => item.name === '顾沉'),
      ).toEqual(original.characters[1]);
      expect(undo1.body.canUndo).toBe(true);
      expect(undo1.body.latestUndoMessageId).toBe(edit1.body.assistantMessage.id);

      const clearedRow = t.instance.db.get<{ previous_outline: string | null }>(
        'SELECT previous_outline FROM outline_chat_messages WHERE id = ?',
        edit2.body.assistantMessage.id,
      );
      expect(clearedRow?.previous_outline).toBeNull();

      // Undo survives a fresh read (SQLite truth, not memory).
      const bundleAfterUndo1 = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${projectId}`,
      );
      expect(bundleAfterUndo1.status).toBe(200);
      const bundleOutline = bundleAfterUndo1.body.project?.outline ?? bundleAfterUndo1.body.outline;
      expect(
        bundleOutline.characters.find((item: any) => item.name === '顾沉').motivation,
      ).toBe(original.characters[1]?.motivation);

      // Undo #2: back to the original outline.
      const undo2 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat/undo`,
        { headers },
      );
      expect(undo2.status).toBe(200);
      expect(undo2.body.undoneMessageId).toBe(edit1.body.assistantMessage.id);
      expect(undo2.body.revision).toBe(rev0 + 4);
      expect(undo2.body.outline).toEqual(original);
      expect(undo2.body.canUndo).toBe(false);
      expect(undo2.body.latestUndoMessageId).toBeNull();

      // Undo #3: nothing left to undo.
      const undo3 = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat/undo`,
        { headers },
      );
      expect(undo3.status).toBe(409);
      expect(undo3.body.error?.code ?? undo3.body.code).toBe('OUTLINE_CHAT_NOTHING_TO_UNDO');

      // History still persisted after undo (no messages deleted).
      const historyAfterUndo = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${projectId}/ai/outline-chat`,
      );
      expect(historyAfterUndo.body.messages).toHaveLength(8);
      expect(historyAfterUndo.body.canUndo).toBe(false);
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });

  it('degrades to local guidance over HTTP when LLM fails and stores the assistant reply', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      configureHybrid(t, mock.url);
      mock.setStatus(500);
      const { projectId, outline } = await createProjectWithOutline(t, '降级回归');
      const rev0 = t.instance.store.getProject(projectId)!.revision;

      const res = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat`,
        { headers: actorHeaders('编剧'), body: { message: '把第3集改狠一点' } },
      );
      expect(res.status).toBe(200);
      expect(res.body.engine).toBe('local');
      expect(res.body.outlineUpdated).toBe(false);
      expect(res.body.revision).toBe(rev0);
      expect(res.body.canUndo).toBe(false);
      expect(res.body.latestUndoMessageId).toBeNull();
      expect(res.body.fallbackReason).toBe('llm-error');
      expect(res.body.assistantMessage.engine).toBe('local');
      expect(res.body.assistantMessage.changesSummary).toBeNull();
      expect(res.body.outline).toEqual(outline);

      const history = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${projectId}/ai/outline-chat`,
      );
      expect(history.body.messages.map((message: any) => message.role)).toEqual([
        'user',
        'assistant',
      ]);
      expect(history.body.messages[1].engine).toBe('local');
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      await mock.close();
      await t.cleanup();
    }
  });

  it('returns 404 for unknown project on all outline-chat routes', async () => {
    const t = await makeTestApp();
    try {
      const missing = 'proj-does-not-exist';
      const get = await api<any>(t.baseUrl, 'GET', `/api/projects/${missing}/ai/outline-chat`);
      expect(get.status).toBe(404);
      const seed = await api<any>(t.baseUrl, 'POST', `/api/projects/${missing}/ai/outline-chat/seed`, {
        headers: actorHeaders('编剧'),
        body: { messages: [{ role: 'user', content: 'hi' }] },
      });
      expect(seed.status).toBe(404);
      const send = await api<any>(t.baseUrl, 'POST', `/api/projects/${missing}/ai/outline-chat`, {
        headers: actorHeaders('编剧'),
        body: { message: 'hi' },
      });
      expect(send.status).toBe(404);
      const undo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${missing}/ai/outline-chat/undo`,
        { headers: actorHeaders('编剧') },
      );
      expect(undo.status).toBe(404);
    } finally {
      await t.cleanup();
    }
  });

  it('persists undo snapshots in SQLite so a new store instance can still undo after reload', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      configureHybrid(t, mock.url);
      const { projectId, outline: original } = await createProjectWithOutline(t, '跨刷新撤销');
      const headers = actorHeaders('编剧');
      mock.setContent(
        JSON.stringify({
          reply: '已改第3集卡点。',
          outlineUpdated: true,
          changesSummary: '改第3集卡点',
          outlinePatch: {
            episodes: [{ episodeNumber: 3, cliffhanger: '录音笔里传出陌生男声' }],
          },
          suggestedQuestions: ['接下来怎么写？', '要不要改第2集？'],
        }),
      );
      const edit = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/outline-chat`,
        { headers, body: { message: '第3集卡点改成陌生男声' } },
      );
      expect(edit.status).toBe(200);
      expect(edit.body.outlineUpdated).toBe(true);

      // A brand-new database handle opening the same file sees the undo marker.
      const handle = new SqliteDatabase(path.join(t.dataDir, 'dramamesh.sqlite'));
      try {
        const row = handle.get<{ previous_outline: string | null; project_id: string }>(
          'SELECT project_id, previous_outline FROM outline_chat_messages WHERE id = ?',
          edit.body.assistantMessage.id,
        );
        expect(row?.project_id).toBe(projectId);
        expect(JSON.parse(row?.previous_outline ?? 'null')).toEqual(original);
      } finally {
        handle.close();
      }
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });
});
