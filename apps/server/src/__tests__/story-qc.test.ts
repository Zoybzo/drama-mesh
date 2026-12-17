import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';
import { migrate, SCHEMA_VERSION } from '../db/schema.js';
import { DEFAULT_AGENT_PROMPTS, generateProjectOutline } from '../engines/outline-engine.js';
import {
  QUALITY_RULE_CODES,
  estimateDialogueDuration,
  runEpisodeQualityCheck,
} from '../engines/quality-gate.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function expectPng(buffer: Buffer, minBytes = 1000): void {
  expect(buffer.length).toBeGreaterThan(minBytes);
  expect([...buffer.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
}

describe('Wave 4A: outline, script, quality gate and multi-view anchors', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
  }, 60_000);

  afterAll(async () => {
    await t?.cleanup();
  });

  it('migrates to schema v3 idempotently and persists Wave 4/5 fields through the store', async () => {
    // Idempotent schema migration.
    const columnsOf = (table: string): string[] =>
      t.instance.db
        .all<{ name: string }>(`PRAGMA table_info(${table})`)
        .map((column) => column.name);
    expect(columnsOf('projects')).toContain('outline');
    expect(columnsOf('scenes')).toContain('staging');
    expect(columnsOf('assets')).toEqual(
      expect.arrayContaining(['lock_phrase', 'reference_views', 'lighting_variants']),
    );
    expect(columnsOf('shots')).toEqual(
      expect.arrayContaining([
        'motion_prompt',
        'group_id',
        'trim_start_sec',
        'trim_end_sec',
        'canvas_x',
        'canvas_y',
      ]),
    );
    expect(columnsOf('render_jobs')).toContain('failed_item_ids');
    migrate(t.instance.db);
    migrate(t.instance.db);
    const versionRow = t.instance.db.get<{ user_version: number }>('PRAGMA user_version');
    expect(versionRow?.user_version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(3);

    // ProviderSettings.agentPrompts survives mergeSettings / getSettings.
    const mergedSettings = t.instance.store.mergeSettings({
      agentPrompts: {
        ...DEFAULT_AGENT_PROMPTS,
        outline_architect: '自定义大纲提示词',
        script_writer: '自定义编剧提示词',
      },
    });
    expect(mergedSettings.agentPrompts?.outline_architect).toBe('自定义大纲提示词');
    expect(mergedSettings.agentPrompts?.script_writer).toBe('自定义编剧提示词');
    t.instance.store.saveSettings(mergedSettings);
    const reloadedSettings = t.instance.store.getSettings();
    expect(reloadedSettings.agentPrompts?.outline_architect).toBe('自定义大纲提示词');
    expect(reloadedSettings.agentPrompts?.storyboard_director).toBe(
      DEFAULT_AGENT_PROMPTS.storyboard_director,
    );

    const { project, episode } = t.instance.store.createProject(
      {
        title: 'Schema v3 持久化测试',
        logline: '测试大纲与场次调度持久化',
        genre: '都市',
        visualStyle: '电影感都市',
        aspectRatio: '9:16',
      },
      '测试导演',
    );

    // Project.outline update / clear / re-set.
    const generated = await generateProjectOutline(
      {
        sourceText: '林夏在婚礼现场发现未婚夫周沉与闺蜜苏蔓的合照，她决定在订婚宴上反击。',
        targetEpisodes: 2,
      },
      t.instance.store.getSettings(),
    );
    const withOutline = t.instance.store.updateProject(project.id, { outline: generated.outline });
    expect(withOutline?.outline?.episodes).toHaveLength(2);
    expect(withOutline?.outline?.coreConflict.length).toBeGreaterThan(0);
    const cleared = t.instance.store.updateProject(project.id, { outline: null });
    expect(cleared?.outline).toBeUndefined();
    t.instance.store.updateProject(project.id, { outline: generated.outline });
    expect(t.instance.store.getProject(project.id)?.outline?.episodes[0]?.cliffhanger).toBeTruthy();

    // Scene staging + auto-generated blocking text.
    const scene = t.instance.store.createScene(
      episode.id,
      {
        orderIndex: 0,
        heading: '第1场 · 内景 · 宴会厅 · 夜',
        location: '宴会厅',
        timeOfDay: '夜',
        action: '林夏握紧手机，缓缓走向舞台。',
        dialogueLines: [
          { speaker: '林夏', emotion: '冷冽', text: '今天，该算总账了。' },
        ],
        notes: '',
        staging: {
          roomLabel: '宴会厅',
          widthRatio: 1.6,
          heightRatio: 1,
          placements: [
            {
              name: '林夏',
              kind: 'character',
              x: 0.25,
              y: 0.72,
              facing: 'E',
              posture: 'standing',
            },
            {
              name: '摄像机',
              kind: 'camera',
              x: 0.5,
              y: 0.15,
              facing: 'S',
              posture: 'standing',
            },
          ],
        },
      },
      '测试导演',
    );
    expect(scene.staging?.placements).toHaveLength(2);
    expect(scene.staging?.placements[0]?.id).toBeTruthy();
    expect(scene.staging?.placements[1]?.id).toBeTruthy();
    expect(scene.staging?.blockingText.length).toBeGreaterThan(0);
    expect(scene.staging?.blockingText).toContain('林夏');

    const updatedScene = t.instance.store.updateScene(
      scene.id,
      {
        staging: {
          ...scene.staging!,
          blockingText: '',
          placements: [
            ...scene.staging!.placements,
            {
              name: '周沉',
              kind: 'character',
              x: 0.7,
              y: 0.6,
              facing: 'W',
              posture: 'walking',
            },
          ],
        },
      },
      '测试导演',
    );
    expect(updatedScene?.staging?.placements).toHaveLength(3);
    expect(updatedScene?.staging?.blockingText).toContain('周沉');

    // Asset lockPhrase / referenceViews / lightingVariants + front_anchor consistency.
    const asset = t.instance.store.createAsset(
      project.id,
      {
        type: 'character',
        name: '林夏',
        summary: '女主',
        appearancePrompt: '黑色长发，米色风衣',
        consistencySeed: 'seed-linxia',
        voiceProfile: '清冷',
        referenceImageUrl: '',
        wardrobes: [{ name: '通勤装', description: '米色风衣' }],
        tags: ['女主'],
        lockPhrase: '黑色长发与米色风衣',
        referenceViews: [
          {
            kind: 'front_anchor',
            label: '正面锚点',
            imageUrl: '/media/front-v1.png',
            stale: false,
          },
        ],
        lightingVariants: ['黄昏暖光', '冷色夜景'],
      },
      '测试导演',
    );
    expect(asset.lockPhrase).toBe('黑色长发与米色风衣');
    expect(asset.referenceViews?.[0]?.id).toBeTruthy();
    expect(asset.referenceImageUrl).toBe('/media/front-v1.png');
    expect(asset.lightingVariants).toEqual(['黄昏暖光', '冷色夜景']);

    const updatedAsset = t.instance.store.updateAsset(
      asset.id,
      {
        referenceViews: [
          {
            kind: 'front_anchor',
            label: '正面锚点',
            imageUrl: '/media/front-v2.png',
            stale: false,
          },
          {
            kind: 'closeup',
            label: '面部特写',
            imageUrl: '/media/closeup.png',
            stale: true,
          },
          { kind: 'back', label: '背面', imageUrl: '/media/back.png' },
        ],
      },
      '测试导演',
    );
    expect(updatedAsset?.referenceImageUrl).toBe('/media/front-v2.png');
    expect(updatedAsset?.referenceViews?.find((view) => view.kind === 'closeup')?.stale).toBe(true);
    expect(
      t.instance.store.getAsset(asset.id)?.referenceViews?.filter((view) => view.stale === true),
    ).toHaveLength(1);

    const syncedAsset = t.instance.store.updateAsset(
      asset.id,
      { referenceImageUrl: '/media/front-v3.png' },
      '测试导演',
    );
    expect(syncedAsset?.referenceImageUrl).toBe('/media/front-v3.png');
    expect(
      syncedAsset?.referenceViews?.find((view) => view.kind === 'front_anchor')?.imageUrl,
    ).toBe('/media/front-v3.png');

    // Shot Wave 4 fields.
    const shot = t.instance.store.createShot(
      episode.id,
      {
        sceneId: scene.id,
        title: '开场反击镜头',
        shotSize: 'CU',
        cameraMove: 'push_in',
        durationSec: 3.6,
        transition: 'cut',
        visualPrompt: '林夏站在宴会厅舞台前，暖光勾勒侧脸',
        negativePrompt: '',
        dialogue: '今天，该算总账了。',
        speakerAssetId: asset.id,
        emotion: '冷冽',
        boundAssetIds: [asset.id],
        orderIndex: 0,
        status: 'draft',
        motionPrompt: '镜头缓慢推近，风衣下摆轻晃，林夏眼神渐冷',
        groupId: 'group-opening',
        trimStartSec: 0.4,
        trimEndSec: 3.1,
        canvasX: 120,
        canvasY: 240,
      },
      '测试导演',
    );
    expect(shot.motionPrompt).toBe('镜头缓慢推近，风衣下摆轻晃，林夏眼神渐冷');
    expect(shot.groupId).toBe('group-opening');
    expect(shot.trimStartSec).toBe(0.4);
    expect(shot.trimEndSec).toBe(3.1);
    expect(shot.canvasX).toBe(120);
    expect(shot.canvasY).toBe(240);

    const updatedShot = t.instance.store.updateShot(
      shot.id,
      {
        groupId: null,
        trimStartSec: 0.8,
        trimEndSec: 3.5,
        canvasX: 180,
        canvasY: 320,
        motionPrompt: '镜头快速推近并轻微手持晃动',
      },
      '测试导演',
    );
    expect(updatedShot?.groupId).toBeUndefined();
    expect(updatedShot?.trimStartSec).toBe(0.8);
    expect(updatedShot?.trimEndSec).toBe(3.5);
    expect(updatedShot?.canvasX).toBe(180);
    expect(updatedShot?.canvasY).toBe(320);
    expect(updatedShot?.motionPrompt).toBe('镜头快速推近并轻微手持晃动');

    // RenderJob.failedItemIds.
    const job = t.instance.store.createJob({
      projectId: project.id,
      episodeId: episode.id,
      type: 'episode_mp4',
      totalItems: 3,
    });
    const updatedJob = t.instance.store.updateJob(job.id, {
      failedItemIds: ['shot-1', 'shot-3'],
    });
    expect(updatedJob?.failedItemIds).toEqual(['shot-1', 'shot-3']);
  });

  it('generates and persists a project outline, then writes an episode script with auto breakdown', async () => {
    const headers = actorHeaders('编剧');
    const created = await api<any>(t.baseUrl, 'POST', '/api/projects', {
      headers,
      body: {
        title: '订婚宴反击',
        logline: '被背叛的女主在订婚宴当众反击',
        genre: '都市复仇',
        visualStyle: '电影感都市',
        aspectRatio: '9:16',
      },
    });
    expect(created.status).toBe(201);
    const projectId = created.body.project.id as string;

    const sourceText = [
      '林夏在婚纱店试衣时，意外发现未婚夫周沉与闺蜜苏蔓的亲密照片。',
      '她强忍泪水，决定在三天后的订婚宴上公开真相。',
      '宴会厅里，周沉正要致辞，林夏走上舞台，把照片投在大屏幕上。',
      '苏蔓慌乱阻止，林夏却拿出股权转让协议，宣布自己才是公司最大股东。',
    ].join('\n');

    const outlineRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${projectId}/ai/generate-outline`,
      {
        headers,
        body: { sourceText, targetEpisodes: 3, genre: '都市复仇' },
      },
    );
    expect(outlineRes.status).toBe(200);
    expect(outlineRes.body.engine).toBe('local_studio');
    expect(outlineRes.body.revision).toBeGreaterThan(0);
    const outline = outlineRes.body.outline;
    expect(outline.episodes).toHaveLength(3);
    expect(outline.coreConflict.length).toBeGreaterThan(0);
    expect(outline.adaptationNotes.length).toBeGreaterThan(0);
    expect(outline.characters.length).toBeGreaterThan(0);
    expect(outline.hookTable.length).toBeGreaterThan(0);
    expect(outline.assetHints.length).toBeGreaterThan(0);
    for (const episode of outline.episodes) {
      expect(episode.title.length).toBeGreaterThan(0);
      expect(episode.summary.length).toBeGreaterThan(0);
      expect(episode.cliffhanger.length).toBeGreaterThan(0);
    }
    expect(outlineRes.body.project.outline.episodes).toHaveLength(3);

    // Missing outline guard.
    const missingOutline = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${projectId}/ai/generate-episode-script`,
      { headers, body: { episodeNumber: 99 } },
    );
    expect(missingOutline.status).toBe(400);

    const scriptRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${projectId}/ai/generate-episode-script`,
      { headers, body: { episodeNumber: 1, autoBreakdown: true } },
    );
    expect(scriptRes.status).toBe(200);
    expect(scriptRes.body.episodeNumber).toBe(1);
    expect(scriptRes.body.title.length).toBeGreaterThan(0);
    expect(scriptRes.body.engine).toBe('local_studio');
    expect(scriptRes.body.scriptText).toMatch(/第\d+-\d+场/);
    expect(scriptRes.body.scriptText).toMatch(/[（(].+[）)]：/);

    const breakdown = scriptRes.body.breakdown;
    expect(breakdown).toBeTruthy();
    expect(breakdown.episode.episodeNumber).toBe(1);
    expect(breakdown.scenes.length).toBeGreaterThan(0);
    expect(breakdown.createdShots.length).toBeGreaterThan(0);
    expect(breakdown.createdAssets.length).toBeGreaterThan(0);

    // Everything is persisted and visible in the project bundle.
    const bundleRes = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.body.project.outline.episodes).toHaveLength(3);
    expect(
      bundleRes.body.episodes.some((episode: any) => episode.id === breakdown.episode.id),
    ).toBe(true);
    expect(
      bundleRes.body.scenes.some((scene: any) => scene.episodeId === breakdown.episode.id),
    ).toBe(true);
    expect(
      bundleRes.body.shots.some((shot: any) => shot.episodeId === breakdown.episode.id),
    ).toBe(true);
  });

  it('runs all 15 deterministic quality rules and auto-fixes mechanical issues', async () => {
    // Empty episode exposes EP_NO_SCENES + EP_NO_SHOTS.
    const emptyCreated = t.instance.store.createProject(
      {
        title: '空剧集质检',
        logline: '',
        genre: '都市',
        visualStyle: '电影感都市',
        aspectRatio: '9:16',
      },
      '测试导演',
    );
    const emptyReport = runEpisodeQualityCheck(
      {
        project: emptyCreated.project,
        episode: emptyCreated.episode,
        scenes: [],
        shots: [],
        assets: [],
      },
      emptyCreated.episode.id,
    );
    const emptyCodes = new Set(emptyReport.issues.map((issue) => issue.ruleCode));
    expect(emptyCodes.has(QUALITY_RULE_CODES.EP_NO_SCENES)).toBe(true);
    expect(emptyCodes.has(QUALITY_RULE_CODES.EP_NO_SHOTS)).toBe(true);
    expect(emptyReport.errorCount).toBe(2);
    expect(emptyReport.score).toBe(76);
    expect(emptyReport.passed).toBe(false);

    // Main scenario collects the remaining 13 rules.
    const { project, episode } = t.instance.store.createProject(
      {
        title: '质量门 15 规则',
        logline: '构造所有确定性质量问题',
        genre: '都市',
        visualStyle: '电影感都市',
        aspectRatio: '9:16',
      },
      '测试导演',
    );
    const scene = t.instance.store.createScene(
      episode.id,
      {
        orderIndex: 0,
        heading: '第1场 · 内景 · 走廊 · 夜',
        location: '走廊',
        timeOfDay: '夜',
        action: '林夏独自站在走廊尽头。',
        dialogueLines: [{ speaker: '林夏', emotion: '平静', text: '你终于来了。' }],
        notes: '',
      },
      '测试导演',
    );

    const charAsset = t.instance.store.createAsset(
      project.id,
      {
        type: 'character',
        name: '林夏',
        summary: '女主',
        appearancePrompt: '黑色长发，身着米色风衣，眼神冷冽',
        consistencySeed: 'seed-linxia',
        voiceProfile: '清冷',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['女主'],
        lockPhrase: '',
        referenceViews: [
          {
            kind: 'closeup',
            label: '面部特写',
            imageUrl: '/media/stale-closeup.png',
            stale: true,
          },
        ],
      },
      '测试导演',
    );

    const shotA = t.instance.store.createShot(
      episode.id,
      {
        sceneId: scene.id,
        title: '未绑定说话人镜头',
        shotSize: 'CU',
        cameraMove: 'push_in',
        durationSec: 4,
        transition: 'cut',
        visualPrompt: '林夏站在走廊尽头，冷色顶光',
        negativePrompt: '',
        dialogue: '你终于来了。',
        speakerAssetId: charAsset.id,
        emotion: '冷冽',
        boundAssetIds: [],
        orderIndex: 0,
        status: 'draft',
        motionPrompt: '',
      },
      '测试导演',
    );

    const longDialogue = '这二十个字的台词需要更长的镜头时间才能说完';
    expect(estimateDialogueDuration(longDialogue)).toBeGreaterThan(1.25);
    const shotB = t.instance.store.createShot(
      episode.id,
      {
        sceneId: scene.id,
        title: '悬空绑定超短镜头',
        shotSize: 'WS',
        cameraMove: 'static',
        durationSec: 1,
        transition: 'cut',
        visualPrompt: '',
        negativePrompt: '',
        dialogue: longDialogue,
        speakerAssetId: null,
        emotion: '紧张',
        boundAssetIds: [],
        orderIndex: 1,
        status: 'draft',
        motionPrompt: '',
      },
      '测试导演',
    );
    // Simulate a legacy/corrupt row with a dangling binding that the quality gate should repair.
    t.instance.db.run(
      'UPDATE shots SET bound_asset_ids = ? WHERE id = ?',
      JSON.stringify(['ghost-asset-id']),
      shotB.id,
    );

    const checkRes = await api<any>(t.baseUrl, 'GET', `/api/episodes/${episode.id}/quality-check`);
    expect(checkRes.status).toBe(200);
    const before = checkRes.body.report;
    expect(before.episodeId).toBe(episode.id);
    expect(before.passed).toBe(false);
    expect(before.errorCount).toBe(4);
    expect(before.warningCount).toBe(9);
    expect(before.infoCount).toBe(3);
    expect(before.score).toBe(13);
    expect(before.score).toBe(
      Math.max(
        0,
        100 - before.errorCount * 12 - before.warningCount * 4 - before.infoCount * 1,
      ),
    );

    const codes = new Set(before.issues.map((issue: any) => issue.ruleCode));
    const expectedCodes = [
      QUALITY_RULE_CODES.EP_MISSING_OPENING_HOOK,
      QUALITY_RULE_CODES.SCENE_NO_STAGING,
      QUALITY_RULE_CODES.ASSET_MISSING_REF_IMAGE,
      QUALITY_RULE_CODES.ASSET_STALE_VIEWS,
      QUALITY_RULE_CODES.CHAR_MISSING_LOCK_PHRASE,
      QUALITY_RULE_CODES.SHOT_UNBOUND_SPEAKER,
      QUALITY_RULE_CODES.SHOT_DANGLING_ASSET,
      QUALITY_RULE_CODES.SHOT_DURATION_PACING,
      QUALITY_RULE_CODES.SHOT_DIALOGUE_DURATION_MISMATCH,
      QUALITY_RULE_CODES.SHOT_EMPTY_VISUAL_PROMPT,
      QUALITY_RULE_CODES.SHOT_MISSING_MOTION_PROMPT,
      QUALITY_RULE_CODES.SHOT_MISSING_START_FRAME,
      QUALITY_RULE_CODES.SHOT_MISSING_DIALOGUE_AUDIO,
    ];
    for (const code of expectedCodes) {
      expect(codes.has(code), `expected quality rule ${code}`).toBe(true);
    }
    // Union of empty scenario + main scenario covers all 15 rules.
    const allCodes = new Set([...emptyCodes, ...codes]);
    expect(allCodes.size).toBe(15);

    const unboundIssue = before.issues.find(
      (issue: any) => issue.ruleCode === QUALITY_RULE_CODES.SHOT_UNBOUND_SPEAKER,
    );
    expect(unboundIssue).toMatchObject({
      severity: 'error',
      stage: 'storyboard',
      entityType: 'shot',
      entityId: shotA.id,
      autoFixable: true,
      autoFixAction: 'bind_speaker_asset',
    });
    const hookIssue = before.issues.find(
      (issue: any) => issue.ruleCode === QUALITY_RULE_CODES.EP_MISSING_OPENING_HOOK,
    );
    expect(hookIssue).toMatchObject({
      severity: 'warning',
      stage: 'script',
      autoFixable: false,
    });

    const beforeRevision = t.instance.store.getProject(project.id)!.revision;
    const fixRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episode.id}/quality-check/auto-fix`,
      { headers: actorHeaders('制片'), body: {} },
    );
    expect(fixRes.status).toBe(200);
    expect(fixRes.body.fixedCount).toBeGreaterThanOrEqual(3);
    expect(fixRes.body.fixedNotes).toHaveLength(fixRes.body.fixedCount);
    expect(fixRes.body.revision).toBeGreaterThan(beforeRevision);
    const after = fixRes.body.report;
    expect(after.errorCount).toBeLessThan(before.errorCount);
    expect(after.score).toBeGreaterThan(before.score);
    expect(after.errorCount).toBe(2);
    expect(after.score).toBe(
      Math.max(
        0,
        100 - after.errorCount * 12 - after.warningCount * 4 - after.infoCount * 1,
      ),
    );

    const afterCodes = new Set(after.issues.map((issue: any) => issue.ruleCode));
    for (const fixedCode of [
      QUALITY_RULE_CODES.CHAR_MISSING_LOCK_PHRASE,
      QUALITY_RULE_CODES.SHOT_UNBOUND_SPEAKER,
      QUALITY_RULE_CODES.SHOT_DANGLING_ASSET,
      QUALITY_RULE_CODES.SHOT_DURATION_PACING,
      QUALITY_RULE_CODES.SHOT_DIALOGUE_DURATION_MISMATCH,
      QUALITY_RULE_CODES.SHOT_MISSING_MOTION_PROMPT,
    ]) {
      expect(afterCodes.has(fixedCode), `${fixedCode} should be fixed`).toBe(false);
    }
    // Non-auto-fixable issues stay reported.
    expect(afterCodes.has(QUALITY_RULE_CODES.SHOT_EMPTY_VISUAL_PROMPT)).toBe(true);
    expect(afterCodes.has(QUALITY_RULE_CODES.ASSET_MISSING_REF_IMAGE)).toBe(true);

    const fixedChar = t.instance.store.getAsset(charAsset.id)!;
    expect(fixedChar.lockPhrase.trim().length).toBeGreaterThan(0);
    const fixedShotA = t.instance.store.getShot(shotA.id)!;
    expect(fixedShotA.boundAssetIds).toContain(charAsset.id);
    expect(fixedShotA.motionPrompt.trim().length).toBeGreaterThan(0);
    const fixedShotB = t.instance.store.getShot(shotB.id)!;
    expect(fixedShotB.boundAssetIds).not.toContain('ghost-asset-id');
    expect(fixedShotB.durationSec).toBeGreaterThanOrEqual(1.5);
    expect(fixedShotB.durationSec).toBeLessThanOrEqual(8);
    expect(fixedShotB.motionPrompt.trim().length).toBeGreaterThan(0);
  });

  it('generates multi-view asset anchors and marks derived views stale when the front anchor changes', async () => {
    const headers = actorHeaders('美术指导');
    const { project } = t.instance.store.createProject(
      {
        title: '多视图锚点测试',
        logline: '角色多视图生成',
        genre: '都市',
        visualStyle: '电影感都市',
        aspectRatio: '9:16',
      },
      '美术指导',
    );
    const asset = t.instance.store.createAsset(
      project.id,
      {
        type: 'character',
        name: '苏念',
        summary: '女主',
        appearancePrompt: '银白短发，黑色夹克，左耳银色耳钉',
        consistencySeed: 'seed-sunian',
        voiceProfile: '冷静',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['女主'],
        lockPhrase: '银白短发与黑色夹克',
      },
      '美术指导',
    );

    const frontRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/assets/${asset.id}/generate-view`,
      { headers, body: { kind: 'front_anchor' } },
    );
    expect(frontRes.status).toBe(200);
    expect(frontRes.body.engine).toBe('local_studio');
    expect(frontRes.body.imageUrl).toMatch(/^\/media\//);
    expect(frontRes.body.view.kind).toBe('front_anchor');
    expect(frontRes.body.view.label).toBe('正面锚点');
    expect(frontRes.body.view.stale).toBe(false);
    expect(frontRes.body.asset.referenceImageUrl).toBe(frontRes.body.imageUrl);
    expect(frontRes.body.asset.referenceViews).toHaveLength(1);
    expect(frontRes.body.revision).toBeGreaterThan(0);
    const frontImage = await fetch(`${t.baseUrl}${frontRes.body.imageUrl}`);
    expect(frontImage.status).toBe(200);
    expectPng(Buffer.from(await frontImage.arrayBuffer()));
    const frontUrl = frontRes.body.imageUrl as string;

    const closeupRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/assets/${asset.id}/generate-view`,
      { headers, body: { kind: 'closeup' } },
    );
    expect(closeupRes.status).toBe(200);
    expect(closeupRes.body.engine).toBe('local_studio');
    expect(closeupRes.body.view.kind).toBe('closeup');
    expect(closeupRes.body.view.stale).toBe(false);
    expect(closeupRes.body.asset.referenceImageUrl).toBe(frontUrl);
    expect(
      closeupRes.body.asset.referenceViews.map((view: any) => view.kind).sort(),
    ).toEqual(['closeup', 'front_anchor']);
    expect(
      closeupRes.body.asset.referenceViews.find((view: any) => view.kind === 'front_anchor').stale,
    ).toBe(false);

    // Regenerating the front anchor updates referenceImageUrl and marks existing derived views stale.
    const frontAgainRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/assets/${asset.id}/generate-view`,
      { headers, body: { kind: 'front_anchor', label: '正面新锚点' } },
    );
    expect(frontAgainRes.status).toBe(200);
    expect(frontAgainRes.body.imageUrl).not.toBe(frontUrl);
    expect(frontAgainRes.body.asset.referenceImageUrl).toBe(frontAgainRes.body.imageUrl);
    const views = frontAgainRes.body.asset.referenceViews as any[];
    const frontView = views.find((view) => view.kind === 'front_anchor');
    const closeupView = views.find((view) => view.kind === 'closeup');
    expect(frontView.label).toBe('正面新锚点');
    expect(frontView.stale).toBe(false);
    expect(frontView.imageUrl).toBe(frontAgainRes.body.imageUrl);
    expect(closeupView.stale).toBe(true);
    expect(closeupView.imageUrl).toBe(closeupRes.body.imageUrl);

    const persisted = t.instance.store.getAsset(asset.id)!;
    expect(persisted.referenceImageUrl).toBe(frontAgainRes.body.imageUrl);
    expect(
      persisted.referenceViews?.find((view) => view.kind === 'closeup')?.stale,
    ).toBe(true);

    // Derivative view regenerated after the new front anchor is fresh again.
    const refreshedCloseupRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/assets/${asset.id}/generate-view`,
      { headers, body: { kind: 'closeup' } },
    );
    expect(refreshedCloseupRes.status).toBe(200);
    expect(refreshedCloseupRes.body.view.stale).toBe(false);
    expect(
      refreshedCloseupRes.body.asset.referenceViews.find((view: any) => view.kind === 'closeup')
        .stale,
    ).toBe(false);
    expect(
      refreshedCloseupRes.body.asset.referenceViews.find((view: any) => view.kind === 'front_anchor')
        .stale,
    ).toBe(false);
  });
});
