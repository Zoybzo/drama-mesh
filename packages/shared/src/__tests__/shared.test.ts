import { describe, expect, it } from 'vitest';
import {
  AUDIO_OVERFLOW_POLICY_VALUES,
  BATCH_SHOT_TARGET_VALUES,
  COLLAB_COLORS,
  EXPORT_FPS_VALUES,
  EXPORT_RESOLUTION_VALUES,
  RENDER_JOB_TYPE_VALUES,
  SHOT_MEDIA_KIND_VALUES,
  STUDIO_ROLES,
  TRANSITIONS,
  TRANSITION_VALUES,
  VIDEO_ASYNC_MODE_VALUES,
  aiBreakdownSchema,
  aiPolishScriptSchema,
  audioOverflowPolicySchema,
  batchGenerateAssetsSchema,
  batchGenerateShotsSchema,
  batchShotTargetSchema,
  claimShotSchema,
  compileShotPrompt,
  createAssetSchema,
  createEpisodeSchema,
  createPinSchema,
  createProjectSchema,
  createSceneSchema,
  createShotSchema,
  dialogueLineSchema,
  exportFpsSchema,
  exportMp4Schema,
  exportResolutionSchema,
  formatSrtTimestamp,
  formatTimecode,
  generateFrameSchema,
  getStudioRoleMeta,
  parseClientWsMessage,
  parseServerWsMessage,
  presenceJoinMessageSchema,
  providerSettingsInputSchema,
  reorderIdsSchema,
  roomPinSchema,
  selectShotTakeSchema,
  shotMediaKindSchema,
  updateAssetSchema,
  updateEpisodeSchema,
  updatePinSchema,
  updateProjectSchema,
  updateSceneSchema,
  updateShotSchema,
  verifyRoomPinSchema,
  videoAsyncModeSchema,
  videoProviderInputSchema,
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


describe('Wave 1 domain contracts & schemas', () => {
  it('exports expanded render job types and new enum constants with metadata', () => {
    expect(RENDER_JOB_TYPE_VALUES).toEqual([
      'episode_mp4',
      'shot_video',
      'batch_frames',
      'batch_videos',
      'batch_audio',
      'batch_assets',
    ]);
    expect(SHOT_MEDIA_KIND_VALUES).toEqual(['start_frame', 'end_frame', 'video', 'audio']);
    expect(EXPORT_RESOLUTION_VALUES).toEqual(['720p', '1080p']);
    expect(EXPORT_FPS_VALUES).toEqual([25, 30]);
    expect(AUDIO_OVERFLOW_POLICY_VALUES).toEqual(['extend', 'trim']);
    expect(TRANSITION_VALUES).toEqual([
      'cut',
      'fade',
      'dissolve',
      'wipe',
      'whip_pan',
      'match_cut',
      'zoom',
    ]);
    expect(VIDEO_ASYNC_MODE_VALUES).toEqual(['auto', 'sync', 'async']);
    expect(BATCH_SHOT_TARGET_VALUES).toEqual(['start_frame', 'end_frame', 'video', 'audio']);

    expect(TRANSITIONS).toHaveLength(TRANSITION_VALUES.length);
    for (const transition of TRANSITION_VALUES) {
      const meta = TRANSITIONS.find((item) => item.value === transition);
      expect(meta).toBeDefined();
      expect(meta?.label.length).toBeGreaterThan(0);
      expect(meta?.labelEn.length).toBeGreaterThan(0);
    }
    for (const kind of SHOT_MEDIA_KIND_VALUES) {
      expect(shotMediaKindSchema.safeParse(kind).success).toBe(true);
    }
    expect(shotMediaKindSchema.safeParse('frame').success).toBe(false);
  });

  it('validates export, batch generation and take selection schemas', () => {
    const defaults = exportMp4Schema.parse({});
    expect(defaults).toEqual({
      resolution: '1080p',
      fps: 30,
      burnSubtitles: true,
      includeBgm: true,
      bgmDucking: true,
      audioOverflow: 'extend',
    });
    expect(
      exportMp4Schema.parse({
        resolution: '720p',
        fps: 25,
        burnSubtitles: false,
        includeBgm: false,
        bgmDucking: false,
        audioOverflow: 'trim',
      }),
    ).toEqual({
      resolution: '720p',
      fps: 25,
      burnSubtitles: false,
      includeBgm: false,
      bgmDucking: false,
      audioOverflow: 'trim',
    });
    expect(exportResolutionSchema.safeParse('4k').success).toBe(false);
    expect(exportFpsSchema.safeParse(24).success).toBe(false);
    expect(exportFpsSchema.safeParse(60).success).toBe(false);
    expect(exportFpsSchema.safeParse('30').success).toBe(false);
    expect(audioOverflowPolicySchema.safeParse('loop').success).toBe(false);
    expect(videoAsyncModeSchema.safeParse('websocket').success).toBe(false);
    expect(batchShotTargetSchema.safeParse('wardrobe').success).toBe(false);

    const shotsDefaults = batchGenerateShotsSchema.parse({ target: 'video' });
    expect(shotsDefaults).toEqual({ target: 'video', onlyMissing: true });
    expect(
      batchGenerateShotsSchema.safeParse({ target: 'start_frame', shotIds: ['shot_1'], onlyMissing: false })
        .success,
    ).toBe(true);
    expect(batchGenerateShotsSchema.safeParse({ target: 'video', shotIds: [''] }).success).toBe(false);
    expect(
      batchGenerateShotsSchema.safeParse({
        target: 'video',
        shotIds: Array.from({ length: 201 }, (_, index) => `shot_${index}`),
      }).success,
    ).toBe(false);
    expect(batchGenerateShotsSchema.safeParse({}).success).toBe(false);

    expect(batchGenerateAssetsSchema.parse({ assetIds: ['asset_1'] })).toEqual({
      assetIds: ['asset_1'],
      onlyMissing: true,
    });
    expect(
      batchGenerateAssetsSchema.safeParse({
        assetIds: Array.from({ length: 201 }, (_, index) => `asset_${index}`),
      }).success,
    ).toBe(false);

    expect(selectShotTakeSchema.parse({ kind: 'video', takeId: 'take_1' })).toEqual({
      kind: 'video',
      takeId: 'take_1',
    });
    expect(selectShotTakeSchema.safeParse({ kind: 'audio', takeId: 'take_2' }).success).toBe(true);
    expect(selectShotTakeSchema.safeParse({ kind: 'start_frame', takeId: '   ' }).success).toBe(false);
    expect(selectShotTakeSchema.safeParse({ kind: 'frame', takeId: 'take_1' }).success).toBe(false);
  });

  it('supports BGM, wardrobe and provider async fields in schemas', () => {
    const episode = createEpisodeSchema.parse({
      title: '第1集',
      bgmUrl: '/media/bgm.mp3',
      bgmName: '雨夜主题',
    });
    expect(episode.bgmUrl).toBe('/media/bgm.mp3');
    expect(episode.bgmName).toBe('雨夜主题');
    expect(updateEpisodeSchema.safeParse({ bgmUrl: null }).success).toBe(true);
    expect(updateEpisodeSchema.safeParse({ bgmName: '新主题' }).success).toBe(true);
    const bareEpisode = createEpisodeSchema.parse({ title: '第2集' });
    expect(bareEpisode.bgmUrl).toBeUndefined();
    expect(bareEpisode.bgmName).toBeUndefined();
    expect(createEpisodeSchema.safeParse({ title: 'x', bgmName: 123 }).success).toBe(false);

    const parsedShot = createShotSchema.parse({ title: '特写', wardrobeId: 'w1' });
    expect(parsedShot.wardrobeId).toBe('w1');
    expect(updateShotSchema.safeParse({ wardrobeId: null }).success).toBe(true);

    const endpoint = videoProviderInputSchema.parse({
      baseUrl: ' https://video.example/v1 ',
      pollPath: ' /tasks/{id} ',
      asyncMode: 'async',
      clearApiKey: true,
    });
    expect(endpoint.baseUrl).toBe('https://video.example/v1');
    expect(endpoint.pollPath).toBe('/tasks/{id}');
    expect(endpoint.asyncMode).toBe('async');
    expect(endpoint.clearApiKey).toBe(true);
    expect(videoProviderInputSchema.safeParse({ asyncMode: 'poll' }).success).toBe(false);

    const settings = providerSettingsInputSchema.parse({
      llm: {},
      image: {},
      video: {
        enabled: true,
        baseUrl: 'https://video.example/v1',
        apiKey: 'sk-video',
        model: 'vid-1',
        asyncMode: 'auto',
        pollPath: '/status/{id}',
        clearApiKey: false,
      },
      tts: {},
    });
    expect(settings.video.asyncMode).toBe('auto');
    expect(settings.video.pollPath).toBe('/status/{id}');
    expect(settings.video.clearApiKey).toBe(false);
    expect(settings.llm.clearApiKey).toBeUndefined();
    expect(providerSettingsInputSchema.safeParse({ llm: {}, image: {}, video: { asyncMode: 'nope' }, tts: {} }).success).toBe(false);
  });
});

describe('Wave 1 WebSocket protocol additions', () => {
  it('supports project:deleted, error messages and render job batch fields', () => {
    const deleted = parseServerWsMessage({
      type: 'project:event',
      payload: {
        revision: 9,
        eventType: 'project:deleted',
        actor: { name: '导演·老王', role: 'director', color: '#F97316' },
        payload: { projectId: 'proj_1' },
        timestamp: '2026-01-01T00:00:10.000Z',
      },
    });
    expect(deleted?.type).toBe('project:event');

    const errorMessage = parseServerWsMessage({
      type: 'error',
      payload: { code: 'ROOM_PIN_REQUIRED', message: '需要房间 PIN' },
    });
    expect(errorMessage).toEqual({
      type: 'error',
      payload: { code: 'ROOM_PIN_REQUIRED', message: '需要房间 PIN' },
    });
    expect(parseServerWsMessage({ type: 'error', payload: { code: '', message: 'x' } })).toBeNull();
    expect(parseServerWsMessage({ type: 'error', payload: { code: 'X' } })).toBeNull();

    const job = parseServerWsMessage({
      type: 'render:progress',
      payload: {
        job: {
          id: 'job_batch',
          projectId: 'proj_1',
          episodeId: 'ep_1',
          type: 'batch_videos',
          status: 'running',
          progress: 50,
          stage: 'batch',
          shotId: 'shot_1',
          totalItems: 4,
          completedItems: 2,
          createdAt: '2026-01-01T00:00:08.000Z',
          updatedAt: '2026-01-01T00:00:09.000Z',
        },
      },
    });
    expect(job).not.toBeNull();
    if (job?.type === 'render:progress') {
      expect(job.payload.job).toMatchObject({
        type: 'batch_videos',
        shotId: 'shot_1',
        totalItems: 4,
        completedItems: 2,
      });
    }
    expect(
      parseServerWsMessage({
        type: 'render:progress',
        payload: {
          job: {
            id: 'job_bad',
            projectId: 'proj_1',
            episodeId: 'ep_1',
            type: 'batch_frames',
            status: 'running',
            progress: 0,
            stage: 'batch',
            totalItems: -1,
            createdAt: '2026-01-01T00:00:08.000Z',
            updatedAt: '2026-01-01T00:00:09.000Z',
          },
        },
      }),
    ).toBeNull();
  });

  it('hardens presence:join validation for ids, names and colors', () => {
    const valid = {
      type: 'presence:join' as const,
      payload: {
        clientId: 'client_1',
        projectId: 'proj_1',
        name: '导演·老王',
        role: 'director' as const,
        color: '#F97316',
        activeTab: 'storyboard' as const,
        activeEpisodeId: 'ep_1',
      },
    };
    expect(presenceJoinMessageSchema.safeParse(valid).success).toBe(true);
    for (const color of ['#fff', '#A1b2C3', 'teal', 'Crimson']) {
      expect(
        presenceJoinMessageSchema.safeParse({
          ...valid,
          payload: { ...valid.payload, color },
        }).success,
      ).toBe(true);
    }
    for (const color of ['#12', '#12345', '#1234567', '#GGGGGG', 'rgb(0,0,0)', 'a', 'x'.repeat(21)]) {
      expect(
        presenceJoinMessageSchema.safeParse({
          ...valid,
          payload: { ...valid.payload, color },
        }).success,
      ).toBe(false);
    }
    expect(
      presenceJoinMessageSchema.safeParse({
        ...valid,
        payload: { ...valid.payload, name: '   ' },
      }).success,
    ).toBe(false);
    expect(
      presenceJoinMessageSchema.safeParse({
        ...valid,
        payload: { ...valid.payload, name: 'a'.repeat(61) },
      }).success,
    ).toBe(false);
    expect(
      presenceJoinMessageSchema.safeParse({
        ...valid,
        payload: { ...valid.payload, clientId: 'c'.repeat(121) },
      }).success,
    ).toBe(false);
    expect(
      parseClientWsMessage({ ...valid, payload: { ...valid.payload, color: 'not a color!' } }),
    ).toBeNull();
  });

  it('decodes ArrayBuffer, DataView and chunked Uint8Array / Buffer payloads', () => {
    const pingJson = JSON.stringify({ type: 'sync:ping', payload: { ts: 42 } });
    const pingBytes = new TextEncoder().encode(pingJson);
    const pingBuffer = pingBytes.buffer.slice(
      pingBytes.byteOffset,
      pingBytes.byteOffset + pingBytes.byteLength,
    ) as ArrayBuffer;

    expect(parseClientWsMessage(pingBuffer)).toEqual({ type: 'sync:ping', payload: { ts: 42 } });
    expect(parseClientWsMessage(new DataView(pingBuffer))).toEqual({
      type: 'sync:ping',
      payload: { ts: 42 },
    });

    const chunks = [
      pingBytes.slice(0, 9),
      pingBytes.slice(9, 17),
      pingBytes.slice(17),
    ];
    expect(parseClientWsMessage(chunks)).toEqual({ type: 'sync:ping', payload: { ts: 42 } });
    expect(
      parseClientWsMessage([Buffer.from(chunks[0]!), Buffer.from(chunks[1]!), Buffer.from(chunks[2]!)]),
    ).toEqual({ type: 'sync:ping', payload: { ts: 42 } });

    const serverJson = JSON.stringify({
      type: 'error',
      payload: { code: 'RATE_LIMITED', message: '慢一点' },
    });
    const serverBytes = new TextEncoder().encode(serverJson);
    expect(parseServerWsMessage([serverBytes.slice(0, 7), serverBytes.slice(7)])).toEqual({
      type: 'error',
      payload: { code: 'RATE_LIMITED', message: '慢一点' },
    });
    expect(parseClientWsMessage(new TextEncoder().encode('{bad'))).toBeNull();
    expect(parseClientWsMessage(new Uint8Array(0))).toBeNull();
  });
});

describe('Wave 1 prompt compiler upgrades', () => {
  it('respects strictBoundIds when no assets are explicitly bound', () => {
    const result = compileShotPrompt({
      project,
      shot: { ...shot, boundAssetIds: [], speakerAssetId: undefined },
      boundAssets: assets,
      strictBoundIds: true,
    });
    expect(result.anchorAssets).toEqual([]);
    expect(result.referenceImageUrls).toEqual([]);
    expect(result.fullPrompt).toContain('ANCHORS: none bound');
    expect(result.fullPrompt).not.toContain('@林晚');
    expect(result.fullPrompt).not.toContain('sharp bob hair');
    expect(result.fullPrompt).not.toContain('@无关道具');
    expect(result.generationPrompt).not.toContain('林晚');
    expect(result.generationPrompt).not.toContain('无关道具');
    expect(result.continuityNotes.some((note) => note.includes('No bound assets'))).toBe(true);
  });

  it('splits negativePrompt on ASCII, full-width Chinese commas and enumeration commas', () => {
    const result = compileShotPrompt({
      project,
      shot: {
        ...shot,
        negativePrompt: '多余的手，模糊画质、text errors，模糊画质, extra limbs、多余的手',
      },
      boundAssets: assets,
    });
    const items = result.negativePrompt.split(', ').map((item) => item.toLowerCase());
    expect(items.filter((item) => item === '模糊画质')).toHaveLength(1);
    expect(items.filter((item) => item === '多余的手')).toHaveLength(1);
    expect(items.filter((item) => item === 'text errors')).toHaveLength(1);
    expect(items.filter((item) => item === 'extra limbs')).toHaveLength(1);
  });

  it('distinguishes start and end frame targets', () => {
    const start = compileShotPrompt({ project, shot, boundAssets: assets });
    const end = compileShotPrompt({ project, shot, boundAssets: assets, frameTarget: 'end' });
    expect(start.fullPrompt).toContain('FRAME TARGET: start');
    expect(start.fullPrompt).toContain('首帧');
    expect(start.generationPrompt).toContain('Start frame');
    expect(start.generationPrompt).toContain('首帧');
    expect(end.fullPrompt).toContain('FRAME TARGET: end');
    expect(end.fullPrompt).toContain('尾帧');
    expect(end.fullPrompt).toContain('closing beat');
    expect(end.generationPrompt).toContain('End frame');
    expect(end.generationPrompt).toContain('尾帧');
    expect(end.generationPrompt).toContain('final pose');
    expect(end.generationPrompt).not.toContain('Start frame');
  });

  it('injects the selected wardrobe into prompts and notes', () => {
    const result = compileShotPrompt({
      project,
      shot: { ...shot, wardrobeId: 'w1' },
      boundAssets: assets,
    });
    expect(result.fullPrompt).toContain('selectedWardrobe: 雨夜风衣 — 黑色长款风衣');
    expect(
      result.continuityNotes.some(
        (note) => note.includes('selected wardrobe "雨夜风衣"') && note.includes('黑色长款风衣'),
      ),
    ).toBe(true);
    expect(result.generationPrompt).toContain('雨夜风衣');
    expect(result.generationPrompt).toContain('黑色长款风衣');
    expect(result.generationPrompt).not.toContain('律所套装');
    expect(result.fullPrompt).toContain('律所套装');
  });

  it('builds a clean generationPrompt without internal debug metadata', () => {
    const result = compileShotPrompt({ project, shot, boundAssets: assets });
    expect(result.generationPrompt).toContain('cyberpunk-neon-noir');
    expect(result.generationPrompt).toContain('9:16');
    expect(result.generationPrompt).toContain('WS');
    expect(result.generationPrompt).toContain('pan_left');
    expect(result.generationPrompt).toContain(shot.visualPrompt);
    expect(result.generationPrompt).toContain('冷峻压迫');
    expect(result.generationPrompt).toContain('林晚');
    expect(result.generationPrompt).toContain('sharp bob hair');
    expect(result.generationPrompt).toContain('雨夜霓虹天台');
    expect(result.generationPrompt).toContain('cyan and orange neon signage');
    expect(result.generationPrompt).toContain('契约芯片');
    expect(result.generationPrompt).toContain('translucent crystalline data chip');
    expect(result.generationPrompt).not.toContain('# DramaMesh Shot Generation Prompt');
    expect(result.generationPrompt).not.toContain('CONTINUITY NOTES');
    expect(result.generationPrompt).not.toContain('consistencySeed');
    expect(result.generationPrompt).not.toContain('UNSET');
    expect(result.generationPrompt).not.toContain('referenceImage=locked');
  });

  it('collects deduplicated reference images with character and wardrobe priority', () => {
    const richAssets: Asset[] = assets.map((asset) => {
      if (asset.id === 'asset_lin') {
        return {
          ...asset,
          wardrobes: [
            {
              id: 'w1',
              name: '雨夜风衣',
              description: '黑色长款风衣',
              imageUrl: '/media/wardrobe-w1.png',
            },
            {
              id: 'w2',
              name: '律所套装',
              description: '深灰西装',
              imageUrl: '/media/wardrobe-w2.png',
            },
          ],
        };
      }
      if (asset.id === 'asset_chip') {
        return { ...asset, referenceImageUrl: '/media/lin.png' };
      }
      if (asset.id === 'asset_roof') {
        return { ...asset, referenceImageUrl: '/media/roof.png' };
      }
      return asset;
    });
    const result = compileShotPrompt({
      project,
      shot: {
        ...shot,
        boundAssetIds: ['asset_chip', 'asset_lin', 'asset_roof'],
        wardrobeId: 'w1',
      },
      boundAssets: richAssets,
    });
    expect(result.referenceImageUrls).toEqual([
      '/media/wardrobe-w1.png',
      '/media/lin.png',
      '/media/roof.png',
    ]);
    expect(result.referenceImageUrls).not.toContain('/media/wardrobe-w2.png');
    expect(result.referenceImageUrls).not.toContain('/media/chip.png');
  });

  it('computes stable positive numeric seeds from consistency seeds or fallback ids', () => {
    const first = compileShotPrompt({ project, shot, boundAssets: assets });
    const second = compileShotPrompt({ project, shot, boundAssets: assets });
    expect(Number.isInteger(first.numericSeed)).toBe(true);
    expect(first.numericSeed).toBeGreaterThanOrEqual(1);
    expect(first.numericSeed).toBeLessThanOrEqual(2147483647);
    expect(second.numericSeed).toBe(first.numericSeed);

    const fallbackShot: Shot = { ...shot, boundAssetIds: [], speakerAssetId: undefined };
    const fallbackA = compileShotPrompt({
      project,
      shot: fallbackShot,
      boundAssets: [],
      strictBoundIds: true,
    });
    const fallbackB = compileShotPrompt({
      project: { ...project, id: 'proj_2' },
      shot: fallbackShot,
      boundAssets: [],
      strictBoundIds: true,
    });
    expect(fallbackA.numericSeed).toBeGreaterThanOrEqual(1);
    expect(fallbackA.numericSeed).toBeLessThanOrEqual(2147483647);
    expect(fallbackA.numericSeed).not.toBe(fallbackB.numericSeed);
  });
});
