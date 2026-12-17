import http from 'node:http';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SHOT_SIZE_VALUES, TRANSITION_VALUES } from '@drama-mesh/shared';
import { DEFAULT_PROVIDER_SETTINGS } from '../db/store.js';
import { planBreakdown } from '../engines/script-engine.js';
import {
  api,
  actorHeaders,
  connectWs,
  makeTestApp,
  type TestApp,
  type TestWsClient,
} from './helpers.js';

// 1x1 transparent PNG (68 bytes, above the >64 bytes decoder threshold).
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

interface MockAiServer {
  url: string;
  getLlmCalls: () => number;
  getImageCalls: () => number;
  setLlmContent: (content: string) => void;
  resetCounters: () => void;
  close: () => Promise<void>;
}

async function startMockAiServer(): Promise<MockAiServer> {
  let llmCalls = 0;
  let imageCalls = 0;
  let llmContent = '{}';
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk as Buffer));
    req.on('end', () => {
      if (req.url === '/chat/completions' && req.method === 'POST') {
        llmCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: llmContent } }],
          }),
        );
        return;
      }
      if (req.url === '/images/generations' && req.method === 'POST') {
        imageCalls += 1;
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ b64_json: TINY_PNG_BASE64 }] }));
        }, 120);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('mock server failed to bind');
  return {
    url: `http://127.0.0.1:${address.port}`,
    getLlmCalls: () => llmCalls,
    getImageCalls: () => imageCalls,
    setLlmContent: (content: string) => {
      llmContent = content;
    },
    resetCounters: () => {
      llmCalls = 0;
      imageCalls = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function resetSettings(t: TestApp): void {
  t.instance.store.saveSettings(structuredClone(DEFAULT_PROVIDER_SETTINGS));
}

function configureHybrid(
  t: TestApp,
  mock: MockAiServer,
  options: { mode?: 'hybrid' | 'local_studio'; llm?: boolean; image?: boolean } = {},
): void {
  const mode = options.mode ?? 'hybrid';
  const base = structuredClone(DEFAULT_PROVIDER_SETTINGS);
  t.instance.store.saveSettings({
    ...base,
    mode,
    llm: {
      ...base.llm,
      enabled: options.llm ?? true,
      baseUrl: mock.url,
      apiKey: 'sk-test',
      model: 'mock-model',
    },
    image: {
      ...base.image,
      enabled: options.image ?? false,
      baseUrl: mock.url,
      apiKey: 'sk-test',
      model: 'mock-image',
    },
  });
}

function seedMinimalProject(t: TestApp, title: string): {
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
} {
  const store = t.instance.store;
  const { project, episode } = store.createProject(
    {
      title,
      logline: '林夏在订婚宴上发现背叛，当众反击。',
      genre: '都市复仇',
      visualStyle: '电影感都市',
      aspectRatio: '9:16',
    },
    '测试导演',
  );
  const scene = store.createScene(
    episode.id,
    {
      orderIndex: 0,
      heading: '内景 · 酒店宴会厅 · 夜',
      location: '酒店宴会厅',
      timeOfDay: '夜',
      action: '林夏端着香槟走上台，发现未婚夫与闺蜜的亲密照片。',
      dialogueLines: [{ speaker: '林夏', emotion: '震惊', text: '你们什么时候开始的？' }],
      hookTag: null,
      notes: '',
    },
    '测试编剧',
  );
  const shot = store.createShot(
    episode.id,
    {
      sceneId: scene.id,
      title: '宴会厅开场',
      shotSize: 'WS',
      cameraMove: 'push_in',
      durationSec: 4,
      transition: 'cut',
      visualPrompt: '宴会厅全景，林夏走上舞台',
      negativePrompt: '',
      dialogue: '',
      speakerAssetId: null,
      emotion: '震惊',
      boundAssetIds: [],
      wardrobeId: null,
      orderIndex: 0,
      status: 'draft',
    },
    '测试分镜',
  );
  return {
    projectId: project.id,
    episodeId: episode.id,
    sceneId: scene.id,
    shotId: shot.id,
  };
}

async function connectProjectWs(t: TestApp, projectId: string, suffix: string): Promise<TestWsClient> {
  const client = await connectWs(t.wsUrl, {
    projectId,
    name: `测试导演-${suffix}`,
    role: 'director',
    clientId: `fix-test-${suffix}`,
  });
  await client.waitFor((msg) => msg.type === 'presence:state', { timeout: 5000 });
  return client;
}

function waitForProjectEvent(
  client: TestWsClient,
  eventType: string,
  predicate: (payload: Record<string, any>) => boolean = () => true,
): Promise<Record<string, any>> {
  return client.waitFor(
    (msg) =>
      msg.type === 'project:event' &&
      msg.payload?.eventType === eventType &&
      predicate(msg.payload?.payload ?? {}),
    { timeout: 8000 },
  );
}

async function generateLocalOutline(
  t: TestApp,
  headers: Record<string, string>,
  targetEpisodes = 2,
): Promise<{ projectId: string; project: Record<string, any>; revision: number }> {
  const created = await api<any>(t.baseUrl, 'POST', '/api/projects', {
    headers,
    body: {
      title: `大纲项目-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      logline: '被背叛的女主在订婚宴当众反击',
      genre: '都市复仇',
      visualStyle: '电影感都市',
      aspectRatio: '9:16',
    },
  });
  expect(created.status).toBe(201);
  const projectId = created.body.project.id as string;
  const outlineRes = await api<any>(
    t.baseUrl,
    'POST',
    `/api/projects/${projectId}/ai/generate-outline`,
    {
      headers,
      body: {
        sourceText: [
          '林夏在婚纱店试衣时，意外发现未婚夫周沉与闺蜜苏蔓的亲密照片。',
          '她强忍泪水，决定在三天后的订婚宴上公开真相。',
          '宴会厅里，周沉正要致辞，林夏走上舞台，把照片投在大屏幕上。',
          '苏蔓慌乱阻止，林夏却拿出股权转让协议，宣布自己才是公司最大股东。',
        ].join('\n'),
        targetEpisodes,
        genre: '都市复仇',
      },
    },
  );
  expect(outlineRes.status).toBe(200);
  return {
    projectId,
    project: outlineRes.body.project,
    revision: outlineRes.body.revision as number,
  };
}

describe('Issue #7 crew/story/schema fixes', () => {
  let t: TestApp;
  let mock: MockAiServer;

  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
    mock = await startMockAiServer();
  }, 60_000);

  afterAll(async () => {
    await mock?.close();
    await t?.cleanup();
  });

  beforeEach(() => {
    resetSettings(t);
    mock.resetCounters();
  });

  it('adds 5 shots via agent crew without failing on invalid MCU shot size', async () => {
    const seeded = seedMinimalProject(t, 'Agent Crew MCU 回归');
    const store = t.instance.store;
    const before = store.listShotsByEpisode(seeded.episodeId).length;

    const response = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/agent-crew/run`,
      {
        headers: actorHeaders('执行导演'),
        body: {
          instruction: '加5个新镜头',
          episodeId: seeded.episodeId,
          applyImmediately: true,
        },
      },
    );
    expect(response.status).toBe(200);
    expect(response.body.plan.engine).toBe('local_studio');
    expect(response.body.applied).toBeDefined();
    const createdOps = response.body.plan.operations.filter(
      (operation: any) => operation.op === 'create_shot',
    );
    expect(createdOps).toHaveLength(5);

    const shots = store.listShotsByEpisode(seeded.episodeId);
    expect(shots.length).toBe(before + 5);
    for (const shot of shots) {
      expect(SHOT_SIZE_VALUES).toContain(shot.shotSize);
    }
    const newShots = shots.filter((shot) => shot.title.includes('补拍镜头'));
    expect(newShots.map((shot) => shot.shotSize)).toEqual(['WS', 'MS', 'CU', 'ECU', 'OTS']);
  });

  it('keeps agent crew offline in local_studio mode even when LLM credentials remain', async () => {
    const seeded = seedMinimalProject(t, 'Agent Crew local_studio 回归');
    configureHybrid(t, mock, { mode: 'local_studio', llm: true });

    const response = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/agent-crew/run`,
      {
        headers: actorHeaders('总制片人'),
        body: {
          instruction: '把第1集节奏加快、加强开场钩子',
          episodeId: seeded.episodeId,
        },
      },
    );
    expect(response.status).toBe(200);
    expect(response.body.plan.engine).toBe('local_studio');
    expect(mock.getLlmCalls()).toBe(0);
  });

  it('broadcasts project:updated with a project revision matching the event envelope', async () => {
    const headers = actorHeaders('编剧');
    const outline = await generateLocalOutline(t, headers, 1);
    const project = t.instance.store.getProject(outline.projectId)!;
    const ws = await connectProjectWs(t, outline.projectId, 'crew-outline');
    try {
      const response = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${outline.projectId}/agent-crew/apply`,
        {
          headers,
          body: {
            episodeId: null,
            operations: [
              {
                op: 'update_outline',
                summary: '更新项目大纲',
                payload: { outline: project.outline },
              },
            ],
          },
        },
      );
      expect(response.status).toBe(200);
      expect(response.body.appliedCount).toBe(1);
      const event = await waitForProjectEvent(ws, 'project:updated');
      const envelopeRevision = event.payload.revision as number;
      expect(envelopeRevision).toBe(response.body.revision);
      expect(event.payload.payload.project.revision).toBe(envelopeRevision);
      expect(t.instance.store.getProject(outline.projectId)?.revision).toBe(envelopeRevision);
    } finally {
      await ws.close();
    }
  });

  it('preserves both concurrent generate-view results in asset.referenceViews', async () => {
    const seeded = seedMinimalProject(t, '并发 generate-view 回归');
    const store = t.instance.store;
    const asset = store.createAsset(
      seeded.projectId,
      {
        type: 'character',
        name: '林夏',
        summary: '女主',
        appearancePrompt: '黑色长直发，酒红色礼服',
        consistencySeed: 'seed-linxia',
        voiceProfile: '清冷坚定',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['女主'],
      },
      '美术指导',
    );
    // Remote hybrid image generation introduces an async await before persistence.
    configureHybrid(t, mock, { mode: 'hybrid', llm: false, image: true });
    const headers = actorHeaders('美术指导');

    const [closeupRes, sideRes] = await Promise.all([
      api<any>(t.baseUrl, 'POST', `/api/assets/${asset.id}/generate-view`, {
        headers,
        body: { kind: 'closeup' },
      }),
      api<any>(t.baseUrl, 'POST', `/api/assets/${asset.id}/generate-view`, {
        headers,
        body: { kind: 'side_90' },
      }),
    ]);
    expect(closeupRes.status).toBe(200);
    expect(sideRes.status).toBe(200);
    expect(closeupRes.body.engine).toBe('remote');
    expect(sideRes.body.engine).toBe('remote');
    expect(mock.getImageCalls()).toBe(2);

    const persisted = store.getAsset(asset.id)!;
    const kinds = (persisted.referenceViews ?? []).map((view) => view.kind).sort();
    expect(kinds).toEqual(['closeup', 'side_90']);
    const closeupView = persisted.referenceViews?.find((view) => view.kind === 'closeup');
    const sideView = persisted.referenceViews?.find((view) => view.kind === 'side_90');
    expect(closeupView?.imageUrl).toBe(closeupRes.body.imageUrl);
    expect(sideView?.imageUrl).toBe(sideRes.body.imageUrl);
  });

  it('normalizes top-level shots from a custom storyboard_director LLM prompt', async () => {
    configureHybrid(t, mock, { mode: 'hybrid', llm: true, image: false });
    mock.setLlmContent(
      JSON.stringify({
        assets: [],
        scenes: [
          {
            heading: '内景 · 客厅 · 夜',
            location: '客厅',
            timeOfDay: '夜',
            action: '林夏站在窗边等待。',
            dialogueLines: [{ speaker: '林夏', emotion: '冷静', text: '你终于来了。' }],
            notes: '',
          },
          {
            heading: '外景 · 街道 · 夜',
            location: '街道',
            timeOfDay: '夜',
            action: '周沉冒雨赶来。',
            dialogueLines: [{ speaker: '周沉', emotion: '慌乱', text: '听我解释。' }],
            notes: '',
          },
        ],
        shots: [
          {
            sceneIndex: 0,
            title: '顶层镜头A',
            shotSize: 'MS',
            cameraMove: 'push_in',
            durationSec: 3,
            transition: 'fade_in',
            emotion: '冷静',
          },
          {
            sceneIndex: 1,
            title: '顶层镜头B',
            shotSize: 'CU',
            cameraMove: 'static',
            durationSec: 2.5,
            transition: 'fade_out',
            emotion: '慌乱',
          },
        ],
      }),
    );
    const settings = t.instance.store.getSettings();
    const plan = await planBreakdown('第1场 客厅夜 林夏等待。第2场 街道夜 周沉赶来。', {
      settings,
      existingAssets: [],
    });
    expect(plan.engine).toBe('llm');
    expect(plan.scenes).toHaveLength(2);
    expect(plan.shots.map((shot) => shot.title)).toEqual(['顶层镜头A', '顶层镜头B']);
    expect(plan.shots.map((shot) => shot.sceneIndex)).toEqual([0, 1]);
    expect(plan.shots.map((shot) => shot.transition)).toEqual(['fade', 'fade']);
    for (const shot of plan.shots) {
      expect(TRANSITION_VALUES).toContain(shot.transition);
    }
    // Nested scene.shots remains supported.
    mock.setLlmContent(
      JSON.stringify({
        scenes: [
          {
            heading: '内景 · 客厅 · 夜',
            action: '林夏等待。',
            dialogueLines: [{ speaker: '林夏', emotion: '冷静', text: '你来了。' }],
            shots: [{ title: '嵌套镜头', shotSize: 'WS', transition: 'dissolve' }],
          },
        ],
        shots: [],
      }),
    );
    const nestedPlan = await planBreakdown('第1场 客厅夜 林夏等待。', {
      settings: t.instance.store.getSettings(),
      existingAssets: [],
    });
    expect(nestedPlan.engine).toBe('llm');
    expect(nestedPlan.shots.map((shot) => shot.title)).toEqual(['嵌套镜头']);
  });

  it('persists episode script when autoBreakdown is false and broadcasts episode events', async () => {
    const headers = actorHeaders('编剧');
    const outline = await generateLocalOutline(t, headers, 2);
    const store = t.instance.store;
    const ws = await connectProjectWs(t, outline.projectId, 'episode-script');
    try {
      // Episode 2 does not exist yet -> createEpisode + episode:created.
      const createdRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${outline.projectId}/ai/generate-episode-script`,
        { headers, body: { episodeNumber: 2, autoBreakdown: false } },
      );
      expect(createdRes.status).toBe(200);
      expect(createdRes.body.episodeNumber).toBe(2);
      expect(createdRes.body.title.length).toBeGreaterThan(0);
      expect(createdRes.body.scriptText.length).toBeGreaterThan(0);
      expect(createdRes.body.engine).toBe('local_studio');
      expect(createdRes.body.episode).toBeTruthy();
      expect(createdRes.body.episode.episodeNumber).toBe(2);
      expect(createdRes.body.revision).toBeGreaterThan(0);

      const createdEvent = await waitForProjectEvent(
        ws,
        'episode:created',
        (payload) => payload.episode?.id === createdRes.body.episode.id,
      );
      expect(createdEvent.payload.revision).toBe(createdRes.body.revision);

      const episodeId = createdRes.body.episode.id as string;
      const persistedAfterCreate = store.getEpisode(episodeId)!;
      expect(persistedAfterCreate.title).toBe(createdRes.body.title);
      expect(persistedAfterCreate.synopsis).toBe(createdRes.body.scriptText);
      expect(store.listEpisodes(outline.projectId).some((ep) => ep.id === episodeId)).toBe(true);

      // Same episodeNumber again -> updateEpisode + episode:updated, no duplicate row.
      const updatedRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${outline.projectId}/ai/generate-episode-script`,
        {
          headers,
          body: { episodeNumber: 2, autoBreakdown: false, customNotes: '加强结尾悬念' },
        },
      );
      expect(updatedRes.status).toBe(200);
      expect(updatedRes.body.episode.id).toBe(episodeId);
      expect(updatedRes.body.revision).toBeGreaterThan(createdRes.body.revision);
      const updatedEvent = await waitForProjectEvent(
        ws,
        'episode:updated',
        (payload) => payload.episode?.id === episodeId,
      );
      expect(updatedEvent.payload.revision).toBe(updatedRes.body.revision);
      const episodesWithNumberTwo = store
        .listEpisodes(outline.projectId)
        .filter((ep) => ep.episodeNumber === 2);
      expect(episodesWithNumberTwo).toHaveLength(1);
      expect(store.getEpisode(episodeId)?.synopsis).toBe(updatedRes.body.scriptText);

      // The default episode 1 already exists -> update path triggered for it too.
      const existingRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${outline.projectId}/ai/generate-episode-script`,
        { headers, body: { episodeNumber: 1, autoBreakdown: false } },
      );
      expect(existingRes.status).toBe(200);
      expect(existingRes.body.episode.episodeNumber).toBe(1);
      const updatedEpisodeOne = await waitForProjectEvent(
        ws,
        'episode:updated',
        (payload) => payload.episode?.id === existingRes.body.episode.id,
      );
      expect(updatedEpisodeOne.payload.revision).toBe(existingRes.body.revision);
    } finally {
      await ws.close();
    }
  });

  it('returns generate-outline project whose revision matches the event envelope', async () => {
    const created = await api<any>(t.baseUrl, 'POST', '/api/projects', {
      headers: actorHeaders('编剧'),
      body: {
        title: '大纲 revision 回归',
        logline: '女主复仇',
        genre: '都市复仇',
        visualStyle: '电影感都市',
        aspectRatio: '9:16',
      },
    });
    expect(created.status).toBe(201);
    const projectId = created.body.project.id as string;
    const ws = await connectProjectWs(t, projectId, 'outline-revision');
    try {
      const res = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${projectId}/ai/generate-outline`,
        {
          headers: actorHeaders('编剧'),
          body: {
            sourceText: '林夏在订婚宴上揭穿未婚夫与闺蜜的背叛，当众拿出股权协议反击。',
            targetEpisodes: 2,
          },
        },
      );
      expect(res.status).toBe(200);
      expect(res.body.revision).toBeGreaterThan(0);
      expect(res.body.project.revision).toBe(res.body.revision);
      const event = await waitForProjectEvent(
        ws,
        'project:updated',
        (payload) => payload.project?.id === projectId,
      );
      expect(event.payload.revision).toBe(res.body.revision);
      expect(event.payload.payload.project.revision).toBe(res.body.revision);
    } finally {
      await ws.close();
    }
  });

  it('evicts entity locks when breakdown replaces old scenes and shots', async () => {
    const seeded = seedMinimalProject(t, 'Breakdown 锁清理回归');
    const store = t.instance.store;
    const ws = await connectProjectWs(t, seeded.projectId, 'breakdown-locks');
    try {
      ws.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: seeded.shotId } });
      await ws.waitFor(
        (msg) =>
          msg.type === 'lock:result' &&
          msg.payload?.ok === true &&
          msg.payload?.entityId === seeded.shotId,
      );
      ws.send({ type: 'lock:acquire', payload: { entityType: 'scene', entityId: seeded.sceneId } });
      await ws.waitFor(
        (msg) =>
          msg.type === 'lock:result' &&
          msg.payload?.ok === true &&
          msg.payload?.entityId === seeded.sceneId,
      );
      expect(t.instance.hub.getEntityLock('shot', seeded.shotId)).toBeDefined();
      expect(t.instance.hub.getEntityLock('scene', seeded.sceneId)).toBeDefined();

      const res = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${seeded.projectId}/ai/breakdown?episodeId=${seeded.episodeId}`,
        {
          headers: actorHeaders('编剧'),
          body: {
            scriptText: [
              '第1场 内景 客厅 夜',
              '林夏站在窗边，手里攥着那张照片。',
              '林夏（冷静）：你终于来了。',
              '周沉（慌乱）：夏夏，你听我解释。',
            ].join('\n'),
            autoCreateAssets: false,
            autoCreateShots: true,
          },
        },
      );
      expect(res.status).toBe(200);
      expect(res.body.createdShots.length).toBeGreaterThan(0);
      expect(t.instance.hub.getEntityLock('shot', seeded.shotId)).toBeUndefined();
      expect(t.instance.hub.getEntityLock('scene', seeded.sceneId)).toBeUndefined();
      expect(store.listShotsByEpisode(seeded.episodeId).some((shot) => shot.id === seeded.shotId)).toBe(
        false,
      );
    } finally {
      await ws.close();
    }
  });

  it('evicts locks when generate-episode-script auto breakdown replaces episode content', async () => {
    const headers = actorHeaders('编剧');
    const outline = await generateLocalOutline(t, headers, 1);
    const store = t.instance.store;
    const episode = store.listEpisodes(outline.projectId)[0]!;
    const scene = store.createScene(
      episode.id,
      {
        orderIndex: 0,
        heading: '外景 · 旧街道 · 日',
        location: '旧街道',
        timeOfDay: '日',
        action: '旧内容',
        dialogueLines: [],
        hookTag: null,
        notes: '',
      },
      '测试编剧',
    );
    const shot = store.createShot(
      episode.id,
      {
        sceneId: scene.id,
        title: '旧镜头',
        shotSize: 'WS',
        cameraMove: 'static',
        durationSec: 3,
        transition: 'cut',
        visualPrompt: '旧镜头',
        negativePrompt: '',
        dialogue: '',
        speakerAssetId: null,
        emotion: '平静',
        boundAssetIds: [],
        wardrobeId: null,
        orderIndex: 0,
        status: 'draft',
      },
      '测试分镜',
    );
    const ws = await connectProjectWs(t, outline.projectId, 'episode-locks');
    try {
      ws.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: shot.id } });
      await ws.waitFor(
        (msg) => msg.type === 'lock:result' && msg.payload?.ok === true && msg.payload?.entityId === shot.id,
      );
      ws.send({ type: 'lock:acquire', payload: { entityType: 'scene', entityId: scene.id } });
      await ws.waitFor(
        (msg) => msg.type === 'lock:result' && msg.payload?.ok === true && msg.payload?.entityId === scene.id,
      );

      const res = await api<any>(
        t.baseUrl,
        'POST',
        `/api/projects/${outline.projectId}/ai/generate-episode-script`,
        { headers, body: { episodeNumber: 1, autoBreakdown: true } },
      );
      expect(res.status).toBe(200);
      expect(res.body.breakdown).toBeTruthy();
      expect(res.body.breakdown.engine).toBe('local_studio');
      expect(res.body.episode).toBeTruthy();
      expect(t.instance.hub.getEntityLock('shot', shot.id)).toBeUndefined();
      expect(t.instance.hub.getEntityLock('scene', scene.id)).toBeUndefined();
      expect(store.listShotsByEpisode(episode.id).some((item) => item.id === shot.id)).toBe(false);
    } finally {
      await ws.close();
    }
  });

  it('uses dataDir/tmp for benchmark uploads and cleans temp files on failure', async () => {
    const seeded = seedMinimalProject(t, 'Benchmark 上传清理回归');
    const form = new FormData();
    form.append('file', new Blob(['not a video']), 'invalid.txt');
    const res = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/benchmark/analyze`,
      {
        headers: actorHeaders('制片人'),
        body: form,
      },
    );
    expect(res.status).toBe(400);
    const tmpDir = path.join(t.dataDir, 'tmp');
    if (existsSync(tmpDir)) {
      const leftovers = readdirSync(tmpDir).filter((name) => name.endsWith('.upload'));
      expect(leftovers).toEqual([]);
    }
  });
});
