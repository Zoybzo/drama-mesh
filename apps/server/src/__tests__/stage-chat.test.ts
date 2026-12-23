import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Asset, ProviderSettings, ProjectOutline } from '@drama-mesh/shared';
import { migrate } from '../db/schema.js';
import { DEFAULT_PROVIDER_SETTINGS } from '../db/store.js';
import { SqliteDatabase } from '../db/sqlite.js';
import {
  buildStageChatSystemPrompt,
  chatEditStage,
  type ChatEditStageInput,
} from '../engines/stage-chat-engine.js';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

/* -------------------------------------------------------------------------- */
/* Fixtures & helpers                                                         */
/* -------------------------------------------------------------------------- */

function makeSettings(
  overrides: { mode?: ProviderSettings['mode']; llm?: Partial<ProviderSettings['llm']> } = {},
): ProviderSettings {
  const base = structuredClone(DEFAULT_PROVIDER_SETTINGS);
  return {
    ...base,
    mode: overrides.mode ?? 'hybrid',
    llm: {
      ...base.llm,
      enabled: true,
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'sk-test',
      model: 'mock-model',
      ...overrides.llm,
    },
  };
}

function llmChatResponse(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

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

function configureHybrid(t: TestApp, mockUrl: string): void {
  t.instance.store.saveSettings(
    makeSettings({ llm: { baseUrl: mockUrl, model: 'mock-model', apiKey: 'sk-test' } }),
  );
}

function makeOutline(): ProjectOutline {
  return {
    sourceSummary: '被家族抛弃的私生女重回豪门宴会，当众撕开继母伪善面具。',
    adaptationNotes: '强钩子、快节奏，每集结尾留卡点。',
    coreConflict: '林夏要在三集内夺回母亲留下的股权。',
    targetEpisodeCount: 1,
    characters: [
      {
        name: '林夏',
        role: '女主',
        motivation: '夺回股权并查清母亲死因',
        arc: '从隐忍到当众反击',
        appearanceHint: '冷白皮，黑色礼服',
        voiceHint: '语速慢，句子短',
      },
      {
        name: '顾沉',
        role: '男主 / 表面盟友',
        motivation: '借林夏之手扳倒继母',
        arc: '从旁观到递刀',
        appearanceHint: '深灰西装，金丝眼镜',
        voiceHint: '客气克制',
      },
    ],
    hookTable: [
      { episodeNumber: 1, timestampHint: '结尾 10s', hookType: '反转', summary: '旧钥匙出现' },
    ],
    episodes: [
      {
        episodeNumber: 1,
        title: '被赶出宴会厅',
        summary: '林夏回府参加认亲宴，被继母当众羞辱。',
        cliffhanger: '她转身时摸到母亲留下的旧钥匙。',
        keyLocations: ['酒店宴会厅'],
        keyCharacters: ['林夏', '顾沉'],
      },
    ],
    assetHints: [
      { type: 'character', name: '林夏', note: '黑色礼服为主形象', isNarrativeProp: false },
      { type: 'prop', name: '旧钥匙', note: '母亲遗物，铜质齿痕' },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

interface StageFixture {
  projectId: string;
  episode1Id: string;
  episode2Id: string;
  assetLinXiaId: string;
  assetGuChenId: string;
  scene1Id: string;
  scene2Id: string;
  shot1Id: string;
  shot2Id: string;
  shot3Id: string;
}

function createStageFixture(t: TestApp): StageFixture {
  const store = t.instance.store;
  const { project } = store.createProject(
    {
      title: '阶段对话测试',
      logline: '私生女回府当众反击继母。',
      genre: '都市复仇',
      visualStyle: '电影质感都市',
      aspectRatio: '9:16',
    },
    '测试导演',
  );
  expect(store.updateProject(project.id, { outline: makeOutline() })).toBeTruthy();

  const episode1 = store.createEpisode(project.id, {
    title: '被赶出宴会厅',
    synopsis: '林夏回府参加认亲宴。',
    episodeNumber: 1,
    orderIndex: 0,
    bgmVolume: 0.8,
  });
  const episode2 = store.createEpisode(project.id, {
    title: '盟友递刀',
    synopsis: '顾沉递来转账记录。',
    episodeNumber: 2,
    orderIndex: 1,
    bgmVolume: 0.8,
  });

  const assetLinXia = store.createAsset(
    project.id,
    {
      type: 'character',
      name: '林夏',
      summary: '女主，隐忍蛰伏',
      appearancePrompt: '冷白皮，黑色礼服',
      consistencySeed: 'SEED-LINXIA',
      voiceProfile: '语速慢，带火气',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['女主'],
      lockPhrase: '',
    },
    '测试导演',
  );
  const assetGuChen = store.createAsset(
    project.id,
    {
      type: 'character',
      name: '顾沉',
      summary: '表面盟友',
      appearancePrompt: '深灰西装，金丝眼镜',
      consistencySeed: 'SEED-GUCHEN',
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: [],
      lockPhrase: '',
    },
    '测试导演',
  );

  const scene1 = store.createScene(
    episode1.id,
    {
      orderIndex: 0,
      heading: '第1场 · 内景 · 酒店宴会厅 · 夜',
      location: '酒店宴会厅',
      timeOfDay: '夜',
      action: '林夏站在宴会厅门口。',
      dialogueLines: [],
      notes: '',
    },
    '测试导演',
  );
  const scene2 = store.createScene(
    episode1.id,
    {
      orderIndex: 1,
      heading: '第2场 · 外景 · 酒店走廊 · 夜',
      location: '酒店走廊',
      timeOfDay: '夜',
      action: '继母拦住林夏。',
      dialogueLines: [
        { id: 'dlg-original', speaker: '继母', emotion: '尖锐', text: '你不该回来。' },
      ],
      hookTag: '旧钩子',
      notes: '',
    },
    '测试导演',
  );

  const shot1 = store.createShot(
    episode1.id,
    {
      sceneId: scene1.id,
      orderIndex: 0,
      title: '门口对峙',
      shotSize: 'MS',
      cameraMove: 'static',
      durationSec: 4,
      transition: 'cut',
      visualPrompt: '旧画面',
      negativePrompt: '低清',
      motionPrompt: '旧运动',
      dialogue: '',
      emotion: '紧张',
      boundAssetIds: [assetLinXia.id],
      status: 'draft',
    },
    '测试导演',
  );
  const shot2 = store.createShot(
    episode1.id,
    {
      sceneId: scene1.id,
      orderIndex: 1,
      title: '继母冷笑',
      shotSize: 'CU',
      cameraMove: 'push_in',
      durationSec: 5,
      transition: 'cut',
      visualPrompt: '继母面部特写',
      negativePrompt: '',
      motionPrompt: '',
      dialogue: '你不该回来。',
      emotion: '尖锐',
      boundAssetIds: [],
      status: 'draft',
    },
    '测试导演',
  );
  const shot3 = store.createShot(
    episode1.id,
    {
      sceneId: scene2.id,
      orderIndex: 2,
      title: '走廊转身',
      shotSize: 'WS',
      cameraMove: 'track',
      durationSec: 3,
      transition: 'cut',
      visualPrompt: '走廊背影',
      negativePrompt: '',
      motionPrompt: '',
      dialogue: '',
      emotion: '隐忍',
      boundAssetIds: [assetGuChen.id],
      status: 'draft',
    },
    '测试导演',
  );

  return {
    projectId: project.id,
    episode1Id: episode1.id,
    episode2Id: episode2.id,
    assetLinXiaId: assetLinXia.id,
    assetGuChenId: assetGuChen.id,
    scene1Id: scene1.id,
    scene2Id: scene2.id,
    shot1Id: shot1.id,
    shot2Id: shot2.id,
    shot3Id: shot3.id,
  };
}

function makeChatInput(overrides: Partial<ChatEditStageInput> = {}): ChatEditStageInput {
  return {
    stage: 'assets',
    project: {
      id: 'proj-stage-test',
      title: '阶段对话测试',
      logline: '私生女回府当众反击继母。',
      genre: '都市复仇',
      visualStyle: '电影质感都市',
      aspectRatio: '9:16',
    },
    outline: makeOutline(),
    assets: [],
    assetReferenceCounts: {},
    scenes: [],
    shots: [],
    history: [],
    message: '帮我检查一下资产',
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Schema / store persistence                                                 */
/* -------------------------------------------------------------------------- */

describe('stage_chat_messages schema & store persistence', () => {
  it('auto-creates the table and index when migrating a legacy database', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'dramamesh-stage-chat-schema-'));
    const db = new SqliteDatabase(path.join(dir, 'legacy.sqlite'));
    try {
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
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stage_chat_messages'`,
      );
      const index = db.get<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_stage_chat_scope'`,
      );
      expect(table?.name).toBe('stage_chat_messages');
      expect(index?.name).toBe('idx_stage_chat_scope');
    } finally {
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('cascades stage chat rows when the project is deleted', async () => {
    const t = await makeTestApp();
    try {
      const { project } = t.instance.store.createProject(
        { title: '级联删除', logline: '', genre: '都市', visualStyle: '电影感', aspectRatio: '9:16' },
        '测试导演',
      );
      t.instance.store.appendStageChat({
        projectId: project.id,
        stage: 'assets',
        role: 'user',
        content: '补一下连戏词',
      });
      expect(t.instance.store.listStageChat(project.id, 'assets')).toHaveLength(1);
      expect(t.instance.store.deleteProject(project.id)).toBe(true);
      const remaining = t.instance.db.get<{ count: number }>(
        'SELECT COUNT(*) AS count FROM stage_chat_messages WHERE project_id = ?',
        project.id,
      );
      expect(Number(remaining?.count ?? -1)).toBe(0);
    } finally {
      await t.cleanup();
    }
  });

  it('isolates history by stage and episodeId, and normalizes assets stage to NULL episode', async () => {
    const t = await makeTestApp();
    try {
      const fixture = createStageFixture(t);
      const store = t.instance.store;

      store.appendStageChat({
        projectId: fixture.projectId,
        stage: 'assets',
        episodeId: fixture.episode1Id,
        role: 'user',
        content: '资产阶段消息',
      });
      store.appendStageChat({
        projectId: fixture.projectId,
        stage: 'script',
        episodeId: fixture.episode1Id,
        role: 'user',
        content: '第一集剧本消息',
      });
      store.appendStageChat({
        projectId: fixture.projectId,
        stage: 'script',
        episodeId: fixture.episode2Id,
        role: 'user',
        content: '第二集剧本消息',
      });
      store.appendStageChat({
        projectId: fixture.projectId,
        stage: 'script',
        episodeId: null,
        role: 'user',
        content: '未选分集剧本消息',
      });
      store.appendStageChat({
        projectId: fixture.projectId,
        stage: 'storyboard',
        episodeId: fixture.episode1Id,
        role: 'user',
        content: '第一集分镜消息',
      });

      expect(store.listStageChat(fixture.projectId, 'assets').map((m) => m.content)).toEqual([
        '资产阶段消息',
      ]);
      expect(store.listStageChat(fixture.projectId, 'assets').at(0)?.episodeId).toBeNull();
      expect(
        store.listStageChat(fixture.projectId, 'script', fixture.episode1Id).map((m) => m.content),
      ).toEqual(['第一集剧本消息']);
      expect(
        store.listStageChat(fixture.projectId, 'script', fixture.episode2Id).map((m) => m.content),
      ).toEqual(['第二集剧本消息']);
      expect(
        store.listStageChat(fixture.projectId, 'script', null).map((m) => m.content),
      ).toEqual(['未选分集剧本消息']);
      expect(
        store
          .listStageChat(fixture.projectId, 'storyboard', fixture.episode1Id)
          .map((m) => m.content),
      ).toEqual(['第一集分镜消息']);
      expect(store.listStageChat(fixture.projectId, 'storyboard', fixture.episode2Id)).toEqual([]);

      // HTTP GET validates stage and episode ownership.
      const badStage = await api(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=invalid`,
      );
      expect(badStage.status).toBe(400);
      const foreignEpisode = await api(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=script&episodeId=missing-ep`,
      );
      expect(foreignEpisode.status).toBe(400);

      const scriptHistory = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=script&episodeId=${fixture.episode1Id}`,
      );
      expect(scriptHistory.status).toBe(200);
      expect(scriptHistory.body.stage).toBe('script');
      expect(scriptHistory.body.episodeId).toBe(fixture.episode1Id);
      expect(scriptHistory.body.messages).toHaveLength(1);
      expect(scriptHistory.body.canUndo).toBe(false);
      expect(scriptHistory.body.latestUndoMessageId).toBeNull();

      const assetsHistory = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=assets`,
      );
      expect(assetsHistory.status).toBe(200);
      expect(assetsHistory.body.messages).toHaveLength(1);
    } finally {
      await t.cleanup();
    }
  });
});

/* -------------------------------------------------------------------------- */
/* HTTP routes end-to-end with mock LLM                                       */
/* -------------------------------------------------------------------------- */

describe('stage chat HTTP routes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('applies LLM asset patches (update, same-name create -> update, new create), persists summary, and undoes precisely', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const fixture = createStageFixture(t);
      configureHybrid(t, mock.url);
      const store = t.instance.store;
      const headers = actorHeaders('导演');

      mock.setContent(
        JSON.stringify({
          reply: '给林夏补了连戏词，顾沉补了声音设定，旧钥匙已新建。',
          changesSummary: '更新林夏连戏词与顾沉声音设定，新建旧钥匙',
          suggestedQuestions: ['继续补旧钥匙的外观', '检查未被分镜引用的资产'],
          actionCard: null,
          assetPatches: [
            {
              action: 'update',
              type: 'character',
              name: '林夏',
              lockPhrase: '冷白皮黑礼服，眼神锋利',
            },
            {
              action: 'create',
              type: 'character',
              name: '顾沉',
              voiceProfile: '低沉克制，尾音带笑',
            },
            {
              action: 'create',
              type: 'prop',
              name: '旧钥匙',
              summary: '母亲遗物',
              appearancePrompt: '铜质旧钥匙，齿痕磨损',
            },
          ],
          scenePatches: [],
          shotPatches: [],
        }),
      );

      const sent = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        { headers, body: { stage: 'assets', message: '给林夏补连戏词，顾沉补声音，再建一把旧钥匙' } },
      );
      expect(sent.status).toBe(200);
      expect(sent.body.stage).toBe('assets');
      expect(sent.body.episodeId).toBeNull();
      expect(sent.body.engine).toBe('llm');
      expect(sent.body.updated).toBe(true);
      expect(sent.body.updatedCount).toBe(3);
      expect(sent.body.assistantMessage.changesSummary).toBe(
        '更新林夏连戏词与顾沉声音设定，新建旧钥匙',
      );
      expect(sent.body.assistantMessage.suggestedQuestions).toEqual([
        '继续补旧钥匙的外观',
        '检查未被分镜引用的资产',
      ]);
      expect(sent.body.canUndo).toBe(true);
      expect(sent.body.latestUndoMessageId).toBe(sent.body.assistantMessage.id);

      // Request used the stage prompt + last protocol.
      expect(mock.calls).toHaveLength(1);
      const systemPrompt = mock.calls[0]?.body?.messages?.[0]?.content as string;
      expect(systemPrompt).toContain('【锁定输出协议');
      expect(systemPrompt).toContain('"assetPatches":[]');

      const linXia = store.getAsset(fixture.assetLinXiaId);
      expect(linXia?.lockPhrase).toBe('冷白皮黑礼服，眼神锋利');
      expect(linXia?.summary).toBe('女主，隐忍蛰伏');
      expect(linXia?.appearancePrompt).toBe('冷白皮，黑色礼服');

      const guChen = store.getAsset(fixture.assetGuChenId);
      expect(guChen?.voiceProfile).toBe('低沉克制，尾音带笑');
      expect(guChen?.summary).toBe('表面盟友');
      expect(guChen?.appearancePrompt).toBe('深灰西装，金丝眼镜');

      const assetsAfter = store.listAssets(fixture.projectId);
      expect(assetsAfter).toHaveLength(3);
      const keyAsset = assetsAfter.find((asset) => asset.name === '旧钥匙');
      expect(keyAsset).toBeTruthy();
      expect(keyAsset?.type).toBe('prop');
      expect(keyAsset?.summary).toBe('母亲遗物');
      expect(keyAsset?.appearancePrompt).toBe('铜质旧钥匙，齿痕磨损');

      const history = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=assets`,
      );
      expect(history.body.messages).toHaveLength(2);
      expect(history.body.messages[1].changesSummary).toBe(
        '更新林夏连戏词与顾沉声音设定，新建旧钥匙',
      );
      expect(history.body.canUndo).toBe(true);

      const undo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat/undo`,
        { headers, body: { stage: 'assets' } },
      );
      expect(undo.status).toBe(200);
      expect(undo.body.stage).toBe('assets');
      expect(undo.body.undoneMessageId).toBe(sent.body.assistantMessage.id);
      expect(undo.body.restoredCount).toBe(3);
      expect(undo.body.canUndo).toBe(false);
      expect(undo.body.latestUndoMessageId).toBeNull();
      expect(undo.body.revision).toBeGreaterThan(sent.body.revision);

      expect(store.getAsset(fixture.assetLinXiaId)?.lockPhrase).toBe('');
      expect(store.getAsset(fixture.assetLinXiaId)?.summary).toBe('女主，隐忍蛰伏');
      expect(store.getAsset(fixture.assetGuChenId)?.voiceProfile).toBe('');
      expect(store.listAssets(fixture.projectId).map((asset) => asset.name).sort()).toEqual([
        '林夏',
        '顾沉',
      ]);

      // Second undo must 409.
      const secondUndo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat/undo`,
        { headers, body: { stage: 'assets' } },
      );
      expect(secondUndo.status).toBe(409);
      expect(secondUndo.body?.error?.code ?? secondUndo.body?.code).toBe(
        'STAGE_CHAT_NOTHING_TO_UNDO',
      );
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });

  it('applies addWardrobes and addLightingVariants additively, preserves existing images, and undoes precisely', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const fixture = createStageFixture(t);
      configureHybrid(t, mock.url);
      const store = t.instance.store;
      const headers = actorHeaders('导演');

      store.updateAsset(
        fixture.assetLinXiaId,
        {
          wardrobes: [
            {
              id: 'wd-original',
              name: '黑色礼服',
              description: '原描述',
              imageUrl: '/media/wardrobe-original.png',
            },
            {
              id: 'wd-other',
              name: '白衬衫',
              description: '通勤造型',
              imageUrl: '/media/wardrobe-other.png',
            },
          ],
        },
        '测试导演',
      );
      const sceneAsset = store.createAsset(
        fixture.projectId,
        {
          type: 'scene',
          name: '酒店宴会厅',
          summary: '主场景',
          appearancePrompt: '水晶吊灯，深红地毯',
          consistencySeed: 'SEED-HALL',
          voiceProfile: '',
          referenceImageUrl: '',
          wardrobes: [],
          tags: ['主场景'],
          lightingVariants: ['夜', '清晨'],
        },
        '测试导演',
      );
      const linXiaBefore = store.getAsset(fixture.assetLinXiaId)!;
      const sceneBefore = store.getAsset(sceneAsset.id)!;

      mock.setContent(
        JSON.stringify({
          reply: '给林夏补了雨夜造型并更新黑色礼服描述，宴会厅新增黄昏光照变体。',
          changesSummary: '追加林夏雨夜造型并更新黑色礼服描述，追加宴会厅黄昏光照变体',
          suggestedQuestions: [],
          actionCard: null,
          assetPatches: [
            {
              action: 'update',
              type: 'character',
              name: '林夏',
              addWardrobes: [
                { name: '雨夜造型', description: '黑色防水长风衣，湿发贴额' },
                { name: '黑色礼服', description: '剪裁利落的黑色缎面礼服，银色耳骨夹' },
                { name: '黑色礼服', description: '重复造型不应覆盖前一条' },
              ],
              addLightingVariants: ['不应写入角色'],
            },
            {
              action: 'update',
              type: 'scene',
              name: '酒店宴会厅',
              addLightingVariants: ['黄昏', '夜', '清晨', '黄昏'],
              addWardrobes: [{ name: '不应写入场景', description: '忽略' }],
            },
          ],
          scenePatches: [],
          shotPatches: [],
        }),
      );

      const sent = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        {
          headers,
          body: {
            stage: 'assets',
            message: '给林夏加一套雨夜造型，顺手更新黑色礼服描述；给宴会厅加清晨和黄昏光照变体',
          },
        },
      );
      expect(sent.status).toBe(200);
      expect(sent.body.engine).toBe('llm');
      expect(sent.body.updated).toBe(true);
      expect(sent.body.updatedCount).toBe(2);

      const linXiaAfter = store.getAsset(fixture.assetLinXiaId)!;
      expect(linXiaAfter.wardrobes).toHaveLength(3);
      expect(linXiaAfter.wardrobes.find((item) => item.name === '黑色礼服')).toMatchObject({
        id: 'wd-original',
        description: '剪裁利落的黑色缎面礼服，银色耳骨夹',
        imageUrl: '/media/wardrobe-original.png',
      });
      expect(linXiaAfter.wardrobes.find((item) => item.name === '白衬衫')).toMatchObject({
        id: 'wd-other',
        description: '通勤造型',
        imageUrl: '/media/wardrobe-other.png',
      });
      const rainWardrobe = linXiaAfter.wardrobes.find((item) => item.name === '雨夜造型');
      expect(rainWardrobe?.id).toMatch(/^wardrobe_/);
      expect(rainWardrobe?.description).toBe('黑色防水长风衣，湿发贴额');
      expect(linXiaAfter.wardrobes.find((item) => item.name.startsWith('不应'))).toBeUndefined();
      expect(linXiaAfter.lightingVariants ?? []).toEqual([]);

      const sceneAfter = store.getAsset(sceneAsset.id)!;
      expect(sceneAfter.lightingVariants).toEqual(['夜', '清晨', '黄昏']);
      expect(sceneAfter.wardrobes).toEqual([]);

      const undo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat/undo`,
        { headers, body: { stage: 'assets' } },
      );
      expect(undo.status).toBe(200);
      expect(undo.body.restoredCount).toBe(2);
      expect(store.getAsset(fixture.assetLinXiaId)?.wardrobes).toEqual(linXiaBefore.wardrobes);
      expect(store.getAsset(sceneAsset.id)?.lightingVariants).toEqual(
        sceneBefore.lightingVariants,
      );
      expect(store.getAsset(sceneAsset.id)?.lightingVariants).toEqual(['夜', '清晨']);
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });

  it('writes additive wardrobe and lighting fields when creating new assets', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const fixture = createStageFixture(t);
      configureHybrid(t, mock.url);
      const store = t.instance.store;
      const headers = actorHeaders('导演');

      mock.setContent(
        JSON.stringify({
          reply: '新建了继母和酒店走廊。',
          changesSummary: '新建继母（含一套造型）与酒店走廊（含一种光照变体）',
          suggestedQuestions: [],
          actionCard: null,
          assetPatches: [
            {
              action: 'create',
              type: 'character',
              name: '继母',
              addWardrobes: [{ name: '宴会造型', description: '酒红丝绒长裙' }],
            },
            {
              action: 'create',
              type: 'scene',
              name: '酒店走廊',
              addLightingVariants: ['夜'],
            },
          ],
          scenePatches: [],
          shotPatches: [],
        }),
      );

      const sent = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        { headers, body: { stage: 'assets', message: '补建继母和酒店走廊' } },
      );
      expect(sent.status).toBe(200);
      expect(sent.body.updatedCount).toBe(2);

      const assets = store.listAssets(fixture.projectId);
      const stepmother = assets.find((asset) => asset.name === '继母');
      expect(stepmother?.wardrobes).toHaveLength(1);
      expect(stepmother?.wardrobes[0]).toMatchObject({
        name: '宴会造型',
        description: '酒红丝绒长裙',
      });
      expect(stepmother?.wardrobes[0]?.id).toMatch(/^wardrobe_/);
      const corridor = assets.find((asset) => asset.name === '酒店走廊');
      expect(corridor?.lightingVariants).toEqual(['夜']);
      expect(corridor?.wardrobes).toEqual([]);

      const undo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat/undo`,
        { headers, body: { stage: 'assets' } },
      );
      expect(undo.status).toBe(200);
      expect(undo.body.restoredCount).toBe(2);
      expect(store.listAssets(fixture.projectId).map((asset) => asset.name).sort()).toEqual([
        '林夏',
        '顾沉',
      ]);
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });

  it('applies script scene patches only to the matched scene and isolates by episode', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const fixture = createStageFixture(t);
      configureHybrid(t, mock.url);
      const store = t.instance.store;
      const headers = actorHeaders('编剧');

      mock.setContent(
        JSON.stringify({
          reply: '第1场补了动作和一句台词，结尾挂了钩子；第2场没动。',
          changesSummary: '补写第1场动作、台词与钩子标签',
          suggestedQuestions: ['把第2场冲突再压紧', '检查本集结尾卡点'],
          actionCard: null,
          assetPatches: [],
          scenePatches: [
            {
              orderIndex: 0,
              operation: 'update',
              actionText: '林夏推门而入，宴会厅瞬间安静。',
              dialogueLines: [{ speaker: '林夏', emotion: '冷', text: '我回来了。' }],
              hookTag: '身份反转',
            },
          ],
          shotPatches: [],
        }),
      );

      const scene1Before = store.getScene(fixture.scene1Id);
      const scene2Before = store.getScene(fixture.scene2Id);
      const sent = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        {
          headers,
          body: {
            stage: 'script',
            episodeId: fixture.episode1Id,
            message: '把第1场动作和台词补一下，挂个钩子',
          },
        },
      );
      expect(sent.status).toBe(200);
      expect(sent.body.stage).toBe('script');
      expect(sent.body.episodeId).toBe(fixture.episode1Id);
      expect(sent.body.engine).toBe('llm');
      expect(sent.body.updated).toBe(true);
      expect(sent.body.updatedCount).toBe(1);
      expect(sent.body.assistantMessage.changesSummary).toBe('补写第1场动作、台词与钩子标签');

      const scene1 = store.getScene(fixture.scene1Id);
      expect(scene1?.action).toBe('林夏推门而入，宴会厅瞬间安静。');
      expect(scene1?.dialogueLines).toHaveLength(1);
      expect(scene1?.dialogueLines[0]).toMatchObject({
        speaker: '林夏',
        emotion: '冷',
        text: '我回来了。',
      });
      expect(scene1?.hookTag).toBe('身份反转');
      expect(scene1?.heading).toBe('第1场 · 内景 · 酒店宴会厅 · 夜');
      expect(store.getScene(fixture.scene2Id)).toEqual(scene2Before);

      // Episode 2 and storyboard scopes stay isolated.
      const ep2History = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=script&episodeId=${fixture.episode2Id}`,
      );
      expect(ep2History.body.messages).toEqual([]);
      const storyboardHistory = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=storyboard&episodeId=${fixture.episode1Id}`,
      );
      expect(storyboardHistory.body.messages).toEqual([]);

      const undo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat/undo`,
        { headers, body: { stage: 'script', episodeId: fixture.episode1Id } },
      );
      expect(undo.status).toBe(200);
      expect(undo.body.stage).toBe('script');
      expect(undo.body.restoredCount).toBe(1);
      const scene1Restored = store.getScene(fixture.scene1Id);
      expect(scene1Restored).toMatchObject({
        id: scene1Before!.id,
        heading: scene1Before!.heading,
        location: scene1Before!.location,
        timeOfDay: scene1Before!.timeOfDay,
        action: scene1Before!.action,
        dialogueLines: scene1Before!.dialogueLines,
        orderIndex: scene1Before!.orderIndex,
      });
      expect(scene1Restored?.action).toBe('林夏站在宴会厅门口。');
      expect(scene1Restored?.dialogueLines).toEqual([]);
      expect(scene1Restored?.hookTag).toBeUndefined();
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });

  it('ignores invalid shot enums, clamps durationSec to 1.5–15, and undoes shot edits', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const fixture = createStageFixture(t);
      configureHybrid(t, mock.url);
      const store = t.instance.store;
      const headers = actorHeaders('导演');

      mock.setContent(
        JSON.stringify({
          reply: '第1镜改成15秒上限，第2镜压到1.5秒，第3镜的无效景别已忽略。',
          changesSummary: '调整第1、2镜时长与画面描述，忽略无效枚举',
          suggestedQuestions: ['把第1镜拆成两个镜头', '给第2镜补运动描述'],
          actionCard: null,
          assetPatches: [],
          scenePatches: [],
          shotPatches: [
            {
              orderIndex: 0,
              shotSize: 'INVALID_SIZE',
              cameraMove: 'zoom_laser',
              durationSec: 99,
              visualPrompt: '新画面：林夏推门，水晶灯反光',
            },
            {
              orderIndex: 1,
              durationSec: 0.2,
              motionPrompt: '镜头缓慢推近继母冷笑',
            },
            {
              orderIndex: 2,
              shotSize: 'ULTRA_INVALID',
              cameraMove: 'not_a_move',
            },
          ],
        }),
      );

      const sent = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        {
          headers,
          body: {
            stage: 'storyboard',
            episodeId: fixture.episode1Id,
            message: '把第1镜拉长一点，第2镜压短，再检查一下景别',
          },
        },
      );
      expect(sent.status).toBe(200);
      expect(sent.body.engine).toBe('llm');
      expect(sent.body.updated).toBe(true);
      // Shot 3 has only invalid enum fields and must not count as an update.
      expect(sent.body.updatedCount).toBe(2);
      expect(sent.body.assistantMessage.changesSummary).toBe(
        '调整第1、2镜时长与画面描述，忽略无效枚举',
      );

      const shot1 = store.getShot(fixture.shot1Id);
      expect(shot1?.shotSize).toBe('MS');
      expect(shot1?.cameraMove).toBe('static');
      expect(shot1?.durationSec).toBe(15);
      expect(shot1?.visualPrompt).toBe('新画面：林夏推门，水晶灯反光');
      expect(shot1?.motionPrompt).toBe('旧运动');

      const shot2 = store.getShot(fixture.shot2Id);
      expect(shot2?.durationSec).toBe(1.5);
      expect(shot2?.motionPrompt).toBe('镜头缓慢推近继母冷笑');
      expect(shot2?.shotSize).toBe('CU');

      const shot3 = store.getShot(fixture.shot3Id);
      expect(shot3?.shotSize).toBe('WS');
      expect(shot3?.cameraMove).toBe('track');

      const undo = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat/undo`,
        { headers, body: { stage: 'storyboard', episodeId: fixture.episode1Id } },
      );
      expect(undo.status).toBe(200);
      expect(undo.body.restoredCount).toBe(2);
      expect(store.getShot(fixture.shot1Id)?.durationSec).toBe(4);
      expect(store.getShot(fixture.shot1Id)?.visualPrompt).toBe('旧画面');
      expect(store.getShot(fixture.shot2Id)?.durationSec).toBe(5);
      expect(store.getShot(fixture.shot2Id)?.motionPrompt).toBe('');
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });

  it('persists actionCard and actionCardSubmission on the submitted assistant message', async () => {
    const t = await makeTestApp();
    const mock = await startMockLlm();
    try {
      const fixture = createStageFixture(t);
      configureHybrid(t, mock.url);
      const headers = actorHeaders('导演');
      const actionCard = {
        title: '资产定妆下一步',
        questions: [
          {
            id: 'assets_next',
            label: '想先处理哪一项？',
            options: [
              { value: '补齐角色连戏词', label: '补齐角色连戏词', description: '按当前诊断优先处理' },
              { value: '检查未引用资产', label: '检查未引用资产', description: '减少无效资产' },
            ],
          },
        ],
        allowNote: true,
      };

      mock.setContent(
        JSON.stringify({
          reply: '看到林夏和顾沉都缺连戏词，你想先补谁？',
          changesSummary: '',
          suggestedQuestions: ['先补林夏的连戏词', '先补顾沉的连戏词'],
          actionCard,
          assetPatches: [],
          scenePatches: [],
          shotPatches: [],
        }),
      );

      const first = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        { headers, body: { stage: 'assets', message: '接下来先做什么？' } },
      );
      expect(first.status).toBe(200);
      expect(first.body.updated).toBe(false);
      expect(first.body.updatedCount).toBe(0);
      const assistantId = first.body.assistantMessage.id as string;
      expect(first.body.assistantMessage.actionCard).toEqual(actionCard);
      expect(first.body.assistantMessage.actionCardSubmission).toBeUndefined();
      expect(first.body.canUndo).toBe(false);

      mock.setContent(
        JSON.stringify({
          reply: '好，先补林夏的连戏词。',
          changesSummary: '',
          suggestedQuestions: ['说说林夏的连戏词要点'],
          actionCard: null,
          assetPatches: [],
          scenePatches: [],
          shotPatches: [],
        }),
      );

      const submission = {
        answers: { assets_next: '补齐角色连戏词' },
        note: '优先林夏，黑色礼服要有记忆点',
      };
      const second = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        {
          headers,
          body: {
            stage: 'assets',
            message: '先补林夏的连戏词',
            submittedCardMessageId: assistantId,
            actionCardSubmission: submission,
          },
        },
      );
      expect(second.status).toBe(200);

      const history = await api<any>(
        t.baseUrl,
        'GET',
        `/api/projects/${fixture.projectId}/ai/stage-chat?stage=assets`,
      );
      expect(history.body.messages).toHaveLength(4);
      const savedAssistant = history.body.messages.find(
        (message: any) => message.id === assistantId,
      );
      expect(savedAssistant.actionCard).toEqual(actionCard);
      expect(savedAssistant.actionCardSubmission).toEqual(submission);

      // Direct store read confirms persistence in SQLite.
      const storeMessages = t.instance.store.listStageChat(fixture.projectId, 'assets');
      expect(storeMessages.find((message) => message.id === assistantId)?.actionCardSubmission).toEqual(
        submission,
      );
    } finally {
      await mock.close();
      await t.cleanup();
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Engine prompt / fallback                                                   */
/* -------------------------------------------------------------------------- */

describe('stage chat engine', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds stage-specific prompts with the locked JSON protocol last', () => {
    const inputs: ChatEditStageInput[] = [
      makeChatInput({ stage: 'assets' }),
      makeChatInput({ stage: 'script', episode: { id: 'ep1', episodeNumber: 1, title: '第一集', synopsis: '' } }),
      makeChatInput({ stage: 'storyboard', episode: { id: 'ep1', episodeNumber: 1, title: '第一集', synopsis: '' } }),
    ];
    for (const input of inputs) {
      const prompt = buildStageChatSystemPrompt(input, makeSettings());
      expect(prompt).toContain(`【当前阶段：${input.stage}`);
      expect(prompt).toContain('【锁定输出协议');
      expect(prompt).toContain('"actionCard":null');
      expect(prompt).toContain('"assetPatches":[]');
      expect(prompt).toContain('"scenePatches":[]');
      expect(prompt).toContain('"shotPatches":[]');
      const protocolIndex = prompt.indexOf('【锁定输出协议');
      expect(prompt.slice(protocolIndex)).toContain('严禁在 JSON 之外输出任何内容');
      expect(prompt.slice(protocolIndex)).not.toContain('【当前阶段');
    }
  });

  it('injects only the stage-matched custom agent prompt (art_director / script_writer / storyboard_director)', () => {
    const settings = makeSettings();
    settings.agentPrompts = {
      outline_architect: 'OUTLINE_ARCHITECT_SHOULD_NOT_APPEAR',
      art_director: 'ART_DIRECTOR_MARKER',
      script_writer: 'SCRIPT_WRITER_MARKER',
      storyboard_director: 'STORYBOARD_DIRECTOR_MARKER',
    };
    const cases: Array<{ stage: ChatEditStageInput['stage']; marker: string }> = [
      { stage: 'assets', marker: 'ART_DIRECTOR_MARKER' },
      { stage: 'script', marker: 'SCRIPT_WRITER_MARKER' },
      { stage: 'storyboard', marker: 'STORYBOARD_DIRECTOR_MARKER' },
    ];
    for (const { stage, marker } of cases) {
      const prompt = buildStageChatSystemPrompt(
        makeChatInput({
          stage,
          episode:
            stage === 'assets'
              ? null
              : { id: 'ep1', episodeNumber: 1, title: '第一集', synopsis: '' },
        }),
        settings,
      );
      expect(prompt).toContain(marker);
      expect(prompt).not.toContain('OUTLINE_ARCHITECT_SHOULD_NOT_APPEAR');
      for (const other of cases) {
        if (other.marker !== marker) expect(prompt).not.toContain(other.marker);
      }
      expect(prompt).toContain('仅影响修改判断与创意取向，不得改变末尾锁定输出协议');
      expect(prompt.indexOf(marker)).toBeLessThan(prompt.indexOf('【锁定输出协议'));
    }
  });

  it('includes full asset context and the art-direction methodology in the assets prompt', () => {
    const asset: Asset = {
      id: 'ast-linxia',
      projectId: 'proj-stage-test',
      type: 'character',
      name: '林夏',
      summary: '女主',
      appearancePrompt: '冷白肤色，齐肩黑直发，深灰长款呢子风衣',
      consistencySeed: 'SEED-LINXIA-01',
      voiceProfile: '低哑音色，中低音区，语速偏慢',
      referenceImageUrl: '/media/linxia-front.png',
      lockPhrase: '齐肩黑直发、冷白肤色',
      referenceViews: [
        {
          id: 'view-1',
          kind: 'front_anchor',
          label: '正面锚点',
          imageUrl: '/media/front.png',
          stale: false,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'view-2',
          kind: 'closeup',
          label: '面部特写',
          imageUrl: '',
          stale: true,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      lightingVariants: ['清晨', '黄昏'],
      wardrobes: [
        {
          id: 'wd-1',
          name: '黑色礼服',
          description: '黑色缎面礼服，腰间银色扣饰',
          imageUrl: '/media/wd-1.png',
        },
        { id: 'wd-2', name: '雨夜造型', description: '黑色防水长风衣' },
      ],
      tags: ['女主', '复仇线'],
      updatedBy: '导演',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const prompt = buildStageChatSystemPrompt(
      makeChatInput({ stage: 'assets', assets: [asset] }),
      makeSettings(),
    );

    expect(prompt).toContain('"consistencySeed":"SEED-LINXIA-01"');
    expect(prompt).toContain('"tags":["女主","复仇线"]');
    expect(prompt).toContain('"lightingVariants":["清晨","黄昏"]');
    expect(prompt).toContain(
      '"wardrobes":[{"name":"黑色礼服","description":"黑色缎面礼服，腰间银色扣饰","hasImage":true},{"name":"雨夜造型","description":"黑色防水长风衣","hasImage":false}]',
    );
    expect(prompt).toContain(
      '"referenceViews":[{"kind":"front_anchor","label":"正面锚点","ready":true,"stale":false},{"kind":"closeup","label":"面部特写","ready":false,"stale":true}]',
    );
    expect(prompt).toContain('视觉可绘制原则');
    expect(prompt).toContain('4–6 个稳定');
    expect(prompt).toContain('顿号分隔');
    expect(prompt).toContain('lockPhrase');
    expect(prompt).toContain('voiceProfile');
    expect(prompt).toContain('addWardrobes');
    expect(prompt).toContain('addLightingVariants');
    expect(prompt).toContain('actionCard');
    expect(prompt.indexOf('【assetPatches 协议')).toBeLessThan(prompt.indexOf('【锁定输出协议'));
  });

  it('parses additive wardrobe and lighting patch fields with validation and caps', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        llmChatResponse(
          JSON.stringify({
            reply: '已整理。',
            changesSummary: '',
            suggestedQuestions: [],
            actionCard: null,
            assetPatches: [
              {
                action: 'update',
                id: 'ast-1',
                addWardrobes: [
                  { name: '', description: '无效空名' },
                  { name: '  雨夜造型  ', description: 123 },
                  { name: '清晨造型' },
                  { name: '雨夜造型', description: '重复名称应被忽略' },
                ],
                addLightingVariants: [
                  '清晨',
                  '黄昏',
                  '清晨',
                  '',
                  '正午',
                  '傍晚',
                  '深夜',
                  '雨天',
                  '雪天',
                  '阴天',
                  '室内暖光',
                  '室内冷光',
                  '烛光',
                  '霓虹',
                  '月光',
                ],
              },
            ],
            scenePatches: [],
            shotPatches: [],
          }),
        ),
      ),
    );

    const result = await chatEditStage(makeChatInput({ stage: 'assets' }), makeSettings());
    expect(result.engine).toBe('llm');
    expect(result.assetPatches).toHaveLength(1);
    expect(result.assetPatches[0]?.addWardrobes).toEqual([
      { name: '雨夜造型', description: '' },
      { name: '清晨造型', description: '' },
    ]);
    expect(result.assetPatches[0]?.addLightingVariants).toEqual([
      '清晨',
      '黄昏',
      '正午',
      '傍晚',
      '深夜',
      '雨天',
      '雪天',
      '阴天',
      '室内暖光',
      '室内冷光',
      '烛光',
      '霓虹',
    ]);
  });

  it('passes stable sessionId and LLM options, and sends history plus latest message', async () => {
    const bodies: any[] = [];
    const headers: Array<Record<string, string>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        headers.push((init?.headers ?? {}) as Record<string, string>);
        return llmChatResponse(
          JSON.stringify({
            reply: '收到。',
            changesSummary: '',
            suggestedQuestions: ['继续补场次'],
            actionCard: null,
            assetPatches: [],
            scenePatches: [],
            shotPatches: [],
          }),
        );
      }),
    );

    const input = makeChatInput({
      stage: 'script',
      episodeId: 'ep-42',
      episode: { id: 'ep-42', episodeNumber: 1, title: '第一集', synopsis: '' },
      history: [
        { role: 'user', content: '先看第一场' },
        { role: 'assistant', content: '第一场节奏偏慢。' },
      ],
      message: '把第一场动作改更利落',
    });
    const result = await chatEditStage(input, makeSettings({ llm: { baseUrl: 'https://opencode.ai/inference/go/openai/v1' } }));

    expect(result.engine).toBe('llm');
    expect(result.reply).toBe('收到。');
    expect(headers[0]?.['x-opencode-session']).toBe(
      'dramamesh-stage-chat-proj-stage-test-script-ep-42',
    );
    expect(bodies[0]?.temperature).toBe(0.55);
    expect(bodies[0]?.max_tokens).toBe(8192);
    expect(bodies[0]?.messages.slice(0, 2)).toEqual([
      { role: 'system', content: expect.stringContaining('【锁定输出协议') },
      { role: 'user', content: '先看第一场' },
    ]);
    expect(bodies[0]?.messages.slice(1)).toEqual([
      { role: 'user', content: '先看第一场' },
      { role: 'assistant', content: '第一场节奏偏慢。' },
      { role: 'user', content: '把第一场动作改更利落' },
    ]);
  });

  it('falls back to local diagnostics offline with fallbackReason and a clickable actionCard', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const assets = [
      {
        id: 'ast-1',
        projectId: 'proj-stage-test',
        type: 'character' as const,
        name: '林夏',
        summary: '女主',
        appearancePrompt: '',
        consistencySeed: 'SEED',
        voiceProfile: '',
        referenceImageUrl: '',
        lockPhrase: '',
        referenceViews: [],
        lightingVariants: [],
        wardrobes: [],
        tags: [],
        updatedBy: '导演',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const result = await chatEditStage(
      makeChatInput({
        stage: 'assets',
        assets,
        assetReferenceCounts: { 'ast-1': 0 },
      }),
      makeSettings({ mode: 'local_studio' }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.engine).toBe('local');
    expect(result.fallbackReason).toContain('llm-offline');
    expect(result.fallbackReason?.length).toBeLessThanOrEqual(4000);
    expect(result.reply).toContain('缺连戏词');
    expect(result.reply).toContain('还没被任何分镜引用');
    expect(result.assetPatches).toEqual([]);
    expect(result.actionCard?.questions[0]?.id).toBe('assets_next');
    expect(result.actionCard?.questions[0]?.options.length).toBeGreaterThan(0);
    expect(result.suggestedQuestions.length).toBeGreaterThan(0);
  });

  it('injects focused asset guidance into the assets system prompt only when matched', async () => {
    const bodies: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return llmChatResponse(
          JSON.stringify({
            reply: '好的。',
            changesSummary: '',
            suggestedQuestions: [],
            actionCard: null,
            assetPatches: [],
            scenePatches: [],
            shotPatches: [],
          }),
        );
      }),
    );
    const assets = [
      {
        id: 'ast-focus',
        projectId: 'proj-stage-test',
        type: 'character' as const,
        name: '林夏',
        summary: '女主',
        appearancePrompt: '黑色礼服',
        consistencySeed: 'SEED',
        voiceProfile: '',
        referenceImageUrl: '',
        lockPhrase: '',
        referenceViews: [],
        lightingVariants: [],
        wardrobes: [],
        tags: [],
        updatedBy: '导演',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    await chatEditStage(
      makeChatInput({
        stage: 'assets',
        assets,
        assetReferenceCounts: { 'ast-focus': 0 },
        focusAssetId: 'ast-focus',
        message: '把气质改得更冷峻',
      }),
      makeSettings(),
    );
    const focusedPrompt = String(bodies[0]?.messages[0]?.content ?? '');
    expect(focusedPrompt).toContain(
      '当前用户正在定妆工作台查看并编辑资产「林夏」（id: ast-focus，类型: character）。除非用户明确点名其他资产，否则请优先围绕这一项讨论定妆细节，并只修改该资产。',
    );
    expect(focusedPrompt.indexOf('【当前聚焦资产')).toBeLessThan(
      focusedPrompt.indexOf('【锁定输出协议'),
    );

    await chatEditStage(
      makeChatInput({ stage: 'assets', assets, focusAssetId: 'missing-asset' }),
      makeSettings(),
    );
    expect(String(bodies[1]?.messages[0]?.content ?? '')).not.toContain(
      '当前用户正在定妆工作台查看并编辑资产',
    );

    await chatEditStage(
      makeChatInput({ stage: 'script', assets, focusAssetId: 'ast-focus' }),
      makeSettings(),
    );
    expect(String(bodies[2]?.messages[0]?.content ?? '')).not.toContain(
      '当前用户正在定妆工作台查看并编辑资产',
    );
  });

  it('forwards focusAssetId from stage-chat POST and focuses local fallback guidance on that asset', async () => {
    const t = await makeTestApp();
    try {
      const fixture = createStageFixture(t);
      const response = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        {
          headers: actorHeaders('导演'),
          body: {
            stage: 'assets',
            message: '检查一下这个资产',
            focusAssetId: fixture.assetLinXiaId,
          },
        },
      );
      expect(response.status).toBe(200);
      expect(response.body.engine).toBe('local');
      expect(response.body.assistantMessage.content).toContain('当前资产「林夏」');
      expect(response.body.assistantMessage.content).toContain('还缺连戏词 lockPhrase');
      expect(response.body.assistantMessage.content).toContain('还没有参考图');
      expect(response.body.assistantMessage.actionCard?.title).toBe('「林夏」定妆下一步');
      expect(
        response.body.assistantMessage.suggestedQuestions.some((question: string) =>
          question.includes('林夏'),
        ),
      ).toBe(true);
    } finally {
      await t.cleanup();
    }
  });

  it('falls back to local diagnostics on HTTP 500 and unparseable JSON with fallbackReason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 })),
    );
    const httpFailure = await chatEditStage(
      makeChatInput({ stage: 'storyboard' }),
      makeSettings(),
    );
    expect(httpFailure.engine).toBe('local');
    expect(httpFailure.fallbackReason).toBeTruthy();
    expect(httpFailure.fallbackReason?.length).toBeLessThanOrEqual(4000);
    expect(httpFailure.actionCard?.questions[0]?.id).toBe('storyboard_next');
    expect(httpFailure.suggestedQuestions.length).toBeGreaterThan(0);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => llmChatResponse('完全不是 JSON 的回答')),
    );
    const badJson = await chatEditStage(makeChatInput({ stage: 'script' }), makeSettings());
    expect(badJson.engine).toBe('local');
    expect(badJson.fallbackReason).toBe('unparseable-llm-response');
    expect(badJson.actionCard?.questions[0]?.id).toBe('script_next');
    expect(badJson.suggestedQuestions.length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalled();
  });

  it('routes offline POST through local fallback and returns fallbackReason + actionCard', async () => {
    const t = await makeTestApp();
    try {
      const fixture = createStageFixture(t);
      // Default settings are local_studio (offline).
      const response = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${fixture.projectId}/ai/stage-chat`,
        {
          headers: actorHeaders('导演'),
          body: { stage: 'assets', message: '帮我检查一下资产' },
        },
      );
      expect(response.status).toBe(200);
      expect(response.body.engine).toBe('local');
      expect(response.body.updated).toBe(false);
      expect(response.body.updatedCount).toBe(0);
      expect(response.body.fallbackReason).toContain('llm-offline');
      expect(response.body.assistantMessage.actionCard?.title).toBe('资产定妆下一步');
      expect(response.body.assistantMessage.suggestedQuestions.length).toBeGreaterThan(0);
      expect(response.body.canUndo).toBe(false);
    } finally {
      await t.cleanup();
    }
  });
});
