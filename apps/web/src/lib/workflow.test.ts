// @ts-ignore -- vitest is provisioned by the workspace test runner, not a web runtime dependency.
import { describe, expect, it } from 'vitest';
import type {
  Asset,
  Episode,
  Project,
  ProjectBundle,
  ProjectOutline,
  RenderJob,
  ScriptScene,
  Shot,
} from '@drama-mesh/shared';
import {
  WORKFLOW_STAGES,
  computeWorkflowSummary,
  defaultStageForTab,
  stageToTab,
} from './workflow';

function makeOutline(episodeCount = 1): ProjectOutline {
  return {
    sourceSummary: '一句话灵感',
    adaptationNotes: '改编说明',
    coreConflict: '核心冲突',
    targetEpisodeCount: episodeCount,
    characters: [],
    hookTable: [],
    episodes: Array.from({ length: episodeCount }, (_, index) => ({
      episodeNumber: index + 1,
      title: `第${index + 1}集`,
      summary: `第${index + 1}集梗概`,
      cliffhanger: '',
      keyLocations: [],
      keyCharacters: [],
    })),
    assetHints: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeEpisode(id: string, episodeNumber = 1): Episode {
  return {
    id,
    projectId: 'p1',
    episodeNumber,
    title: `第${episodeNumber}集`,
    synopsis: '分集梗概',
    orderIndex: episodeNumber,
    bgmVolume: 1,
    createdAt: '',
    updatedAt: '',
  };
}

function makeScene(id: string, episodeId: string): ScriptScene {
  return {
    id,
    episodeId,
    orderIndex: 1,
    heading: '',
    location: '',
    timeOfDay: '',
    action: '',
    dialogueLines: [],
    notes: '',
    updatedBy: '',
    updatedAt: '',
  };
}

function makeAsset(id: string, overrides: Partial<Asset> = {}): Asset {
  return {
    id,
    projectId: 'p1',
    type: 'character',
    name: id,
    summary: '',
    appearancePrompt: '',
    consistencySeed: '',
    voiceProfile: '',
    referenceImageUrl: 'https://example.com/ref.png',
    wardrobes: [],
    tags: [],
    updatedBy: '',
    updatedAt: '',
    lockPhrase: '黑风衣，左眼角疤痕',
    ...overrides,
  };
}

function makeShot(id: string, episodeId: string, overrides: Partial<Shot> = {}): Shot {
  return {
    id,
    episodeId,
    orderIndex: 1,
    title: id,
    shotSize: 'MS',
    cameraMove: 'static',
    durationSec: 3,
    transition: 'cut',
    visualPrompt: '雨夜街道，中景',
    negativePrompt: '',
    dialogue: '',
    emotion: '',
    boundAssetIds: [],
    status: 'draft',
    version: 1,
    updatedBy: '',
    updatedAt: '',
    ...overrides,
  };
}

function makeJob(episodeId: string, overrides: Partial<RenderJob> = {}): RenderJob {
  return {
    id: `job-${episodeId}`,
    projectId: 'p1',
    episodeId,
    type: 'episode_mp4',
    status: 'completed',
    progress: 100,
    stage: 'done',
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

function makeBundle(input: {
  outlineEpisodes?: number;
  hasOutline?: boolean;
  episodes?: Episode[];
  assets?: Asset[];
  scenes?: ScriptScene[];
  shots?: Shot[];
} = {}): ProjectBundle {
  const project: Project = {
    id: 'p1',
    title: '测试项目',
    logline: '',
    genre: '',
    visualStyle: '',
    aspectRatio: '9:16',
    revision: 1,
    createdAt: '',
    updatedAt: '',
    ...(input.hasOutline === false || input.outlineEpisodes === undefined
      ? {}
      : { outline: makeOutline(input.outlineEpisodes) }),
  };
  return {
    project,
    episodes: input.episodes ?? [],
    scenes: input.scenes ?? [],
    assets: input.assets ?? [],
    shots: input.shots ?? [],
    pins: [],
    activities: [],
    chatMessages: [],
  };
}

const readyAsset = () => makeAsset('a1');

describe('workflow metadata', () => {
  it('exposes 2 scopes and 7 ordered stages with stable tab mapping', () => {
    expect(WORKFLOW_STAGES).toHaveLength(7);
    expect(WORKFLOW_STAGES.map((stage) => stage.id)).toEqual([
      'outline',
      'assets',
      'script',
      'storyboard_design',
      'keyframes',
      'video',
      'timeline',
    ]);
    expect(WORKFLOW_STAGES.map((stage) => stage.step)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(WORKFLOW_STAGES.filter((stage) => stage.scope === 'project').map((s) => s.id)).toEqual([
      'outline',
      'assets',
    ]);
    expect(stageToTab('outline')).toBe('script');
    expect(stageToTab('assets')).toBe('assets');
    expect(stageToTab('script')).toBe('script');
    expect(stageToTab('storyboard_design')).toBe('storyboard');
    expect(stageToTab('keyframes')).toBe('storyboard');
    expect(stageToTab('video')).toBe('storyboard');
    expect(stageToTab('timeline')).toBe('timeline');
  });

  it('maps coarse tabs without clobbering meaningful fine-grained stages', () => {
    expect(defaultStageForTab('script', 'outline')).toBe('outline');
    expect(defaultStageForTab('script', 'timeline')).toBe('script');
    expect(defaultStageForTab('assets', 'script')).toBe('assets');
    expect(defaultStageForTab('storyboard', 'keyframes')).toBe('keyframes');
    expect(defaultStageForTab('storyboard', 'script')).toBe('storyboard_design');
    expect(defaultStageForTab('timeline', 'outline')).toBe('timeline');
    expect(defaultStageForTab('hall', 'video')).toBe('video');
  });
});

describe('computeWorkflowSummary truthfulness', () => {
  it('handles an empty project without false green checks and recommends outline first', () => {
    const summary = computeWorkflowSummary({
      bundle: makeBundle(),
      activeEpisodeId: null,
      renderJobs: {},
    });

    expect(summary.stages).toHaveLength(7);
    for (const stage of summary.stages) {
      expect(stage.status).not.toBe('done');
    }
    expect(summary.byStage.outline.status).toBe('idle');
    expect(summary.byStage.outline.metric).toBe('待生成');
    expect(summary.byStage.assets.metric).toBe('待建');
    expect(summary.byStage.timeline.status).toBe('idle');
    expect(summary.recommendedNext.stage).toBe('outline');
    expect(summary.recommendedNext.action).toBe('navigate');
  });

  it('zero shots in the active episode never fall back to another episode shots', () => {
    const bundle = makeBundle({
      outlineEpisodes: 2,
      episodes: [makeEpisode('e1', 1), makeEpisode('e2', 2)],
      assets: [readyAsset()],
      scenes: [makeScene('s1', 'e1')],
      shots: [
        makeShot('other-shot', 'e2', {
          visualPrompt: '完整提示词',
          startFrameUrl: 'https://example.com/start.png',
          videoUrl: 'https://example.com/video.mp4',
          audioUrl: 'https://example.com/audio.mp3',
          dialogue: '你好',
          status: 'approved',
        }),
      ],
    });

    const summary = computeWorkflowSummary({
      bundle,
      activeEpisodeId: 'e1',
      renderJobs: {},
    });

    expect(summary.byStage.storyboard_design.counts.shotCount).toBe(0);
    expect(summary.byStage.storyboard_design.status).toBe('idle');
    expect(summary.byStage.storyboard_design.metric).toBe('待分镜');
    expect(summary.byStage.keyframes.counts.shotCount).toBe(0);
    expect(summary.byStage.keyframes.status).not.toBe('done');
    expect(summary.byStage.video.counts.shotCount).toBe(0);
    expect(summary.byStage.video.status).not.toBe('done');
    expect(summary.byStage.timeline.status).not.toBe('done');
    expect(summary.recommendedNext.stage).toBe('storyboard_design');
  });

  it('videoUrl alone is not enough for video done: audio and approval are scored independently', () => {
    const bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [makeEpisode('e1')],
      assets: [readyAsset()],
      scenes: [makeScene('s1', 'e1')],
      shots: [
        makeShot('shot-1', 'e1', {
          visualPrompt: '完整提示词',
          startFrameUrl: '',
          videoUrl: 'https://example.com/video.mp4',
          audioUrl: '',
          dialogue: '有对白',
          status: 'review',
        }),
      ],
    });

    const summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.byStage.storyboard_design.status).toBe('done');
    expect(summary.byStage.keyframes.status).not.toBe('done');
    expect(summary.byStage.keyframes.counts.startFrameCount).toBe(0);
    expect(summary.byStage.video.status).toBe('attention');
    expect(summary.byStage.video.status).not.toBe('done');
    expect(summary.byStage.video.counts.videoCount).toBe(1);
    expect(summary.byStage.video.counts.missingAudioCount).toBe(1);
    expect(summary.byStage.video.counts.approvedCount).toBe(0);
    expect(summary.byStage.video.metric).toBe('缺音1');
  });

  it('all videos with audio but unapproved shots still requires review before done', () => {
    const bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [makeEpisode('e1')],
      assets: [readyAsset()],
      scenes: [makeScene('s1', 'e1')],
      shots: [
        makeShot('shot-1', 'e1', {
          startFrameUrl: 'https://example.com/start.png',
          videoUrl: 'https://example.com/video.mp4',
          audioUrl: 'https://example.com/audio.mp3',
          dialogue: '有对白',
          status: 'review',
        }),
      ],
    });

    const summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.byStage.storyboard_design.status).toBe('done');
    expect(summary.byStage.keyframes.status).toBe('done');
    expect(summary.byStage.video.status).toBe('attention');
    expect(summary.byStage.video.counts.approvedCount).toBe(0);
    expect(summary.byStage.video.metric).toBe('审0/1');
    expect(summary.recommendedNext.stage).toBe('video');
    expect(summary.recommendedNext.action).toBe('quality_gate');
  });

  it('timeline is never done without a completed episode_mp4 job and shows 可导出 when shots are ready', () => {
    const shot = makeShot('shot-1', 'e1', {
      startFrameUrl: 'https://example.com/start.png',
      videoUrl: 'https://example.com/video.mp4',
      audioUrl: 'https://example.com/audio.mp3',
      dialogue: '有对白',
      status: 'approved',
    });
    const bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [makeEpisode('e1')],
      assets: [readyAsset()],
      scenes: [makeScene('s1', 'e1')],
      shots: [shot],
    });

    const noExport = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(noExport.byStage.video.status).toBe('done');
    expect(noExport.byStage.timeline.status).toBe('attention');
    expect(noExport.byStage.timeline.status).not.toBe('done');
    expect(noExport.byStage.timeline.metric).toBe('可导出');
    expect(noExport.byStage.timeline.counts.exported).toBe(0);

    const pendingExport = computeWorkflowSummary({
      bundle,
      activeEpisodeId: 'e1',
      renderJobs: { job1: makeJob('e1', { status: 'running', progress: 80 }) },
    });
    expect(pendingExport.byStage.timeline.status).not.toBe('done');

    const otherEpisodeExport = computeWorkflowSummary({
      bundle,
      activeEpisodeId: 'e1',
      renderJobs: [makeJob('e2', { status: 'completed' })],
    });
    expect(otherEpisodeExport.byStage.timeline.status).not.toBe('done');

    const exported = computeWorkflowSummary({
      bundle,
      activeEpisodeId: 'e1',
      renderJobs: { job1: makeJob('e1', { status: 'completed' }) },
    });
    expect(exported.byStage.timeline.status).toBe('done');
    expect(exported.byStage.timeline.metric).toBe('已导出');
    expect(exported.byStage.timeline.counts.exported).toBe(1);
  });

  it('assets require dressed reference, character lock phrase and no stale views', () => {
    const base = {
      outlineEpisodes: 1,
      episodes: [makeEpisode('e1')],
      scenes: [makeScene('s1', 'e1')],
    };

    const attention = computeWorkflowSummary({
      bundle: makeBundle({
        ...base,
        assets: [
          makeAsset('a1', { referenceImageUrl: '' }),
          makeAsset('a2', { lockPhrase: '' }),
          makeAsset('a3', {
            type: 'scene',
            referenceViews: [
              {
                id: 'v1',
                kind: 'front_anchor',
                label: '正面',
                imageUrl: 'https://example.com/view.png',
                stale: true,
                updatedAt: '',
              },
            ],
          }),
        ],
      }),
      activeEpisodeId: 'e1',
      renderJobs: {},
    });
    expect(attention.byStage.assets.status).toBe('attention');
    expect(attention.byStage.assets.counts.totalAssets).toBe(3);
    expect(attention.byStage.assets.counts.dressedAssets).toBe(2);
    expect(attention.byStage.assets.counts.missingLockAssets).toBe(1);
    expect(attention.byStage.assets.counts.staleViews).toBe(1);
    expect(attention.byStage.assets.metric).toBe('缺1');

    const done = computeWorkflowSummary({
      bundle: makeBundle({
        ...base,
        assets: [
          makeAsset('a1'),
          makeAsset('a2', {
            type: 'scene',
            referenceViews: [
              {
                id: 'v2',
                kind: 'front_anchor',
                label: '正面',
                imageUrl: 'https://example.com/view.png',
                stale: false,
                updatedAt: '',
              },
            ],
          }),
        ],
      }),
      activeEpisodeId: 'e1',
      renderJobs: {},
    });
    expect(done.byStage.assets.status).toBe('done');
    expect(done.byStage.assets.metric).toBe('2/2');
  });

  it('recommendedNext proceeds in 1→7 order with actionable soft guidance', () => {
    const episode = makeEpisode('e1');
    const asset = readyAsset();
    const shotBase: Partial<Shot> = { visualPrompt: '完整提示词' };

    // Outline done, no assets yet.
    let bundle = makeBundle({ outlineEpisodes: 1, episodes: [episode] });
    let summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.byStage.outline.status).toBe('done');
    expect(summary.recommendedNext.stage).toBe('assets');

    // Assets done, no scenes yet.
    bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [episode],
      assets: [asset],
    });
    summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.recommendedNext.stage).toBe('script');
    expect(summary.recommendedNext.action).toBe('breakdown');

    // Scenes exist, no shots.
    bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [episode],
      assets: [asset],
      scenes: [makeScene('s1', 'e1')],
    });
    summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.recommendedNext.stage).toBe('storyboard_design');

    // Shot exists but missing prompt.
    bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [episode],
      assets: [asset],
      scenes: [makeScene('s1', 'e1')],
      shots: [makeShot('shot-1', 'e1', { visualPrompt: '' })],
    });
    summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.byStage.storyboard_design.status).toBe('attention');
    expect(summary.recommendedNext.stage).toBe('storyboard_design');

    // Prompt complete, no keyframe.
    bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [episode],
      assets: [asset],
      scenes: [makeScene('s1', 'e1')],
      shots: [makeShot('shot-1', 'e1', shotBase)],
    });
    summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.recommendedNext.stage).toBe('keyframes');

    // Keyframe done, no video.
    bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [episode],
      assets: [asset],
      scenes: [makeScene('s1', 'e1')],
      shots: [
        makeShot('shot-1', 'e1', {
          ...shotBase,
          startFrameUrl: 'https://example.com/start.png',
        }),
      ],
    });
    summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.recommendedNext.stage).toBe('video');

    // Video + audio + approved, still not exported.
    bundle = makeBundle({
      outlineEpisodes: 1,
      episodes: [episode],
      assets: [asset],
      scenes: [makeScene('s1', 'e1')],
      shots: [
        makeShot('shot-1', 'e1', {
          ...shotBase,
          startFrameUrl: 'https://example.com/start.png',
          videoUrl: 'https://example.com/video.mp4',
          audioUrl: 'https://example.com/audio.mp3',
          dialogue: '对白',
          status: 'approved',
        }),
      ],
    });
    summary = computeWorkflowSummary({ bundle, activeEpisodeId: 'e1', renderJobs: {} });
    expect(summary.byStage.video.status).toBe('done');
    expect(summary.recommendedNext.stage).toBe('timeline');
    expect(summary.byStage.timeline.metric).toBe('可导出');

    // Exported episode_mp4 completes the whole chain.
    summary = computeWorkflowSummary({
      bundle,
      activeEpisodeId: 'e1',
      renderJobs: [makeJob('e1', { status: 'completed' })],
    });
    expect(summary.byStage.timeline.status).toBe('done');
    expect(summary.recommendedNext.stage).toBe('timeline');
    expect(summary.recommendedNext.headline).toContain('已导出');
  });
});
