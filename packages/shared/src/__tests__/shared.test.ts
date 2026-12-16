import { describe, expect, it } from 'vitest';
import {
  COLLAB_COLORS,
  STUDIO_ROLES,
  aiBreakdownSchema,
  aiPolishScriptSchema,
  claimShotSchema,
  compileShotPrompt,
  createAssetSchema,
  createEpisodeSchema,
  createPinSchema,
  createProjectSchema,
  createSceneSchema,
  createShotSchema,
  dialogueLineSchema,
  formatSrtTimestamp,
  formatTimecode,
  generateFrameSchema,
  getStudioRoleMeta,
  parseClientWsMessage,
  parseServerWsMessage,
  providerSettingsInputSchema,
  reorderIdsSchema,
  roomPinSchema,
  updateAssetSchema,
  updateEpisodeSchema,
  updatePinSchema,
  updateProjectSchema,
  updateSceneSchema,
  updateShotSchema,
  verifyRoomPinSchema,
  wardrobeItemSchema,
  type Asset,
  type Project,
  type Shot,
} from '../index.js';

const project: Project = {
  id: 'proj_1',
  title: '霓虹回响',
  logline: '雨夜契约',
  genre: '都市悬疑',
  visualStyle: 'cyberpunk-neon-noir',
  aspectRatio: '9:16',
  revision: 3,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T01:00:00.000Z',
};

const shot: Shot = {
  id: 'shot_1',
  episodeId: 'ep_1',
  sceneId: 'scene_1',
  orderIndex: 0,
  title: '雨夜天台签约',
  shotSize: 'WS',
  cameraMove: 'pan_left',
  durationSec: 4.5,
  transition: 'cut',
  visualPrompt: 'Neon rain on a rooftop, heroine holding a glowing contract chip',
  negativePrompt: 'text errors, extra limbs',
  dialogue: '签下它，你就再也逃不掉了。',
  speakerAssetId: 'asset_lin',
  emotion: '冷峻压迫',
  boundAssetIds: ['asset_lin', 'asset_roof', 'asset_chip', 'asset_missing'],
  status: 'draft',
  version: 1,
  updatedBy: '编剧·小夏',
  updatedAt: '2026-01-01T01:00:00.000Z',
};

const assets: Asset[] = [
  {
    id: 'asset_lin',
    projectId: 'proj_1',
    type: 'character',
    name: '林晚',
    summary: '冷艳的女律师',
    appearancePrompt: '25-year-old East Asian woman, sharp bob hair, black trench coat',
    consistencySeed: 'seed-lin-01',
    voiceProfile: 'zh-CN-XiaoxiaoNeural',
    referenceImageUrl: '/media/lin.png',
    wardrobes: [
      { id: 'w1', name: '雨夜风衣', description: '黑色长款风衣' },
      { id: 'w2', name: '律所套装', description: '深灰西装' },
    ],
    tags: ['女主', '律师'],
    updatedBy: '美术·阿林',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'asset_roof',
    projectId: 'proj_1',
    type: 'scene',
    name: '雨夜霓虹天台',
    summary: '赛博都市天台',
    appearancePrompt: 'wet rooftop, cyan and orange neon signage, heavy rain',
    consistencySeed: 'seed-roof-02',
    voiceProfile: '',
    referenceImageUrl: '',
    wardrobes: [],
    tags: ['天台'],
    updatedBy: '美术·阿林',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'asset_chip',
    projectId: 'proj_1',
    type: 'prop',
    name: '契约芯片',
    summary: '发光的存储芯片',
    appearancePrompt: 'translucent crystalline data chip with orange light',
    consistencySeed: 'seed-chip-03',
    voiceProfile: '',
    referenceImageUrl: '/media/chip.png',
    wardrobes: [],
    tags: ['关键道具'],
    updatedBy: '美术·阿林',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'asset_unbound',
    projectId: 'proj_1',
    type: 'prop',
    name: '无关道具',
    summary: '',
    appearancePrompt: 'should not appear',
    consistencySeed: 'seed-unbound',
    voiceProfile: '',
    referenceImageUrl: '',
    wardrobes: [],
    tags: [],
    updatedBy: '美术·阿林',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

describe('constants & metadata', () => {
  it('exposes all five studio roles with Chinese/English labels and badge colors', () => {
    expect(STUDIO_ROLES).toHaveLength(5);
    expect(STUDIO_ROLES.map((r) => r.role)).toEqual([
      'director',
      'writer',
      'artist',
      'storyboard',
      'editor',
    ]);
    for (const role of STUDIO_ROLES) {
      expect(role.label.length).toBeGreaterThan(0);
      expect(role.labelEn.length).toBeGreaterThan(0);
      expect(role.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(getStudioRoleMeta('artist').label).toBe('美术');
  });

  it('has 8 unique dark-theme-friendly collaborator colors', () => {
    expect(COLLAB_COLORS).toHaveLength(8);
    expect(new Set(COLLAB_COLORS).size).toBe(8);
    for (const color of COLLAB_COLORS) {
      expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});

describe('timecode & SRT formatting', () => {
  it('formats MM:SS.cc timecodes', () => {
    expect(formatTimecode(0)).toBe('00:00.00');
    expect(formatTimecode(5.5)).toBe('00:05.50');
    expect(formatTimecode(65.42)).toBe('01:05.42');
    expect(formatTimecode(3599.99)).toBe('59:59.99');
    expect(formatTimecode(59.999)).toBe('01:00.00');
  });

  it('clamps negative and invalid timecodes to zero', () => {
    expect(formatTimecode(-3)).toBe('00:00.00');
    expect(formatTimecode(Number.NaN)).toBe('00:00.00');
    expect(formatTimecode(Number.POSITIVE_INFINITY)).toBe('00:00.00');
  });

  it('formats HH:MM:SS,mmm SRT timestamps', () => {
    expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
    expect(formatSrtTimestamp(2.5)).toBe('00:00:02,500');
    expect(formatSrtTimestamp(65.42)).toBe('00:01:05,420');
    expect(formatSrtTimestamp(3661.5)).toBe('01:01:01,500');
    expect(formatSrtTimestamp(-10)).toBe('00:00:00,000');
  });
});

describe('compileShotPrompt', () => {
  it('weaves style, ratio, shot language and all bound anchors into structured prompt', () => {
    const result = compileShotPrompt({ project, shot, boundAssets: assets });

    expect(result.fullPrompt).toContain('霓虹回响');
    expect(result.fullPrompt).toContain('cyberpunk-neon-noir');
    expect(result.fullPrompt).toContain('9:16');
    expect(result.fullPrompt).toContain('WS');
    expect(result.fullPrompt).toContain('pan_left');
    expect(result.fullPrompt).toContain(shot.visualPrompt);
    expect(result.fullPrompt).toContain('@林晚');
    expect(result.fullPrompt).toContain('sharp bob hair');
    expect(result.fullPrompt).toContain('consistencySeed=seed-lin-01');
    expect(result.fullPrompt).toContain('@雨夜霓虹天台');
    expect(result.fullPrompt).toContain('cyan and orange neon signage');
    expect(result.fullPrompt).toContain('@契约芯片');
    expect(result.fullPrompt).toContain('translucent crystalline data chip');
    expect(result.fullPrompt).toContain('referenceImage=locked');
    expect(result.fullPrompt).not.toContain('无关道具');
    expect(result.fullPrompt).toContain('SPEAKER: @林晚');

    expect(result.anchorAssets.map((a) => a.token)).toEqual([
      '@林晚',
      '@雨夜霓虹天台',
      '@契约芯片',
    ]);
    expect(result.anchorAssets[0]).toMatchObject({
      id: 'asset_lin',
      type: 'character',
      hasReferenceImage: true,
      consistencySeed: 'seed-lin-01',
    });

    expect(result.negativePrompt).toContain('text errors');
    expect(result.negativePrompt).toContain('extra limbs');
    expect(result.negativePrompt).toContain('low quality');
    expect(result.negativePrompt).toContain('landscape framing');
    // deduplication
    expect(result.negativePrompt.toLowerCase().split('low quality').length - 1).toBe(1);

    expect(result.continuityNotes.some((n) => n.includes('seed-lin-01'))).toBe(true);
    expect(result.continuityNotes.some((n) => n.includes('wardrobe'))).toBe(true);
    expect(result.continuityNotes.some((n) => n.includes('asset_missing'))).toBe(true);
    expect(result.continuityNotes.some((n) => n.includes('reference image'))).toBe(true);
  });

  it('handles shots without bound assets and with empty visualPrompt', () => {
    const emptyShot: Shot = {
      ...shot,
      visualPrompt: '',
      negativePrompt: '',
      dialogue: '',
      speakerAssetId: undefined,
      boundAssetIds: [],
      shotSize: 'CU',
      cameraMove: 'push_in',
    };
    const result = compileShotPrompt({ project, shot: emptyShot, boundAssets: [] });

    expect(result.anchorAssets).toEqual([]);
    expect(result.fullPrompt).toContain('CU');
    expect(result.fullPrompt).toContain('push_in');
    expect(result.fullPrompt).toContain(emptyShot.title);
    expect(result.negativePrompt).toContain('low quality');
    expect(result.continuityNotes.some((n) => n.includes('No bound assets'))).toBe(true);
    expect(result.continuityNotes.some((n) => n.includes('visualPrompt was empty'))).toBe(true);
  });

  it('warns when the speaker asset is not bound and derives anchors from boundAssets if ids are empty', () => {
    const result = compileShotPrompt({
      project: { ...project, aspectRatio: '16:9' },
      shot: { ...shot, boundAssetIds: [], speakerAssetId: 'asset_chip' },
      boundAssets: assets,
    });
    expect(result.anchorAssets).toHaveLength(4);
    expect(result.continuityNotes.some((n) => n.includes('Speaker @契约芯片'))).toBe(true);
    expect(result.negativePrompt).toContain('vertical framing');
  });
});

describe('Zod request schemas', () => {
  it('validates project create/update payloads', () => {
    const parsed = createProjectSchema.parse({ title: '  新剧  ' });
    expect(parsed.title).toBe('新剧');
    expect(parsed.aspectRatio).toBe('9:16');
    expect(parsed.visualStyle.length).toBeGreaterThan(0);

    expect(createProjectSchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(createProjectSchema.safeParse({ title: 'x', aspectRatio: '1:1' }).success).toBe(false);
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
    expect(updateProjectSchema.safeParse({ title: '改名' }).success).toBe(true);
    expect(updateProjectSchema.safeParse({ aspectRatio: '3:4' }).success).toBe(true);
  });

  it('validates episode payloads and bgmVolume bounds', () => {
    const parsed = createEpisodeSchema.parse({ title: '第01集' });
    expect(parsed.bgmVolume).toBe(0.8);
    expect(createEpisodeSchema.safeParse({ title: 'x', bgmVolume: 1.5 }).success).toBe(false);
    expect(createEpisodeSchema.safeParse({ title: 'x', bgmVolume: -0.1 }).success).toBe(false);
    expect(updateEpisodeSchema.safeParse({}).success).toBe(false);
    expect(updateEpisodeSchema.safeParse({ bgmVolume: 0.3 }).success).toBe(true);
  });

  it('validates scene & dialogue schemas', () => {
    const line = dialogueLineSchema.parse({ speaker: '林晚', text: '签下它。' });
    expect(line.emotion).toBe('平静');
    expect(dialogueLineSchema.safeParse({ speaker: '', text: 'x' }).success).toBe(false);
    expect(dialogueLineSchema.safeParse({ speaker: 'a', text: '' }).success).toBe(false);

    const scene = createSceneSchema.parse({
      heading: '内景 · 天台 · 夜',
      dialogueLines: [{ speaker: '林晚', text: '你来了。' }],
    });
    expect(scene.dialogueLines).toHaveLength(1);
    expect(scene.notes).toBe('');
    expect(createSceneSchema.safeParse({ heading: '' }).success).toBe(false);
    expect(updateSceneSchema.safeParse({ hookTag: '黄金3秒钩子' }).success).toBe(true);
    expect(updateSceneSchema.safeParse({ hookTag: null }).success).toBe(true);
    expect(updateSceneSchema.safeParse({}).success).toBe(false);
  });

  it('validates reorder ids uniqueness', () => {
    expect(reorderIdsSchema.safeParse({ ids: ['a', 'b', 'c'] }).success).toBe(true);
    expect(reorderIdsSchema.safeParse({ ids: ['a', 'a'] }).success).toBe(false);
    expect(reorderIdsSchema.safeParse({ ids: [] }).success).toBe(false);
  });

  it('validates asset & wardrobe schemas', () => {
    expect(wardrobeItemSchema.safeParse({ name: '风衣' }).success).toBe(true);
    expect(wardrobeItemSchema.safeParse({ name: '' }).success).toBe(false);

    const asset = createAssetSchema.parse({ type: 'character', name: '林晚' });
    expect(asset.tags).toEqual([]);
    expect(asset.wardrobes).toEqual([]);
    expect(createAssetSchema.safeParse({ type: 'vehicle', name: '车' }).success).toBe(false);
    expect(createAssetSchema.safeParse({ type: 'prop', name: '' }).success).toBe(false);
    expect(
      updateAssetSchema.safeParse({ wardrobes: [{ name: '雨夜风衣', description: '黑色' }] })
        .success,
    ).toBe(true);
    expect(updateAssetSchema.safeParse({}).success).toBe(false);
  });

  it('validates shot schemas, claim and frame generation', () => {
    const shotInput = createShotSchema.parse({ title: '雨夜天台' });
    expect(shotInput.shotSize).toBe('MS');
    expect(shotInput.cameraMove).toBe('static');
    expect(shotInput.durationSec).toBe(4);
    expect(shotInput.status).toBe('draft');

    expect(createShotSchema.safeParse({ title: 'x', durationSec: 0.1 }).success).toBe(false);
    expect(createShotSchema.safeParse({ title: 'x', durationSec: 121 }).success).toBe(false);
    expect(createShotSchema.safeParse({ title: 'x', shotSize: 'XL' }).success).toBe(false);
    expect(createShotSchema.safeParse({ title: 'x', cameraMove: 'zoom' }).success).toBe(false);

    expect(updateShotSchema.safeParse({ status: 'review' }).success).toBe(true);
    expect(updateShotSchema.safeParse({ speakerAssetId: null }).success).toBe(true);
    expect(updateShotSchema.safeParse({ status: 'bogus' }).success).toBe(false);
    expect(updateShotSchema.safeParse({}).success).toBe(false);

    expect(
      claimShotSchema.safeParse({ assigneeName: '阿林', assigneeRole: 'artist' }).success,
    ).toBe(true);
    expect(claimShotSchema.safeParse({ assigneeName: '', assigneeRole: 'artist' }).success).toBe(
      false,
    );
    expect(claimShotSchema.safeParse({ assigneeName: '阿林', assigneeRole: 'producer' }).success).toBe(
      false,
    );

    expect(generateFrameSchema.parse({}).frame).toBe('start');
    expect(generateFrameSchema.safeParse({ frame: 'end' }).success).toBe(true);
    expect(generateFrameSchema.safeParse({ frame: 'middle' }).success).toBe(false);
  });

  it('validates pin schemas with percentage bounds', () => {
    expect(
      createPinSchema.safeParse({ xPercent: 25, yPercent: 75, content: '眼神再冷一点' }).success,
    ).toBe(true);
    expect(createPinSchema.safeParse({ xPercent: 101, yPercent: 50, content: 'x' }).success).toBe(
      false,
    );
    expect(createPinSchema.safeParse({ xPercent: 50, yPercent: -1, content: 'x' }).success).toBe(
      false,
    );
    expect(createPinSchema.safeParse({ xPercent: 50, yPercent: 50, content: '  ' }).success).toBe(
      false,
    );
    expect(updatePinSchema.safeParse({ resolved: true }).success).toBe(true);
    expect(updatePinSchema.safeParse({}).success).toBe(false);
  });

  it('validates AI breakdown and polish schemas', () => {
    const breakdown = aiBreakdownSchema.parse({ scriptText: '第一场 雨夜天台…' });
    expect(breakdown.autoCreateAssets).toBe(true);
    expect(breakdown.autoCreateShots).toBe(true);
    expect(aiBreakdownSchema.safeParse({ scriptText: '   ' }).success).toBe(false);
    expect(aiPolishScriptSchema.safeParse({ text: '台词润色' }).success).toBe(true);
    expect(aiPolishScriptSchema.safeParse({ text: '' }).success).toBe(false);
  });

  it('validates room PIN schema', () => {
    expect(roomPinSchema.safeParse({ pin: '1234' }).success).toBe(true);
    expect(roomPinSchema.safeParse({ pin: '12345678' }).success).toBe(true);
    expect(roomPinSchema.safeParse({ pin: null }).success).toBe(true);
    expect(roomPinSchema.safeParse({ pin: '123' }).success).toBe(false);
    expect(roomPinSchema.safeParse({ pin: '123456789' }).success).toBe(false);
    expect(roomPinSchema.safeParse({ pin: '12ab' }).success).toBe(false);
    expect(verifyRoomPinSchema.safeParse({ pin: '0000' }).success).toBe(true);
  });

  it('validates provider settings input with defaults', () => {
    const parsed = providerSettingsInputSchema.parse({
      llm: { baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat' },
      image: {},
      video: {},
      tts: { defaultVoice: 'zh-CN-XiaoxiaoNeural' },
    });
    expect(parsed.mode).toBe('local_studio');
    expect(parsed.llm.enabled).toBe(false);
    expect(parsed.llm.apiKey).toBe('sk-test');
    expect(parsed.tts.defaultVoice).toBe('zh-CN-XiaoxiaoNeural');

    expect(providerSettingsInputSchema.safeParse({}).success).toBe(false);
    expect(providerSettingsInputSchema.safeParse({ mode: 'cloud', llm: {}, image: {}, video: {}, tts: {} }).success).toBe(false);
  });
});

describe('WebSocket protocol parsers', () => {
  const baseJoin = {
    type: 'presence:join',
    payload: {
      clientId: 'client_1',
      projectId: 'proj_1',
      name: '导演·老王',
      role: 'director',
      color: '#F97316',
      activeTab: 'storyboard',
      activeEpisodeId: 'ep_1',
    },
  };

  it('parses every valid client message type', () => {
    const messages = [
      baseJoin,
      {
        type: 'presence:update',
        payload: {
          activeTab: 'script',
          activeEpisodeId: null,
          activeEntityType: 'scene',
          activeEntityId: 'scene_1',
        },
      },
      {
        type: 'lock:acquire',
        payload: { entityType: 'shot', entityId: 'shot_1', force: true },
      },
      { type: 'lock:release', payload: { entityType: 'shot', entityId: 'shot_1' } },
      { type: 'chat:send', payload: { content: '这条镜头过了', shotRefId: 'shot_1' } },
      { type: 'sync:ping', payload: { ts: 1730000000000 } },
    ];
    for (const message of messages) {
      const parsed = parseClientWsMessage(message);
      expect(parsed).not.toBeNull();
      expect(parsed?.type).toBe(message.type);
    }
  });

  it('parses JSON string and Uint8Array client payloads', () => {
    const parsedString = parseClientWsMessage(JSON.stringify(baseJoin));
    expect(parsedString?.type).toBe('presence:join');

    const bytes = new TextEncoder().encode(JSON.stringify({ type: 'sync:ping', payload: { ts: 1 } }));
    const parsedBytes = parseClientWsMessage(bytes);
    expect(parsedBytes).toEqual({ type: 'sync:ping', payload: { ts: 1 } });
  });

  it('returns null for invalid client messages', () => {
    expect(parseClientWsMessage('{not-json')).toBeNull();
    expect(parseClientWsMessage(null)).toBeNull();
    expect(parseClientWsMessage({ type: 'unknown', payload: {} })).toBeNull();
    expect(parseClientWsMessage({ ...baseJoin, payload: { ...baseJoin.payload, role: 'actor' } })).toBeNull();
    expect(parseClientWsMessage({ type: 'chat:send', payload: { content: '   ' } })).toBeNull();
    expect(parseClientWsMessage({ type: 'sync:ping', payload: { ts: 'now' } })).toBeNull();
    expect(
      parseClientWsMessage({ type: 'lock:acquire', payload: { entityType: 'episode', entityId: 'e' } }),
    ).toBeNull();
  });

  const peer = {
    clientId: 'client_1',
    projectId: 'proj_1',
    name: '美术·阿林',
    role: 'artist',
    color: '#A78BFA',
    activeTab: 'storyboard',
    activeEpisodeId: 'ep_1',
    activeEntityType: 'shot',
    activeEntityId: 'shot_1',
    ip: '192.168.1.23',
    joinedAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: '2026-01-01T00:00:05.000Z',
  };

  const lock = {
    entityType: 'shot',
    entityId: 'shot_1',
    clientId: 'client_1',
    holderName: '美术·阿林',
    holderRole: 'artist',
    holderColor: '#A78BFA',
    acquiredAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2026-01-01T00:00:30.000Z',
  };

  const actor = { clientId: 'client_1', name: '美术·阿林', role: 'artist', color: '#A78BFA' };

  it('parses every valid server message type', () => {
    const messages = [
      {
        type: 'presence:state',
        payload: { peers: [peer], locks: [lock], serverRevision: 7 },
      },
      {
        type: 'lock:result',
        payload: { ok: false, entityType: 'shot', entityId: 'shot_1', holder: lock },
      },
      {
        type: 'lock:result',
        payload: { ok: true, entityType: 'shot', entityId: 'shot_1' },
      },
      {
        type: 'project:event',
        payload: {
          revision: 8,
          eventType: 'shot:updated',
          actor,
          payload: { shotId: 'shot_1' },
          timestamp: '2026-01-01T00:00:06.000Z',
        },
      },
      {
        type: 'chat:message',
        payload: {
          message: {
            id: 'chat_1',
            projectId: 'proj_1',
            actorName: '美术·阿林',
            actorRole: 'artist',
            actorColor: '#A78BFA',
            content: '已更新分镜',
            shotRefId: 'shot_1',
            createdAt: '2026-01-01T00:00:07.000Z',
          },
        },
      },
      {
        type: 'render:progress',
        payload: {
          job: {
            id: 'job_1',
            projectId: 'proj_1',
            episodeId: 'ep_1',
            type: 'episode_mp4',
            status: 'running',
            progress: 42,
            stage: 'concat',
            createdAt: '2026-01-01T00:00:08.000Z',
            updatedAt: '2026-01-01T00:00:09.000Z',
          },
        },
      },
      { type: 'sync:pong', payload: { ts: 1730000000000, serverTs: 1730000000005 } },
    ];
    for (const message of messages) {
      const parsed = parseServerWsMessage(message);
      expect(parsed).not.toBeNull();
      expect(parsed?.type).toBe(message.type);
    }
  });

  it('accepts all project:event event types listed in the architecture', () => {
    const eventTypes = [
      'project:updated',
      'episode:created',
      'episode:updated',
      'episode:deleted',
      'scene:created',
      'scene:updated',
      'scene:deleted',
      'scene:reordered',
      'asset:created',
      'asset:updated',
      'asset:deleted',
      'shot:created',
      'shot:updated',
      'shot:deleted',
      'shot:reordered',
      'pin:created',
      'pin:updated',
      'pin:deleted',
      'breakdown:applied',
      'activity:created',
    ];
    for (const eventType of eventTypes) {
      const result = parseServerWsMessage({
        type: 'project:event',
        payload: {
          revision: 1,
          eventType,
          actor,
          payload: {},
          timestamp: '2026-01-01T00:00:00.000Z',
        },
      });
      expect(result).not.toBeNull();
    }
  });

  it('returns null for invalid server messages', () => {
    expect(parseServerWsMessage('oops')).toBeNull();
    expect(parseServerWsMessage({ type: 'presence:state', payload: { peers: [] } })).toBeNull();
    expect(
      parseServerWsMessage({
        type: 'project:event',
        payload: {
          revision: 1,
          eventType: 'shot:exploded',
          actor,
          payload: {},
          timestamp: '2026-01-01T00:00:00.000Z',
        },
      }),
    ).toBeNull();
    expect(parseServerWsMessage({ type: 'sync:pong', payload: { ts: 1 } })).toBeNull();
    expect(
      parseClientWsMessage({
        type: 'presence:join',
        payload: { ...baseJoin.payload, activeTab: 'settings' },
      }),
    ).toBeNull();
  });
});
