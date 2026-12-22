import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLE_VALUES,
  AUDIO_OVERFLOW_POLICY_VALUES,
  BATCH_SHOT_TARGET_VALUES,
  PROVIDER_PRESET_KINDS,
  PROVIDER_PRESETS,
  QUALITY_SEVERITY_VALUES,
  REFERENCE_VIEW_KINDS,
  REFERENCE_VIEW_KIND_VALUES,
  STAGING_FACING_VALUES,
  STAGING_POSTURE_VALUES,
  COLLAB_COLORS,
  EXPORT_FPS_VALUES,
  EXPORT_RESOLUTION_VALUES,
  RENDER_JOB_TYPE_VALUES,
  SHOT_MEDIA_KIND_VALUES,
  STUDIO_ROLES,
  TRANSITIONS,
  TRANSITION_VALUES,
  VIDEO_ASYNC_MODE_VALUES,
  agentCrewApplySchema,
  agentCrewPlanSchema,
  agentCrewRunSchema,
  aiBreakdownSchema,
  aiPolishScriptSchema,
  assetReferenceViewSchema,
  audioOverflowPolicySchema,
  batchDryRunPreviewSchema,
  batchGenerateAssetsSchema,
  batchGenerateShotsSchema,
  batchPreviewAssetsSchema,
  batchPreviewShotsSchema,
  batchShotTargetSchema,
  benchmarkAnalysisReportSchema,
  benchmarkShotSegmentSchema,
  buildStagingBlockingText,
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
  extractLastFrameSchema,
  formatSrtTimestamp,
  formatTimecode,
  generateAssetViewSchema,
  generateEpisodeScriptSchema,
  generateFrameSchema,
  generateOutlineSchema,
  getStudioRoleMeta,
  parseClientWsMessage,
  parseServerWsMessage,
  presenceJoinMessageSchema,
  projectOutlineSchema,
  providerPresetKindSchema,
  providerSettingsInputSchema,
  qualityAutoFixSchema,
  qualityCheckReportSchema,
  qualityIssueSchema,
  referenceViewKindSchema,
  renderJobSchema,
  reorderIdsSchema,
  sceneStagingSchema,
  stagingActorPlacementSchema,
  stagingFacingSchema,
  stagingPostureSchema,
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
  type ScriptScene,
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
      normalizeLoudness: true,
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
      normalizeLoudness: true,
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

describe('Wave 4 shared domain contracts & schemas', () => {
  it('exposes Wave 4/5 enum constants with metadata', () => {
    expect(REFERENCE_VIEW_KIND_VALUES).toEqual([
      'front_anchor',
      'closeup',
      'side_90',
      'back',
      'detail',
    ]);
    expect(REFERENCE_VIEW_KINDS.map((kind) => kind.value)).toEqual([...REFERENCE_VIEW_KIND_VALUES]);
    for (const kind of REFERENCE_VIEW_KINDS) {
      expect(kind.label.length).toBeGreaterThan(0);
      expect(kind.labelEn.length).toBeGreaterThan(0);
      expect(referenceViewKindSchema.safeParse(kind.value).success).toBe(true);
    }
    expect(referenceViewKindSchema.safeParse('panorama').success).toBe(false);

    expect(STAGING_FACING_VALUES).toEqual(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
    expect(STAGING_POSTURE_VALUES).toEqual(['standing', 'sitting', 'lying', 'walking', 'crouching']);
    for (const facing of STAGING_FACING_VALUES) {
      expect(stagingFacingSchema.safeParse(facing).success).toBe(true);
    }
    for (const posture of STAGING_POSTURE_VALUES) {
      expect(stagingPostureSchema.safeParse(posture).success).toBe(true);
    }
    expect(stagingFacingSchema.safeParse('UP').success).toBe(false);
    expect(stagingPostureSchema.safeParse('floating').success).toBe(false);

    expect(QUALITY_SEVERITY_VALUES).toEqual(['error', 'warning', 'info']);
    expect(AGENT_ROLE_VALUES).toEqual([
      'outline_architect',
      'script_writer',
      'art_director',
      'storyboard_director',
      'quality_reviewer',
    ]);
    expect(PROVIDER_PRESET_KINDS).toEqual([
      'opencode_go',
      'siliconflow',
      'compshare',
      'qiniu_ai',
      'openai',
      'jimeng_seedance',
      'minimax_h3',
      'bailian_wan',
      'kling',
      'comfyui',
    ]);
    expect(PROVIDER_PRESETS.map((preset) => preset.id)).toEqual([...PROVIDER_PRESET_KINDS]);
    for (const preset of PROVIDER_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.docsHint.length).toBeGreaterThan(0);
      if (preset.signupUrl) {
        expect(preset.signupUrl).toMatch(/^https:\/\//);
      }
      expect(providerPresetKindSchema.safeParse(preset.id).success).toBe(true);
    }
    const opencodeGo = PROVIDER_PRESETS.find((preset) => preset.id === 'opencode_go');
    expect(opencodeGo?.llm?.baseUrl).toBe('https://opencode.ai/inference/go/openai/v1');
    expect(opencodeGo?.llm?.model).toBe('deepseek-v4.1-flash');
    expect(opencodeGo?.signupUrl).toBeUndefined();
  });

  it('validates outline schemas and optional project outline updates', () => {
    const defaults = projectOutlineSchema.parse({});
    expect(defaults).toEqual({
      sourceSummary: '',
      adaptationNotes: '',
      coreConflict: '',
      targetEpisodeCount: 10,
      characters: [],
      hookTable: [],
      episodes: [],
      assetHints: [],
      updatedAt: '',
    });

    const outline = projectOutlineSchema.parse({
      sourceSummary: '一个律师与AI芯片的故事',
      adaptationNotes: '加强反转',
      coreConflict: '契约与自由',
      targetEpisodeCount: 6,
      characters: [
        {
          name: '林晚',
          role: '女主',
          motivation: '寻找真相',
          arc: '从冷漠到信任',
          appearanceHint: '黑色风衣',
          voiceHint: '低沉冷静',
        },
        { name: '周沉', role: '男主', motivation: '赎罪', arc: '自我和解' },
      ],
      hookTable: [{ episodeNumber: 1, timestampHint: '00:03', hookType: '悬念', summary: '雨夜签约' }],
      episodes: [
        {
          episodeNumber: 1,
          title: '雨夜',
          summary: '签约',
          cliffhanger: '芯片亮起',
          keyLocations: ['天台'],
          keyCharacters: ['林晚'],
        },
      ],
      assetHints: [
        { type: 'character', name: '林晚', note: '女主' },
        { type: 'prop', name: '契约芯片', note: '关键道具', isNarrativeProp: true },
      ],
      updatedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(outline.characters[1]?.appearanceHint).toBeUndefined();
    expect(outline.assetHints[1]?.isNarrativeProp).toBe(true);
    expect(
      projectOutlineSchema.safeParse({ episodes: [{ episodeNumber: 0 }] }).success,
    ).toBe(false);
    expect(
      projectOutlineSchema.safeParse({ assetHints: [{ type: 'vehicle', name: '车' }] }).success,
    ).toBe(false);

    expect(updateProjectSchema.safeParse({ outline: null }).success).toBe(true);
    const updated = updateProjectSchema.parse({ outline });
    expect(updated.outline?.targetEpisodeCount).toBe(6);
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
  });

  it('validates scene staging schemas and SRT-like placement bounds', () => {
    const empty = sceneStagingSchema.parse({ placements: [] });
    expect(empty.blockingText).toBe('');
    expect(empty.placements).toEqual([]);

    const parsed = sceneStagingSchema.parse({
      roomLabel: '天台',
      widthRatio: 1.5,
      heightRatio: 2,
      placements: [
        {
          name: '林晚',
          kind: 'character',
          x: 20,
          y: 80,
          facing: 'SE',
          posture: 'standing',
          anchorNote: '靠近栏杆',
        },
        {
          id: 'cam_1',
          name: '主机位',
          kind: 'camera',
          x: 50,
          y: 90,
          facing: 'N',
          posture: 'lying',
        },
      ],
    });
    expect(parsed.placements[0]).toMatchObject({ name: '林晚', x: 20, y: 80, facing: 'SE' });
    expect(parsed.placements[0]?.id).toBeUndefined();
    expect(stagingActorPlacementSchema.safeParse({ name: '林晚', kind: 'character', x: 101, y: 10, facing: 'S', posture: 'standing' }).success).toBe(false);
    expect(stagingActorPlacementSchema.safeParse({ name: '林晚', kind: 'character', x: 10, y: -1, facing: 'S', posture: 'standing' }).success).toBe(false);
    expect(sceneStagingSchema.safeParse({ placements: [{ name: 'x', kind: 'character', x: 10, y: 10, facing: 'S', posture: 'dancing' }] }).success).toBe(false);

    expect(createSceneSchema.parse({ heading: '雨夜天台', staging: null }).staging).toBeNull();
    expect(createSceneSchema.parse({ heading: '雨夜天台', staging: parsed }).staging?.roomLabel).toBe('天台');
    expect(updateSceneSchema.safeParse({ staging: null }).success).toBe(true);
    expect(updateSceneSchema.safeParse({ staging: parsed }).success).toBe(true);
    expect(updateSceneSchema.safeParse({}).success).toBe(false);
  });

  it('validates asset lockPhrase, referenceViews and lightingVariants schemas', () => {
    expect(assetReferenceViewSchema.parse({ kind: 'front_anchor' })).toEqual({
      kind: 'front_anchor',
      label: '',
      imageUrl: '',
    });
    expect(
      assetReferenceViewSchema.safeParse({ id: 'v1', kind: 'unknown', label: '', imageUrl: '', updatedAt: '' }).success,
    ).toBe(false);

    const created = createAssetSchema.parse({
      type: 'character',
      name: '林晚',
      lockPhrase: '黑色长款风衣，齐肩黑发',
      referenceViews: [
        {
          id: 'view_front',
          kind: 'front_anchor',
          label: '正面锚点',
          imageUrl: '/media/lin-front.png',
          stale: false,
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      ],
      lightingVariants: ['雨夜霓虹', '室内暖光'],
    });
    expect(created.lockPhrase).toBe('黑色长款风衣，齐肩黑发');
    expect(created.referenceViews).toHaveLength(1);
    expect(created.lightingVariants).toEqual(['雨夜霓虹', '室内暖光']);
    expect(
      createAssetSchema.safeParse({ type: 'character', name: '林晚', lightingVariants: [''] }).success,
    ).toBe(false);
    expect(
      updateAssetSchema.safeParse({ lockPhrase: '白色连衣裙', referenceViews: [], lightingVariants: ['白天'] })
        .success,
    ).toBe(true);
    expect(updateAssetSchema.safeParse({}).success).toBe(false);
  });

  it('validates shot motion, grouping, trim and canvas fields and loudness export', () => {
    const created = createShotSchema.parse({
      title: '雨夜签约',
      shotSize: 'MS',
      cameraMove: 'push_in',
      durationSec: 4,
      visualPrompt: '天台签约',
      emotion: '紧张',
      boundAssetIds: [],
      motionPrompt: '镜头缓慢推近，林晚缓缓抬起下巴',
      groupId: 'GROUP-01',
      trimStartSec: 0.5,
      trimEndSec: 3.5,
      canvasX: 120,
      canvasY: -40.5,
    });
    expect(created).toMatchObject({
      motionPrompt: '镜头缓慢推近，林晚缓缓抬起下巴',
      groupId: 'GROUP-01',
      trimStartSec: 0.5,
      trimEndSec: 3.5,
      canvasX: 120,
      canvasY: -40.5,
    });

    expect(createShotSchema.parse({ title: 'x', shotSize: 'WS', cameraMove: 'static', durationSec: 3, visualPrompt: '', emotion: '', boundAssetIds: [] }).groupId).toBeUndefined();
    expect(createShotSchema.safeParse({ title: 'x', shotSize: 'WS', cameraMove: 'static', durationSec: 3, visualPrompt: '', emotion: '', boundAssetIds: [], trimStartSec: -0.1 }).success).toBe(false);
    expect(createShotSchema.safeParse({ title: 'x', shotSize: 'WS', cameraMove: 'static', durationSec: 3, visualPrompt: '', emotion: '', boundAssetIds: [], trimEndSec: 121 }).success).toBe(false);
    expect(createShotSchema.safeParse({ title: 'x', shotSize: 'WS', cameraMove: 'static', durationSec: 3, visualPrompt: '', emotion: '', boundAssetIds: [], canvasX: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(updateShotSchema.safeParse({ groupId: null, trimStartSec: null, trimEndSec: null, canvasX: null }).success).toBe(true);
    expect(updateShotSchema.safeParse({ motionPrompt: '推进并切换特写' }).success).toBe(true);
    expect(updateShotSchema.safeParse({}).success).toBe(false);

    expect(exportMp4Schema.parse({}).normalizeLoudness).toBe(true);
    const noNormalize = exportMp4Schema.parse({ normalizeLoudness: false });
    expect(noNormalize.normalizeLoudness).toBe(false);
    expect(noNormalize.resolution).toBe('1080p');
  });

  it('validates render job failedItemIds through ws protocol schema', () => {
    const baseJob = {
      id: 'job_1',
      projectId: 'proj_1',
      episodeId: 'ep_1',
      type: 'batch_videos',
      status: 'running',
      progress: 40,
      stage: 'batch',
      createdAt: '2026-02-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:01.000Z',
    };
    expect(renderJobSchema.parse(baseJob).failedItemIds).toBeUndefined();
    expect(renderJobSchema.parse({ ...baseJob, failedItemIds: ['shot_1', 'shot_2'] }).failedItemIds).toEqual([
      'shot_1',
      'shot_2',
    ]);
    expect(renderJobSchema.safeParse({ ...baseJob, failedItemIds: [''] }).success).toBe(false);
    const message = parseServerWsMessage({
      type: 'render:progress',
      payload: { job: { ...baseJob, status: 'failed', failedItemIds: ['shot_2'] } },
    });
    expect(message).not.toBeNull();
    if (message?.type === 'render:progress') {
      expect(message.payload.job.failedItemIds).toEqual(['shot_2']);
    }
  });

  it('validates provider agentPrompts overrides', () => {
    const parsed = providerSettingsInputSchema.parse({
      llm: { baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat' },
      image: {},
      video: {},
      tts: { defaultVoice: 'zh-CN-XiaoxiaoNeural' },
      agentPrompts: {
        outline_architect: '你是短剧大纲架构师',
        script_writer: '你是分集编剧',
      },
    });
    expect(parsed.agentPrompts).toEqual({
      outline_architect: '你是短剧大纲架构师',
      script_writer: '你是分集编剧',
    });
    expect(
      providerSettingsInputSchema.safeParse({
        llm: {},
        image: {},
        video: {},
        tts: {},
        agentPrompts: { storyboard_director: 'x'.repeat(8001) },
      }).success,
    ).toBe(false);
    // Unknown roles are rejected, while empty strings remain valid to clear an override.
    expect(
      providerSettingsInputSchema.safeParse({
        llm: {},
        image: {},
        video: {},
        tts: {},
        agentPrompts: { unknown_role: 'custom prompt' },
      }).success,
    ).toBe(false);
    expect(
      providerSettingsInputSchema.safeParse({
        llm: {},
        image: {},
        video: {},
        tts: {},
        agentPrompts: { storyboard_director: '' },
      }).success,
    ).toBe(true);
  });

  it('rejects empty updates and invalid shot trim ranges', () => {
    expect(updateShotSchema.safeParse({}).success).toBe(false);
    expect(updateShotSchema.safeParse({ title: undefined }).success).toBe(false);
    expect(updateShotSchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(updateShotSchema.safeParse({ trimStartSec: undefined }).success).toBe(false);
    expect(updateShotSchema.safeParse({ transition: 'fade' }).success).toBe(true);

    expect(
      createShotSchema.safeParse({
        title: '镜头',
        trimStartSec: 2,
        trimEndSec: 1,
      }).success,
    ).toBe(false);
    expect(
      createShotSchema.safeParse({
        title: '镜头',
        trimStartSec: 2,
        trimEndSec: 2,
      }).success,
    ).toBe(false);
    expect(
      createShotSchema.safeParse({
        title: '镜头',
        trimStartSec: 1,
        trimEndSec: 2,
      }).success,
    ).toBe(true);
    expect(
      createShotSchema.safeParse({
        title: '镜头',
        trimStartSec: 1,
        trimEndSec: null,
      }).success,
    ).toBe(true);
    expect(
      updateShotSchema.safeParse({ trimStartSec: 3, trimEndSec: 2 }).success,
    ).toBe(false);
    expect(
      updateShotSchema.safeParse({ trimStartSec: 3, trimEndSec: 3 }).success,
    ).toBe(false);
    expect(
      updateShotSchema.safeParse({ trimStartSec: 1, trimEndSec: 3 }).success,
    ).toBe(true);
    expect(updateShotSchema.safeParse({ trimStartSec: 3 }).success).toBe(true);
    expect(updateShotSchema.safeParse({ trimEndSec: null }).success).toBe(true);
  });

  it('validates Wave 4 request schemas and defaults', () => {
    const outlineInput = generateOutlineSchema.parse({ sourceText: '  都市悬疑故事  ' });
    expect(outlineInput).toEqual({
      sourceText: '都市悬疑故事',
      targetEpisodes: 10,
    });
    expect(generateOutlineSchema.safeParse({ sourceText: '' }).success).toBe(false);
    expect(generateOutlineSchema.safeParse({ sourceText: 'x', targetEpisodes: 121 }).success).toBe(false);
    expect(generateOutlineSchema.safeParse({ sourceText: 'x', targetEpisodes: 0 }).success).toBe(false);

    expect(generateEpisodeScriptSchema.parse({ episodeNumber: 2 })).toEqual({
      episodeNumber: 2,
      autoBreakdown: false,
    });
    expect(generateEpisodeScriptSchema.safeParse({ episodeNumber: 0 }).success).toBe(false);

    expect(generateAssetViewSchema.parse({ kind: 'side_90' })).toEqual({ kind: 'side_90' });
    expect(generateAssetViewSchema.safeParse({ kind: 'back' }).success).toBe(true);
    expect(generateAssetViewSchema.safeParse({ kind: 'panorama' }).success).toBe(false);

    expect(extractLastFrameSchema.parse({ targetShotId: '  shot_2  ' })).toEqual({
      targetShotId: 'shot_2',
    });
    expect(extractLastFrameSchema.safeParse({ targetShotId: '' }).success).toBe(false);

    expect(batchPreviewShotsSchema.parse({ target: 'video' })).toEqual({
      target: 'video',
      onlyMissing: true,
    });
    expect(batchPreviewAssetsSchema.parse({ assetIds: ['asset_1'] })).toEqual({
      assetIds: ['asset_1'],
      onlyMissing: true,
    });
    expect(batchPreviewShotsSchema.safeParse({ target: 'video', shotIds: [''] }).success).toBe(false);

    expect(qualityAutoFixSchema.parse({})).toEqual({});
    expect(qualityAutoFixSchema.parse({ ruleCodes: ['SCRIPT-001'] })).toEqual({
      ruleCodes: ['SCRIPT-001'],
    });
    expect(qualityAutoFixSchema.safeParse({ ruleCodes: [''] }).success).toBe(false);

    const crewRun = agentCrewRunSchema.parse({ instruction: '  重排第三集分镜  ' });
    expect(crewRun).toEqual({
      instruction: '重排第三集分镜',
      applyImmediately: false,
    });
    expect(agentCrewRunSchema.safeParse({ instruction: 'x', episodeId: null }).success).toBe(true);
    expect(agentCrewRunSchema.safeParse({ instruction: '' }).success).toBe(false);
    expect(agentCrewRunSchema.safeParse({ instruction: 'x'.repeat(4001) }).success).toBe(false);

    const allowedOps = [
      'create_scene',
      'update_scene',
      'create_asset',
      'update_asset',
      'create_shot',
      'update_shot',
      'reorder_shots',
      'update_outline',
    ];
    const crewApply = agentCrewApplySchema.parse({
      operations: allowedOps.map((op) => ({ op, payload: { foo: 'bar' } })),
      episodeId: 'ep_1',
    });
    expect(crewApply.operations).toHaveLength(8);
    expect(crewApply.operations[0]?.summary).toBe('');
    expect(
      agentCrewApplySchema.safeParse({
        operations: [{ op: 'update_outline', targetId: 'proj_1', summary: '更新大纲', payload: {} }],
      }).success,
    ).toBe(true);
    expect(agentCrewApplySchema.safeParse({ operations: [] }).success).toBe(false);
    expect(agentCrewApplySchema.safeParse({ operations: [{ op: 'delete_all', payload: {} }] }).success).toBe(false);
    expect(
      agentCrewApplySchema.safeParse({
        operations: Array.from({ length: 101 }, () => ({ op: 'update_outline', payload: {} })),
      }).success,
    ).toBe(false);
    expect(agentCrewApplySchema.safeParse({ operations: [{ op: 'update_outline' }] }).success).toBe(false);
  });

  it('validates quality gate, batch dry-run, agent crew and benchmark report schemas', () => {
    const issue = qualityIssueSchema.parse({
      id: 'issue_1',
      ruleCode: 'SCRIPT_HOOK_MISSING',
      severity: 'warning',
      stage: 'script',
      entityType: 'episode',
      entityId: 'ep_1',
      entityTitle: '第一集',
      message: '缺少开场钩子',
      suggestion: '在前 3 秒加入冲突',
      autoFixable: true,
      autoFixAction: 'add_hook',
    });
    const report = qualityCheckReportSchema.parse({
      projectId: 'proj_1',
      episodeId: 'ep_1',
      score: 86,
      passed: true,
      errorCount: 0,
      warningCount: 1,
      infoCount: 0,
      checkedAt: '2026-02-01T00:00:00.000Z',
      issues: [issue],
    });
    expect(report.issues[0]?.ruleCode).toBe('SCRIPT_HOOK_MISSING');
    expect(qualityIssueSchema.safeParse({ ...issue, severity: 'fatal' }).success).toBe(false);
    expect(qualityCheckReportSchema.safeParse({ ...report, score: 101 }).success).toBe(false);

    const preview = batchDryRunPreviewSchema.parse({
      kind: 'shots',
      target: 'video',
      engineMode: 'hybrid',
      providerEnabled: true,
      model: 'seedance-1-0-pro',
      totalCount: 1,
      items: [
        {
          shotId: 'shot_1',
          title: '雨夜签约',
          target: 'video',
          promptPreview: '镜头推近……',
          referenceImages: ['/media/lin.png'],
          model: 'seedance-1-0-pro',
          durationSec: 4.5,
          alreadyHasMedia: false,
          estimatedUnits: 1,
        },
      ],
      estimatedUnits: 1,
      estimatedNote: '预计 1 个视频任务',
    });
    expect(preview.items[0]?.estimatedUnits).toBe(1);
    expect(batchDryRunPreviewSchema.safeParse({ ...preview, kind: 'audio' }).success).toBe(false);

    const crewPlan = agentCrewPlanSchema.parse({
      runId: 'run_1',
      instruction: '调整第一集节奏',
      episodeId: 'ep_1',
      engine: 'llm',
      summary: '增加开场钩子并压缩对白',
      steps: [
        { agent: 'outline_architect', label: '大纲架构师', status: 'completed', summary: '梳理主线' },
        {
          agent: 'script_writer',
          label: '分集编剧',
          status: 'pending',
          summary: '等待改写第 1 集',
          changesPreview: ['第 1 集第 2 场加速'],
        },
      ],
      operations: [
        {
          op: 'update_scene',
          targetId: 'scene_1',
          summary: '压缩第 2 场',
          payload: { notes: '节奏加快' },
        },
      ],
      createdAt: '2026-02-01T00:00:00.000Z',
    });
    expect(crewPlan.steps[1]?.changesPreview).toEqual(['第 1 集第 2 场加速']);
    expect(agentCrewPlanSchema.safeParse({ ...crewPlan, engine: 'magic' }).success).toBe(false);
    expect(
      agentCrewPlanSchema.safeParse({
        ...crewPlan,
        steps: [{ agent: 'unknown_agent', label: 'x', status: 'pending', summary: '' }],
      }).success,
    ).toBe(false);

    const segment = benchmarkShotSegmentSchema.parse({
      index: 0,
      startSec: 0,
      endSec: 1.2,
      durationSec: 1.2,
      brightnessHint: '偏暗',
      pacingTag: 'fast',
    });
    const benchmark = benchmarkAnalysisReportSchema.parse({
      id: 'bench_1',
      filename: 'benchmark.mp4',
      durationSec: 30,
      width: 1080,
      height: 1920,
      fps: 30,
      shotCount: 1,
      avgShotDurationSec: 1.2,
      opening3sCuts: 2,
      pacingDistribution: { fast: 1, medium: 0, slow: 0 },
      segments: [segment],
      comparison: {
        currentShotCount: 1,
        currentAvgShotDurationSec: 4.5,
        gapNotes: ['当前镜头偏长'],
      },
      analyzedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(benchmark.comparison?.gapNotes).toEqual(['当前镜头偏长']);
    expect(benchmarkAnalysisReportSchema.safeParse({ ...benchmark, pacingDistribution: { fast: 1 } }).success).toBe(false);
    expect(benchmarkShotSegmentSchema.safeParse({ ...segment, pacingTag: 'turbo' }).success).toBe(false);
  });
});

describe('Wave 4 prompt compiler upgrades', () => {
  const sceneFixture: ScriptScene = {
    id: 'scene_1',
    episodeId: 'ep_1',
    orderIndex: 0,
    heading: '雨夜天台',
    location: '天台',
    timeOfDay: '夜',
    action: '林晚与周沉对峙',
    dialogueLines: [],
    notes: '',
    updatedBy: '编剧·小夏',
    updatedAt: '2026-01-01T01:00:00.000Z',
  };

  it('injects asset lockPhrase verbatim into all prompts and deduplicates lockPhrases', () => {
    const lockPhrase = '黑色长款风衣，左腕银色手表，齐肩黑发';
    const lockedAssets: Asset[] = assets.map((asset) => {
      if (asset.id === 'asset_lin') return { ...asset, lockPhrase };
      if (asset.id === 'asset_roof') return { ...asset, lockPhrase };
      return asset;
    });
    const result = compileShotPrompt({ project, shot, boundAssets: lockedAssets });

    expect(result.lockPhrases).toEqual([lockPhrase]);
    expect(result.generationPrompt).toContain(lockPhrase);
    expect(result.videoMotionPrompt).toContain(lockPhrase);
    expect(result.fullPrompt).toContain(lockPhrase);
    expect(result.fullPrompt).toContain('CONTINUITY LOCK PHRASES');
    expect(result.continuityNotes.some((note) => note.includes('continuity lock active'))).toBe(
      true,
    );

    const noLocks = compileShotPrompt({ project, shot, boundAssets: assets });
    expect(noLocks.lockPhrases).toEqual([]);
    expect(noLocks.fullPrompt).not.toContain('CONTINUITY LOCK PHRASES');
  });

  it('injects scene staging blocking text into all prompts', () => {
    const blockingText = '开场走位：角色「林晚」位于天台前景左侧，站在栏杆边，朝向东南。';
    const stagedScene: ScriptScene = {
      ...sceneFixture,
      staging: {
        roomLabel: '天台',
        placements: [
          {
            id: 'p1',
            name: '林晚',
            kind: 'character',
            x: 18,
            y: 80,
            facing: 'SE',
            posture: 'standing',
          },
        ],
        blockingText,
        updatedAt: '2026-01-01T01:00:00.000Z',
      },
    };
    const result = compileShotPrompt({ project, shot, boundAssets: assets, scene: stagedScene });
    expect(result.generationPrompt).toContain(blockingText);
    expect(result.videoMotionPrompt).toContain(blockingText);
    expect(result.fullPrompt).toContain(blockingText);
    expect(result.fullPrompt).toContain('SCENE STAGING / BLOCKING');
    expect(result.continuityNotes.some((note) => note.includes('Scene staging blocking applied'))).toBe(
      true,
    );

    const derivedScene: ScriptScene = {
      ...sceneFixture,
      staging: {
        placements: [
          {
            id: 'p1',
            name: '林晚',
            kind: 'character',
            x: 18,
            y: 80,
            facing: 'SE',
            posture: 'standing',
            anchorNote: '手扶栏杆',
          },
        ],
        blockingText: '',
      },
    };
    const derived = compileShotPrompt({
      project,
      shot,
      boundAssets: assets,
      scene: derivedScene,
    });
    const expectedDerived = buildStagingBlockingText(derivedScene.staging!);
    expect(expectedDerived).toContain('林晚');
    expect(derived.generationPrompt).toContain(expectedDerived);
    expect(derived.videoMotionPrompt).toContain(expectedDerived);
    expect(derived.fullPrompt).toContain(expectedDerived);

    const noStaging = compileShotPrompt({ project, shot, boundAssets: assets, scene: sceneFixture });
    expect(noStaging.fullPrompt).not.toContain('SCENE STAGING / BLOCKING');
  });

  it('collects non-stale referenceViews by priority, deduplicates and caps at 8', () => {
    const viewsAsset: Asset[] = assets.map((asset) =>
      asset.id === 'asset_lin'
        ? {
            ...asset,
            referenceViews: [
              {
                id: 'v_back',
                kind: 'back',
                label: '背面',
                imageUrl: '/view/back.png',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'v_detail',
                kind: 'detail',
                label: '细节',
                imageUrl: '/view/detail.png',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'v_side',
                kind: 'side_90',
                label: '侧 90°',
                imageUrl: '/view/side.png',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'v_close',
                kind: 'closeup',
                label: '特写',
                imageUrl: '/view/close.png',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'v_stale',
                kind: 'front_anchor',
                label: '过期正面',
                imageUrl: '/view/stale-front.png',
                stale: true,
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'v_front',
                kind: 'front_anchor',
                label: '正面锚点',
                imageUrl: '/view/front.png',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'v_dup',
                kind: 'closeup',
                label: '重复特写',
                imageUrl: '/view/close.png',
                updatedAt: '2026-01-01T00:00:00.000Z',
              },
            ],
          }
        : asset,
    );
    const result = compileShotPrompt({
      project,
      shot: { ...shot, boundAssetIds: ['asset_lin'] },
      boundAssets: viewsAsset,
    });
    expect(result.referenceImageUrls).toEqual([
      '/media/lin.png',
      '/view/front.png',
      '/view/close.png',
      '/view/side.png',
      '/view/detail.png',
      '/view/back.png',
    ]);
    expect(result.referenceImageUrls).not.toContain('/view/stale-front.png');

    const manyViews: Asset[] = assets.map((asset) =>
      asset.id === 'asset_lin'
        ? {
            ...asset,
            referenceViews: Array.from({ length: 12 }, (_, index) => ({
              id: `v_${index}`,
              kind: 'detail' as const,
              label: `细节 ${index}`,
              imageUrl: `/view/extra-${index}.png`,
              updatedAt: '2026-01-01T00:00:00.000Z',
            })),
          }
        : asset,
    );
    const capped = compileShotPrompt({
      project,
      shot: { ...shot, boundAssetIds: ['asset_lin', 'asset_roof', 'asset_chip'] },
      boundAssets: manyViews.map((asset) =>
        asset.id === 'asset_roof' ? { ...asset, referenceImageUrl: '/media/roof.png' } : asset,
      ),
    });
    expect(capped.referenceImageUrls).toHaveLength(8);
    expect(capped.referenceImageUrls[0]).toBe('/media/lin.png');
  });

  it('generates an independent videoMotionPrompt from motionPrompt or derived fields', () => {
    const explicitMotion = '镜头缓慢推近，林晚缓缓抬起下巴，雨滴掠过霓虹灯牌，微表情从犹豫转为决绝';
    const explicitResult = compileShotPrompt({
      project,
      shot: { ...shot, motionPrompt: explicitMotion },
      boundAssets: assets.map((asset) =>
        asset.id === 'asset_lin' ? { ...asset, lockPhrase: '黑色风衣，齐肩黑发' } : asset,
      ),
    });
    expect(explicitResult.videoMotionPrompt).toContain(explicitMotion);
    expect(explicitResult.videoMotionPrompt).toContain('pan_left');
    expect(explicitResult.videoMotionPrompt).toContain('measured');
    expect(explicitResult.videoMotionPrompt).toContain('4.5s');
    expect(explicitResult.videoMotionPrompt).toContain('黑色风衣，齐肩黑发');
    expect(explicitResult.videoMotionPrompt).not.toBe(explicitResult.generationPrompt);
    expect(explicitResult.videoMotionPrompt).not.toContain('single cinematic keyframe');

    const derivedResult = compileShotPrompt({ project, shot, boundAssets: assets });
    expect(derivedResult.videoMotionPrompt).toContain(shot.visualPrompt);
    expect(derivedResult.videoMotionPrompt).toContain(shot.dialogue);
    expect(derivedResult.videoMotionPrompt).toContain(shot.emotion);
    expect(derivedResult.videoMotionPrompt).toContain('pan_left');
    expect(derivedResult.videoMotionPrompt).toContain('measured');
    expect(derivedResult.videoMotionPrompt).not.toContain('Motion & action: 镜头缓慢推近');

    const fastResult = compileShotPrompt({
      project,
      shot: { ...shot, durationSec: 2, motionPrompt: '' },
      boundAssets: assets,
    });
    expect(fastResult.videoMotionPrompt).toContain('fast');

    const slowResult = compileShotPrompt({
      project,
      shot: { ...shot, durationSec: 12, motionPrompt: '' },
      boundAssets: assets,
    });
    expect(slowResult.videoMotionPrompt).toContain('slow');
  });

  it('builds deterministic Chinese blocking text from staging coordinates', () => {
    expect(buildStagingBlockingText({ placements: [], blockingText: '' })).toBe('');

    const staging = {
      roomLabel: '客厅',
      placements: [
        {
          id: 'p1',
          name: '林晚',
          kind: 'character' as const,
          x: 10,
          y: 10,
          facing: 'N' as const,
          posture: 'standing' as const,
          anchorNote: '靠窗',
        },
        {
          id: 'p2',
          name: '周沉',
          kind: 'character' as const,
          x: 50,
          y: 50,
          facing: 'E' as const,
          posture: 'sitting' as const,
        },
        {
          id: 'p3',
          name: '契约芯片',
          kind: 'prop' as const,
          x: 90,
          y: 90,
          facing: 'SW' as const,
          posture: 'lying' as const,
        },
        {
          id: 'p4',
          name: '主机位',
          kind: 'camera' as const,
          x: 35,
          y: 70,
          facing: 'NW' as const,
          posture: 'crouching' as const,
        },
      ],
      blockingText: '',
    };
    const sentence = buildStagingBlockingText(staging);
    expect(buildStagingBlockingText(staging)).toBe(sentence);
    expect(sentence).toBe(
      '开场走位（客厅）：角色「林晚」位于背景左侧（横 10%、纵 10%），站立，朝北，靠窗；角色「周沉」位于中景中央（横 50%、纵 50%），坐着，朝东；道具「契约芯片」位于前景右侧（横 90%、纵 90%），躺着，朝西南；机位「主机位」位于前景中央（横 35%、纵 70%），蹲伏，朝西北。',
    );

    const walking = buildStagingBlockingText({
      placements: [
        {
          id: 'p5',
          name: '林晚',
          kind: 'character',
          x: 34,
          y: 66,
          facing: 'W',
          posture: 'walking',
        },
      ],
      blockingText: '',
    });
    expect(walking).toBe(
      '开场走位：角色「林晚」位于中景中央（横 34%、纵 66%），行走，朝西。',
    );
  });
});
