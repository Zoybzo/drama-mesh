import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AgentCrewOperation,
  AgentCrewPlan,
  BenchmarkAnalysisReport,
  ProjectBundle,
} from '@drama-mesh/shared';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

const FFMPEG_AVAILABLE =
  spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 &&
  spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0;

function createProjectBundle(t: TestApp, title: string): {
  projectId: string;
  episodeId: string;
  bundle: ProjectBundle;
} {
  const store = t.instance.store;
  const { project, episode } = store.createProject(
    {
      title,
      logline: '订婚宴上，女主发现未婚夫与闺蜜的隐秘背叛，当众反击并开启复仇。',
      genre: '都市情感',
      visualStyle: '电影感冷调夜景',
      aspectRatio: '9:16',
    },
    '测试导演',
  );
  return { projectId: project.id, episodeId: episode.id, bundle: store.getBundle(project.id)! };
}

function seedCrewProject(t: TestApp): {
  projectId: string;
  episodeId: string;
  scene1Id: string;
  scene2Id: string;
  charAId: string;
  charBId: string;
  shotIds: string[];
} {
  const store = t.instance.store;
  const { projectId, episodeId } = createProjectBundle(t, '订婚宴反转');
  const episode = store.getEpisodeContext(episodeId)!.episode;
  store.updateEpisode(episodeId, {
    title: '第1集 订婚宴反转',
    synopsis: '林夏在订婚宴上发现周沉与苏蔓的背叛，决定当众反击。',
  });
  const scene1 = store.createScene(
    episodeId,
    {
      orderIndex: 0,
      heading: '酒店宴会厅·订婚宴',
      location: '酒店宴会厅',
      timeOfDay: '夜',
      action: '林夏端着香槟走上台，却发现未婚夫周沉与闺蜜苏蔓的亲密合照。',
      dialogueLines: [
        { speaker: '林夏', emotion: '震惊', text: '你们什么时候开始的？' },
        { speaker: '周沉', emotion: '慌乱', text: '夏夏，你听我解释。' },
      ],
      hookTag: null,
      notes: '',
    },
    '测试编剧',
  );
  const scene2 = store.createScene(
    episodeId,
    {
      orderIndex: 1,
      heading: '酒店走廊·对峙',
      location: '酒店走廊',
      timeOfDay: '夜',
      action: '苏蔓追上林夏，试图挽回局面，却被林夏当众揭穿。',
      dialogueLines: [{ speaker: '苏蔓', emotion: '委屈', text: '我们是真心相爱的。' }],
      hookTag: null,
      notes: '',
    },
    '测试编剧',
  );
  const charA = store.createAsset(
    projectId,
    {
      type: 'character',
      name: '林夏',
      summary: '外柔内刚的豪门千金，发现背叛后冷静反击。',
      appearancePrompt: '黑色长直发，酒红色丝绒礼服，珍珠耳环，妆容精致克制',
      consistencySeed: '',
      voiceProfile: '清冷坚定的青年女声',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['女主'],
    },
    '测试美术',
  );
  const charB = store.createAsset(
    projectId,
    {
      type: 'character',
      name: '周沉',
      summary: '表面温文尔雅的未婚夫，实则摇摆自私。',
      appearancePrompt: '深灰西装，金丝边眼镜，短背头，神情局促',
      consistencySeed: '',
      voiceProfile: '温润却心虚的青年男声',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['男主'],
    },
    '测试美术',
  );
  const shotDurations = [6, 5, 4.5];
  const shotIds: string[] = [];
  for (let index = 0; index < shotDurations.length; index += 1) {
    const amount = shotDurations[index]!;
    const sceneId = index < 2 ? scene1.id : scene2.id;
    const shot = store.createShot(
      episodeId,
      {
        sceneId,
        title: `镜头 ${index + 1}`,
        shotSize: index === 0 ? 'WS' : index === 1 ? 'CU' : 'MS',
        cameraMove: index === 0 ? 'push_in' : 'static',
        durationSec: amount,
        transition: 'cut',
        visualPrompt: `${index === 0 ? '宴会厅全景，林夏走上台' : index === 1 ? '林夏震惊特写' : '走廊对峙中景'}，电影感冷调夜景，9:16 竖屏。`,
        negativePrompt: '低清晰度，畸形手指',
        dialogue: index === 1 ? '你们什么时候开始的？' : '',
        speakerAssetId: index === 0 ? charA.id : index === 1 ? charA.id : charB.id,
        emotion: index === 0 ? '期待' : index === 1 ? '震惊' : '心虚',
        boundAssetIds: index === 1 ? [charA.id, charB.id] : [charA.id],
        wardrobeId: null,
        orderIndex: index,
        status: 'draft',
        motionPrompt: index === 0 ? '镜头缓推，人群衣摆轻动，画面稳定。' : '',
        groupId: null,
      },
      '测试分镜',
    );
    shotIds.push(shot.id);
  }
  // Keep the seeded episode reference stable even if the default episode title changes.
  expect(episode.episodeNumber).toBeGreaterThanOrEqual(1);
  return {
    projectId,
    episodeId,
    scene1Id: scene1.id,
    scene2Id: scene2.id,
    charAId: charA.id,
    charBId: charB.id,
    shotIds,
  };
}

function ffmpegRun(args: string[]): void {
  const result = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed: ${result.stderr || result.stdout}`);
  }
}

describe('Wave 5A agent crew orchestrator', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
  });
  afterAll(async () => {
    await t.cleanup();
  });

  it('plans a 4-agent studio run offline, previews it, then applies atomic operations', async () => {
    const seeded = seedCrewProject(t);
    const store = t.instance.store;
    const beforeBundle = store.getBundle(seeded.projectId)!;
    const beforeRevision = beforeBundle.project.revision;

    const runResponse = await api(t.baseUrl, 'POST', `/api/projects/${seeded.projectId}/agent-crew/run`, {
      headers: actorHeaders('总制片人'),
      body: {
        instruction:
          '把第1集节奏加快、前3秒加强反转钩子、补齐所有角色的连戏锁与动态提示词',
        episodeId: seeded.episodeId,
      },
    });
    expect(runResponse.status).toBe(200);
    expect(runResponse.body.applied).toBeUndefined();
    const plan = runResponse.body.plan as AgentCrewPlan;
    expect(plan.engine).toBe('local_studio');
    expect(plan.episodeId).toBe(seeded.episodeId);
    expect(plan.steps.map((step) => step.agent)).toEqual([
      'script_writer',
      'art_director',
      'storyboard_director',
      'quality_reviewer',
    ]);
    expect(plan.steps.every((step) => step.status === 'completed')).toBe(true);
    expect(plan.steps.every((step) => step.summary.length > 0)).toBe(true);

    const kinds = new Set(plan.operations.map((operation) => operation.op));
    expect(kinds.has('update_scene')).toBe(true);
    expect(kinds.has('update_asset')).toBe(true);
    expect(kinds.has('update_shot')).toBe(true);
    expect(plan.operations.length).toBeGreaterThanOrEqual(5);

    // Preview does not mutate project state.
    const previewBundle = store.getBundle(seeded.projectId)!;
    expect(previewBundle.project.revision).toBe(beforeRevision);
    expect(previewBundle.scenes.find((scene) => scene.id === seeded.scene1Id)?.hookTag ?? null).toBeNull();
    expect(previewBundle.assets.find((asset) => asset.id === seeded.charAId)?.lockPhrase ?? '').toBe('');
    expect(previewBundle.shots.find((shot) => shot.id === seeded.shotIds[0]!)?.durationSec).toBe(6);

    const applyResponse = await api(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/agent-crew/apply`,
      {
        headers: actorHeaders('总制片人'),
        body: { episodeId: seeded.episodeId, operations: plan.operations },
      },
    );
    expect(applyResponse.status).toBe(200);
    expect(applyResponse.body.appliedCount).toBe(plan.operations.length);
    expect(applyResponse.body.revision).toBeGreaterThan(beforeRevision);
    expect(Array.isArray(applyResponse.body.notes)).toBe(true);

    const appliedBundle = store.getBundle(seeded.projectId)!;
    const firstScene = appliedBundle.scenes.find((scene) => scene.id === seeded.scene1Id)!;
    expect(firstScene.hookTag).toContain('前3秒');
    expect(firstScene.hookTag).toContain('反转');
    expect(firstScene.notes).toContain('开场钩子');

    const charA = appliedBundle.assets.find((asset) => asset.id === seeded.charAId)!;
    const charB = appliedBundle.assets.find((asset) => asset.id === seeded.charBId)!;
    expect(charA.lockPhrase.trim().length).toBeGreaterThan(0);
    expect(charB.lockPhrase.trim().length).toBeGreaterThan(0);
    expect(charA.lockPhrase).toContain('黑色长直发');

    for (const shotId of seeded.shotIds) {
      const shot = appliedBundle.shots.find((item) => item.id === shotId)!;
      expect(shot.durationSec).toBeLessThan(6);
      expect(shot.motionPrompt.trim().length).toBeGreaterThan(0);
    }
    const activities = store.listActivities(seeded.projectId, 20);
    expect(activities.length).toBeGreaterThanOrEqual(plan.operations.length);
  });

  it('supports applyImmediately with create scene, create asset, add shots and grouping', async () => {
    const seeded = seedCrewProject(t);
    const store = t.instance.store;
    const beforeShots = store.listShotsByEpisode(seeded.episodeId).length;

    const response = await api(t.baseUrl, 'POST', `/api/projects/${seeded.projectId}/agent-crew/run`, {
      headers: actorHeaders('执行导演'),
      body: {
        instruction: '新建角色顾沉、新建场次医院走廊、加2个镜头，把分镜按连贯场次编组',
        episodeId: seeded.episodeId,
        applyImmediately: true,
      },
    });
    expect(response.status).toBe(200);
    const plan = response.body.plan as AgentCrewPlan;
    const operationKinds = plan.operations.map((operation) => operation.op as string);
    expect(operationKinds).toContain('create_asset');
    expect(operationKinds).toContain('create_scene');
    expect(operationKinds.filter((kind) => kind === 'create_shot')).toHaveLength(2);
    expect(operationKinds).toContain('reorder_shots');
    expect(operationKinds).toContain('update_shot');
    expect(operationKinds.indexOf('reorder_shots')).toBeLessThan(operationKinds.indexOf('create_shot'));
    expect(response.body.applied).toBeDefined();
    expect(response.body.applied.appliedCount).toBe(plan.operations.length);
    expect(Array.isArray(response.body.applied.notes)).toBe(true);

    const bundle = store.getBundle(seeded.projectId)!;
    const createdAsset = bundle.assets.find((asset) => asset.name === '顾沉');
    expect(createdAsset).toBeDefined();
    expect(createdAsset?.type).toBe('character');
    const createdScene = bundle.scenes.find((scene) => scene.location === '医院走廊');
    expect(createdScene).toBeDefined();
    const shots = store.listShotsByEpisode(seeded.episodeId);
    expect(shots.length).toBe(beforeShots + 2);
    const groupIds = shots.map((shot) => shot.groupId).filter((value): value is string => Boolean(value));
    expect(groupIds.length).toBe(shots.length);
    expect(groupIds.every((groupId) => groupId.startsWith(`GROUP-EP${bundle.episodes[0]!.episodeNumber}-S`))).toBe(true);
    const newShots = shots.filter((shot) => shot.title.includes('补拍镜头'));
    expect(newShots).toHaveLength(2);
    expect(newShots.every((shot) => shot.groupId?.startsWith('GROUP-EP'))).toBe(true);
  });
});

describe('Wave 5A benchmark video breakdown engine', () => {
  let t: TestApp;
  let tmpDir: string;
  let concatVideoPath: string;
  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'benchmark-video-'));
    concatVideoPath = path.join(tmpDir, 'benchmark.mp4');
    if (FFMPEG_AVAILABLE) {
      ffmpegRun([
        '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=1.5:r=25',
        '-f', 'lavfi', '-i', 'color=c=white:s=320x240:d=3:r=25',
        '-f', 'lavfi', '-i', 'color=c=red:s=320x240:d=1.2:r=25',
        '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=6.3:r=25',
        '-filter_complex', '[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]',
        '-map', '[v]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        concatVideoPath,
      ]);
    }
  });
  afterAll(async () => {
    await t.cleanup();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('extracts real scene cuts, pacing distribution and episode gap notes from an uploaded video', async () => {
    if (!FFMPEG_AVAILABLE) {
      expect(FFMPEG_AVAILABLE).toBe(true);
      return;
    }
    const seeded = seedCrewProject(t);
    const shots = t.instance.store.listShotsByEpisode(seeded.episodeId);
    // Adjust seeded shots to long takes so comparison produces clear pacing gaps.
    t.instance.store.updateShot(shots[0]!.id, { durationSec: 6 }, '测试分镜');
    t.instance.store.updateShot(shots[1]!.id, { durationSec: 6 }, '测试分镜');
    t.instance.store.updateShot(shots[2]!.id, { durationSec: 5 }, '测试分镜');

    const form = new FormData();
    form.append(
      'file',
      new Blob([readFileSync(concatVideoPath)], { type: 'video/mp4' }),
      'benchmark.mp4',
    );
    form.append('episodeId', seeded.episodeId);
    const response = await api(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/benchmark/analyze`,
      { headers: actorHeaders('拉片导演'), body: form },
    );
    expect(response.status).toBe(200);
    const report = response.body.report as BenchmarkAnalysisReport;
    expect(report.filename).toBe('benchmark.mp4');
    expect(report.width).toBe(320);
    expect(report.height).toBe(240);
    expect(report.fps).toBeGreaterThan(24);
    expect(report.fps).toBeLessThan(26);
    expect(report.durationSec).toBeGreaterThan(11.5);
    expect(report.durationSec).toBeLessThan(12.8);
    expect(report.shotCount).toBe(4);
    expect(report.segments).toHaveLength(4);
    expect(report.opening3sCuts).toBe(1);
    expect(report.pacingDistribution.fast).toBe(2);
    expect(report.pacingDistribution.medium).toBe(1);
    expect(report.pacingDistribution.slow).toBe(1);
    expect(report.avgShotDurationSec).toBeGreaterThan(2.5);
    expect(report.avgShotDurationSec).toBeLessThan(3.6);
    expect(report.segments[0]!.startSec).toBe(0);
    expect(report.segments[0]!.endSec).toBeGreaterThan(1.2);
    expect(report.segments[0]!.endSec).toBeLessThan(1.9);
    expect(report.segments[3]!.pacingTag).toBe('slow');
    expect(report.comparison).toBeDefined();
    expect(report.comparison!.currentShotCount).toBe(3);
    expect(report.comparison!.currentAvgShotDurationSec).toBeGreaterThan(5);
    expect(report.comparison!.gapNotes.length).toBeGreaterThan(0);
    const notesText = report.comparison!.gapNotes.join('\n');
    expect(notesText).toContain('平均镜长');
    expect(notesText).toContain('压缩');
    expect(notesText).toContain('前 3 秒');

    // JSON mediaUrl path: store the same clip in media library and analyze it again.
    const saved = t.instance.media.saveBuffer(readFileSync(concatVideoPath), '.mp4', 'benchmark-');
    const jsonResponse = await api(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/benchmark/analyze`,
      {
        headers: actorHeaders('拉片导演'),
        body: { mediaUrl: saved.url, episodeId: seeded.episodeId },
      },
    );
    expect(jsonResponse.status).toBe(200);
    const jsonReport = jsonResponse.body.report as BenchmarkAnalysisReport;
    expect(jsonReport.shotCount).toBe(report.shotCount);
    expect(jsonReport.opening3sCuts).toBe(report.opening3sCuts);

    // Reject disguised non-video uploads by magic bytes and remove the temp file.
    const fakeForm = new FormData();
    fakeForm.append('file', new Blob(['this is not a video'], { type: 'video/mp4' }), 'fake.mp4');
    const fakeResponse = await api(
      t.baseUrl,
      'POST',
      `/api/projects/${seeded.projectId}/benchmark/analyze`,
      { headers: actorHeaders('拉片导演'), body: fakeForm },
    );
    expect(fakeResponse.status).toBe(400);
    expect(fakeResponse.text).toContain('INVALID_FILE_CONTENT');
  });

  it('falls back to uniform segmentation for a flat single-color video', async () => {
    if (!FFMPEG_AVAILABLE) {
      expect(FFMPEG_AVAILABLE).toBe(true);
      return;
    }
    const plainVideoPath = path.join(tmpDir, 'flat.mp4');
    ffmpegRun([
      '-f', 'lavfi', '-i', 'color=c=green:s=160x120:d=4:r=25',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      plainVideoPath,
    ]);
    const { analyzeBenchmarkVideo } = await import('../engines/benchmark-analyzer.js');
    const report = await analyzeBenchmarkVideo(plainVideoPath, 'flat.mp4');
    expect(report.filename).toBe('flat.mp4');
    expect(report.width).toBe(160);
    expect(report.height).toBe(120);
    expect(report.shotCount).toBeGreaterThanOrEqual(2);
    expect(report.segments.reduce((sum, segment) => sum + segment.durationSec, 0)).toBeGreaterThan(3.8);
    expect(report.comparison).toBeUndefined();
  });
});

describe('Wave 5A post-Wave-4 media GC and project cleanup', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeTestApp({ seed: false });
  });
  afterAll(async () => {
    await t.cleanup();
  });

  it('protects assets.referenceViews imageUrl during media GC', async () => {
    const { projectId } = createProjectBundle(t, '多视图连戏保护');
    const ctx = t.instance;
    const protectedView = ctx.media.saveBuffer(Buffer.from('front-anchor-image'), '.png', 'view-front-');
    const orphanFile = ctx.media.saveBuffer(Buffer.from('orphan-image'), '.png', 'orphan-');
    const asset = ctx.store.createAsset(
      projectId,
      {
        type: 'character',
        name: '林夏多视图',
        summary: '带多视图参考锚点的角色',
        appearancePrompt: '黑色长直发，酒红色礼服',
        consistencySeed: '',
        voiceProfile: '',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['多视图'],
        referenceViews: [
          {
            kind: 'front_anchor',
            label: '正面锚点',
            imageUrl: protectedView.url,
            prompt: '正面定妆照，均匀柔光',
          },
          {
            kind: 'closeup',
            label: '面部特写',
            imageUrl: '',
            prompt: '面部特写',
          },
        ],
      },
      '测试美术',
    );
    expect(asset.referenceViews?.[0]?.imageUrl).toBe(protectedView.url);

    const gcResponse = await api(t.baseUrl, 'POST', '/api/system/media/gc', {
      headers: actorHeaders('系统管理员', 'director'),
      body: { minAgeMs: 0 },
    });
    expect(gcResponse.status).toBe(200);
    expect(gcResponse.body.removedCount).toBeGreaterThanOrEqual(1);
    expect(existsSync(protectedView.filePath)).toBe(true);
    expect(existsSync(orphanFile.filePath)).toBe(false);

    // A second sweep with the protected file still referenced must keep it.
    const secondGc = await api(t.baseUrl, 'POST', '/api/system/media/gc', {
      headers: actorHeaders('系统管理员', 'director'),
      body: { minAgeMs: 0 },
    });
    expect(secondGc.status).toBe(200);
    expect(existsSync(protectedView.filePath)).toBe(true);
  });

  it('cleans up referenceViews images when deleting a project', async () => {
    const ctx = t.instance;
    const { projectId } = createProjectBundle(t, '删项目多视图清理');
    const viewFile = ctx.media.saveBuffer(Buffer.from('view-to-delete'), '.png', 'del-view-');
    ctx.store.createAsset(
      projectId,
      {
        type: 'character',
        name: '待删角色',
        summary: '',
        appearancePrompt: '',
        consistencySeed: '',
        voiceProfile: '',
        referenceImageUrl: '',
        wardrobes: [],
        tags: [],
        referenceViews: [{ kind: 'side_90', label: '侧面', imageUrl: viewFile.url, prompt: '' }],
      },
      '测试美术',
    );
    const deleteResponse = await api(
      t.baseUrl,
      'DELETE',
      `/api/projects/${projectId}`,
      { headers: actorHeaders('总导演') },
    );
    expect(deleteResponse.status).toBe(200);
    for (let attempt = 0; attempt < 20 && existsSync(viewFile.filePath); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(existsSync(viewFile.filePath)).toBe(false);
  });
});
