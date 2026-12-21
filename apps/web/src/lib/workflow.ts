import type { ProjectBundle, RenderJob, StudioTab } from '@drama-mesh/shared';

/* -------------------------------------------------------------------------- */
/* Workflow model — 2 scopes, 7 stages                                        */
/* -------------------------------------------------------------------------- */

export type WorkflowStage =
  | 'outline'
  | 'assets'
  | 'script'
  | 'storyboard_design'
  | 'keyframes'
  | 'video'
  | 'timeline';

export type WorkflowScope = 'project' | 'episode';

export type StageStatus = 'done' | 'active' | 'attention' | 'idle';

export type StageTab = Exclude<StudioTab, 'hall'>;

export interface StageMeta {
  id: WorkflowStage;
  /** 1-based step number in the linear recommendation order. */
  step: number;
  label: string;
  scope: WorkflowScope;
  tab: StageTab;
  description: string;
  input: string;
  output: string;
  costHint: 'zero' | 'low' | 'medium' | 'high';
}

export const WORKFLOW_STAGES: readonly StageMeta[] = [
  {
    id: 'outline',
    step: 1,
    label: '故事大纲',
    scope: 'project',
    tab: 'script',
    description: '用一句话灵感或小说素材生成核心冲突、人物、钩子、分集梗概与叙事资产清单。',
    input: '灵感 / 小说文本 / 题材风格',
    output: '大纲五件套与分集梗概',
    costHint: 'low',
  },
  {
    id: 'assets',
    step: 2,
    label: '资产定妆',
    scope: 'project',
    tab: 'assets',
    description: '锁定角色、场景、道具的定妆参考与锁定提示词，保证后续镜头一致。',
    input: '大纲叙事资产清单',
    output: '定妆参考图与一致性锁定',
    costHint: 'medium',
  },
  {
    id: 'script',
    step: 3,
    label: '剧本场次',
    scope: 'episode',
    tab: 'script',
    description: '把分集梗概拆成可拍摄的场次、站位与对白，作为分镜的输入。',
    input: '分集梗概 / 大纲设定',
    output: '本集场次剧本与场景调度',
    costHint: 'low',
  },
  {
    id: 'storyboard_design',
    step: 4,
    label: '分镜设计',
    scope: 'episode',
    tab: 'storyboard',
    description: '零算力核对景别、运镜、静态提示词、对白与 2D 站位调度。',
    input: '本集剧本场次与资产',
    output: '完整分镜清单与静态提示词',
    costHint: 'zero',
  },
  {
    id: 'keyframes',
    step: 5,
    label: '首尾帧',
    scope: 'episode',
    tab: 'storyboard',
    description: '低成本生成首尾帧参考图，先确认构图、角色与场景一致性。',
    input: '分镜提示词与资产定妆',
    output: '每镜首尾帧参考图',
    costHint: 'low',
  },
  {
    id: 'video',
    step: 6,
    label: '视频配音',
    scope: 'episode',
    tab: 'storyboard',
    description: '高成本生成镜头视频与对白配音，逐镜审片通过后再进入合成。',
    input: '首帧、动作提示词与对白',
    output: '镜头视频、配音与审片通过状态',
    costHint: 'high',
  },
  {
    id: 'timeline',
    step: 7,
    label: '合成导出',
    scope: 'episode',
    tab: 'timeline',
    description: '编排时间线并导出本集 MP4，必须真正完成 episode_mp4 渲染才算导出。',
    input: '审片通过的镜头与配音',
    output: '已完成的 episode_mp4 成片',
    costHint: 'medium',
  },
] as const;

export const PROJECT_STAGE_IDS: readonly WorkflowStage[] = ['outline', 'assets'];
export const EPISODE_STAGE_IDS: readonly WorkflowStage[] = [
  'script',
  'storyboard_design',
  'keyframes',
  'video',
  'timeline',
];
export const STORYBOARD_STAGE_IDS: readonly WorkflowStage[] = ['storyboard_design', 'keyframes', 'video'];

const STAGE_BY_ID: Record<WorkflowStage, StageMeta> = WORKFLOW_STAGES.reduce(
  (acc, stage) => {
    acc[stage.id] = stage;
    return acc;
  },
  {} as Record<WorkflowStage, StageMeta>,
);

export function getStageMeta(stage: WorkflowStage): StageMeta {
  return STAGE_BY_ID[stage];
}

export function stageToTab(stage: WorkflowStage): StageTab {
  return STAGE_BY_ID[stage].tab;
}

export function isStoryboardStage(stage: WorkflowStage | null | undefined): boolean {
  return stage === 'storyboard_design' || stage === 'keyframes' || stage === 'video';
}

export function isEpisodeStage(stage: WorkflowStage): boolean {
  return EPISODE_STAGE_IDS.includes(stage);
}

/**
 * Map a coarse legacy tab onto a fine-grained workflow stage without clobbering
 * a meaningful choice that already lives under that tab.
 */
export function defaultStageForTab(
  tab: StudioTab,
  currentStage: WorkflowStage | null | undefined,
): WorkflowStage {
  switch (tab) {
    case 'script':
      return currentStage === 'outline' ? 'outline' : 'script';
    case 'assets':
      return 'assets';
    case 'storyboard':
      return isStoryboardStage(currentStage) ? (currentStage as WorkflowStage) : 'storyboard_design';
    case 'timeline':
      return 'timeline';
    case 'hall':
    default:
      return currentStage ?? 'outline';
  }
}

/* -------------------------------------------------------------------------- */
/* Truthful progress computation                                              */
/* -------------------------------------------------------------------------- */

export interface StageCounts {
  episodeCount?: number;
  /** Assets totals (spec aliases: total / dressed / missingLock / staleViews). */
  total?: number;
  dressed?: number;
  missingLock?: number;
  staleViews?: number;
  totalAssets?: number;
  dressedAssets?: number;
  missingLockAssets?: number;
  sceneCount?: number;
  shotCount?: number;
  missingPromptCount?: number;
  startFrameCount?: number;
  videoCount?: number;
  missingAudioCount?: number;
  approvedCount?: number;
  /** 1 when a completed episode_mp4 render job exists for the active episode. */
  exported?: number;
}

export interface StageSnapshot {
  id: WorkflowStage;
  step: number;
  label: string;
  scope: WorkflowScope;
  tab: StageTab;
  status: StageStatus;
  /** Compact, truthful metric rendered in the rail (e.g. `3/5`, `缺2`, `已导出`). */
  metric: string;
  detail: string;
  counts: StageCounts;
}

export interface RecommendedNext {
  stage: WorkflowStage;
  headline: string;
  detail: string;
  cta: string;
  action?: 'navigate' | 'breakdown' | 'quality_gate';
}

export interface WorkflowSummary {
  stages: StageSnapshot[];
  byStage: Record<WorkflowStage, StageSnapshot>;
  activeEpisodeId: string | null;
  activeEpisodeLabel: string | null;
  outlineEpisodeCount: number;
  recommendedNext: RecommendedNext;
}

export type RenderJobCollection = Record<string, RenderJob> | readonly RenderJob[] | null | undefined;

export interface ComputeWorkflowSummaryInput {
  bundle: ProjectBundle;
  activeEpisodeId?: string | null;
  renderJobs?: RenderJobCollection;
}

function hasText(value: string | null | undefined): boolean {
  return Boolean(value && value.trim() !== '');
}

function normalizeRenderJobs(renderJobs: RenderJobCollection): RenderJob[] {
  if (!renderJobs) return [];
  if (Array.isArray(renderJobs)) return renderJobs as RenderJob[];
  return Object.values(renderJobs as Record<string, RenderJob>);
}

function combinedDetails(parts: string[], fallback: string): string {
  const filtered = parts.filter(Boolean);
  return filtered.length > 0 ? filtered.join(' ') : fallback;
}

function makeStage(
  id: WorkflowStage,
  status: StageStatus,
  metric: string,
  detail: string,
  counts: StageCounts,
): StageSnapshot {
  const meta = STAGE_BY_ID[id];
  return {
    id: meta.id,
    step: meta.step,
    label: meta.label,
    scope: meta.scope,
    tab: meta.tab,
    status,
    metric,
    detail,
    counts,
  };
}

export function computeWorkflowSummary({
  bundle,
  activeEpisodeId,
  renderJobs,
}: ComputeWorkflowSummaryInput): WorkflowSummary {
  const activeEpisode =
    bundle.episodes.find((episode) => episode.id === activeEpisodeId) ??
    (activeEpisodeId ? null : null);
  const resolvedEpisodeId = activeEpisode?.id ?? activeEpisodeId ?? null;
  const activeEpisodeLabel = activeEpisode
    ? `第 ${activeEpisode.episodeNumber} 集 · ${activeEpisode.title}`
    : null;

  /* ----------------------------- 1. outline ----------------------------- */
  const outline = bundle.project.outline;
  const outlineEpisodeCount = outline?.episodes?.length ?? 0;
  const outlineDone = Boolean(outline && outlineEpisodeCount > 0);
  const outlineStage = makeStage(
    'outline',
    outlineDone ? 'done' : 'idle',
    outlineDone ? `${outlineEpisodeCount} 集` : '待生成',
    outlineDone
      ? `已生成 ${outlineEpisodeCount} 集分集梗概与大纲五件套。`
      : '还没有故事大纲，先用一句话灵感或小说文本生成大纲五件套。',
    { episodeCount: outlineEpisodeCount },
  );

  /* ------------------------------ 2. assets ----------------------------- */
  const assets = bundle.assets;
  const totalAssets = assets.length;
  const dressedAssets = assets.filter((asset) => hasText(asset.referenceImageUrl)).length;
  const missingLockAssets = assets.filter(
    (asset) => asset.type === 'character' && !hasText(asset.lockPhrase),
  ).length;
  const staleViews = assets.filter((asset) =>
    asset.referenceViews?.some((view) => Boolean(view.stale)),
  ).length;
  const assetsDone =
    totalAssets > 0 &&
    dressedAssets === totalAssets &&
    missingLockAssets === 0 &&
    staleViews === 0;
  let assetsMetric = '待建';
  if (totalAssets > 0) {
    if (assetsDone) {
      assetsMetric = `${dressedAssets}/${totalAssets}`;
    } else if (dressedAssets < totalAssets) {
      assetsMetric = `缺${totalAssets - dressedAssets}`;
    } else if (missingLockAssets > 0) {
      assetsMetric = `缺锁${missingLockAssets}`;
    } else if (staleViews > 0) {
      assetsMetric = `过期${staleViews}`;
    } else {
      assetsMetric = `${dressedAssets}/${totalAssets}`;
    }
  }
  let assetsStatus: StageStatus;
  if (totalAssets === 0) {
    assetsStatus = 'idle';
  } else if (assetsDone) {
    assetsStatus = 'done';
  } else {
    assetsStatus = 'attention';
  }
  const assetsDetail = (() => {
    if (totalAssets === 0) return '还没有定妆资产，先从大纲资产清单建立角色、场景与道具。';
    if (assetsDone) return `全部 ${totalAssets} 项资产已完成定妆、锁定提示词且无过期视图。`;
    return combinedDetails(
      [
        dressedAssets < totalAssets ? `${totalAssets - dressedAssets} 项缺定妆参考图。` : '',
        missingLockAssets > 0 ? `${missingLockAssets} 个角色缺锁定提示词。` : '',
        staleViews > 0 ? `${staleViews} 项资产存在过期参考视图。` : '',
      ],
      `${dressedAssets}/${totalAssets} 项资产已定妆。`,
    );
  })();
  const assetsStage = makeStage('assets', assetsStatus, assetsMetric, assetsDetail, {
    total: totalAssets,
    dressed: dressedAssets,
    missingLock: missingLockAssets,
    staleViews,
    totalAssets,
    dressedAssets,
    missingLockAssets,
  });

  /* ------------------------------ 3. script ----------------------------- */
  const episodeScenes = resolvedEpisodeId
    ? bundle.scenes.filter((scene) => scene.episodeId === resolvedEpisodeId)
    : [];
  const sceneCount = episodeScenes.length;
  const scriptDone = sceneCount > 0;
  const scriptStage = makeStage(
    'script',
    scriptDone ? 'done' : 'idle',
    scriptDone ? `${sceneCount} 场` : resolvedEpisodeId ? '待拆解' : '待选分集',
    scriptDone
      ? `本集已有 ${sceneCount} 个场次。`
      : resolvedEpisodeId
        ? '本集还没有场次，用 AI 拆解把分集梗概变成可拍摄场次。'
        : '还没有当前分集，先选择或创建一集再开始写剧本。',
    { sceneCount },
  );

  /* --------------------------- 4. storyboard_design --------------------- */
  // Truthful per-episode scope: NEVER fall back to shots from other episodes.
  const episodeShots = resolvedEpisodeId
    ? bundle.shots.filter((shot) => shot.episodeId === resolvedEpisodeId)
    : [];
  const shotCount = episodeShots.length;
  const missingPromptCount = episodeShots.filter((shot) => !hasText(shot.visualPrompt)).length;
  const designDone = shotCount > 0 && missingPromptCount === 0;
  let designStatus: StageStatus;
  let designMetric: string;
  let designDetail: string;
  if (shotCount === 0) {
    designStatus = 'idle';
    designMetric = resolvedEpisodeId ? '待分镜' : '待选分集';
    designDetail = resolvedEpisodeId
      ? '本集还没有镜头，先把剧本拆解成镜头清单。'
      : '还没有当前分集，先选择一集再进入分镜设计。';
  } else if (designDone) {
    designStatus = 'done';
    designMetric = `${shotCount} 镜`;
    designDetail = `本集 ${shotCount} 个镜头均已有静态提示词，可进入首尾帧。`;
  } else {
    designStatus = 'attention';
    designMetric = `缺${missingPromptCount}`;
    designDetail = `本集 ${shotCount} 个镜头中有 ${missingPromptCount} 个缺静态提示词。`;
  }
  const designStage = makeStage('storyboard_design', designStatus, designMetric, designDetail, {
    shotCount,
    missingPromptCount,
  });

  /* ------------------------------ 5. keyframes -------------------------- */
  const startFrameCount = episodeShots.filter((shot) => hasText(shot.startFrameUrl)).length;
  const keyframesDone = shotCount > 0 && startFrameCount === shotCount;
  let keyframesStatus: StageStatus;
  let keyframesMetric: string;
  let keyframesDetail: string;
  if (shotCount === 0) {
    keyframesStatus = 'idle';
    keyframesMetric = resolvedEpisodeId ? '待分镜' : '待选分集';
    keyframesDetail = '还没有镜头，无法生成首尾帧。';
  } else if (keyframesDone) {
    keyframesStatus = 'done';
    keyframesMetric = `${startFrameCount}/${shotCount}`;
    keyframesDetail = `本集 ${shotCount}/${shotCount} 个镜头已有首帧。`;
  } else {
    keyframesStatus = startFrameCount > 0 ? 'attention' : 'idle';
    keyframesMetric = `${startFrameCount}/${shotCount}`;
    keyframesDetail = `本集有 ${startFrameCount}/${shotCount} 个镜头已生成首帧。`;
  }
  const keyframesStage = makeStage('keyframes', keyframesStatus, keyframesMetric, keyframesDetail, {
    shotCount,
    startFrameCount,
  });

  /* -------------------------------- 6. video ---------------------------- */
  const videoCount = episodeShots.filter((shot) => hasText(shot.videoUrl)).length;
  const missingAudioCount = episodeShots.filter(
    (shot) => hasText(shot.dialogue) && !hasText(shot.audioUrl),
  ).length;
  const approvedCount = episodeShots.filter((shot) => shot.status === 'approved').length;
  const videoDone =
    shotCount > 0 &&
    videoCount === shotCount &&
    missingAudioCount === 0 &&
    approvedCount === shotCount;
  let videoStatus: StageStatus;
  let videoMetric: string;
  let videoDetail: string;
  if (shotCount === 0) {
    videoStatus = 'idle';
    videoMetric = resolvedEpisodeId ? '待分镜' : '待选分集';
    videoDetail = '还没有镜头，无法生成视频与配音。';
  } else if (videoDone) {
    videoStatus = 'done';
    videoMetric = '已过审';
    videoDetail = `本集 ${shotCount}/${shotCount} 个镜头视频、配音与审片全部完成。`;
  } else if (videoCount < shotCount) {
    videoStatus = videoCount > 0 ? 'attention' : 'idle';
    videoMetric = `${videoCount}/${shotCount}`;
    videoDetail = combinedDetails(
      [
        `本集有 ${videoCount}/${shotCount} 个镜头已生成视频。`,
        missingAudioCount > 0 ? `${missingAudioCount} 条对白缺配音。` : '',
        approvedCount < shotCount ? `${approvedCount}/${shotCount} 个镜头已通过审片。` : '',
      ],
      `本集有 ${videoCount}/${shotCount} 个镜头已生成视频。`,
    );
  } else if (missingAudioCount > 0) {
    videoStatus = 'attention';
    videoMetric = `缺音${missingAudioCount}`;
    videoDetail = `视频已齐，但仍有 ${missingAudioCount} 条对白缺配音。`;
  } else {
    videoStatus = 'attention';
    videoMetric = `审${approvedCount}/${shotCount}`;
    videoDetail = `视频与配音已齐，还有 ${shotCount - approvedCount} 个镜头未通过审片。`;
  }
  const videoStage = makeStage('video', videoStatus, videoMetric, videoDetail, {
    shotCount,
    videoCount,
    missingAudioCount,
    approvedCount,
  });

  /* ------------------------------- 7. timeline -------------------------- */
  const episodeRenderJobs = normalizeRenderJobs(renderJobs).filter(
    (job) => job.type === 'episode_mp4' && job.episodeId === resolvedEpisodeId,
  );
  const hasExport = Boolean(
    resolvedEpisodeId && episodeRenderJobs.some((job) => job.status === 'completed'),
  );
  const exportReady =
    Boolean(resolvedEpisodeId) &&
    shotCount > 0 &&
    videoCount === shotCount &&
    missingAudioCount === 0 &&
    approvedCount === shotCount;
  let timelineStatus: StageStatus;
  let timelineMetric: string;
  let timelineDetail: string;
  if (hasExport) {
    timelineStatus = 'done';
    timelineMetric = '已导出';
    timelineDetail = '本集已完成 episode_mp4 导出。';
  } else if (exportReady) {
    // Never show a false green check before a real export exists.
    timelineStatus = 'attention';
    timelineMetric = '可导出';
    timelineDetail = '镜头、配音与审片已齐，但本集尚未导出 episode_mp4。';
  } else if (shotCount === 0) {
    timelineStatus = 'idle';
    timelineMetric = resolvedEpisodeId ? '待分镜' : '待选分集';
    timelineDetail = '还没有镜头，时间线暂时没有可合成的素材。';
  } else {
    timelineStatus = 'idle';
    timelineMetric = `${videoCount}/${shotCount}`;
    timelineDetail = '镜头、配音或审片尚未齐备，暂时不能导出成片。';
  }
  const timelineStage = makeStage('timeline', timelineStatus, timelineMetric, timelineDetail, {
    shotCount,
    videoCount,
    missingAudioCount,
    approvedCount,
    exported: hasExport ? 1 : 0,
  });

  const stages: StageSnapshot[] = [
    outlineStage,
    assetsStage,
    scriptStage,
    designStage,
    keyframesStage,
    videoStage,
    timelineStage,
  ];
  const byStage = stages.reduce(
    (acc, stage) => {
      acc[stage.id] = stage;
      return acc;
    },
    {} as Record<WorkflowStage, StageSnapshot>,
  );

  /* ------------------------- soft next-step guidance -------------------- */
  const recommendedNext = computeRecommendedNext({
    activeEpisode,
    stages: byStage,
  });

  return {
    stages,
    byStage,
    activeEpisodeId: resolvedEpisodeId,
    activeEpisodeLabel,
    outlineEpisodeCount,
    recommendedNext,
  };
}

function computeRecommendedNext({
  activeEpisode,
  stages,
}: {
  activeEpisode: ProjectBundle['episodes'][number] | null;
  stages: Record<WorkflowStage, StageSnapshot>;
}): RecommendedNext {
  if (stages.outline.status !== 'done') {
    return {
      stage: 'outline',
      headline: '先写出故事大纲五件套',
      detail: '用一句灵感或小说文本生成核心冲突、人物、钩子与分集梗概，确定全剧设定。',
      cta: '去生成大纲',
      action: 'navigate',
    };
  }

  const assets = stages.assets;
  if (assets.status !== 'done') {
    const counts = assets.counts;
    if ((counts.totalAssets ?? 0) === 0) {
      return {
        stage: 'assets',
        headline: '建立第一批定妆资产',
        detail: '从大纲的叙事资产清单建立角色、场景与道具，并锁定定妆参考与提示词。',
        cta: '去资产定妆',
        action: 'navigate',
      };
    }
    const undressed = (counts.totalAssets ?? 0) - (counts.dressedAssets ?? 0);
    const headline =
      undressed > 0
        ? `补齐 ${undressed} 项定妆资产`
        : (counts.missingLockAssets ?? 0) > 0
          ? `补全 ${counts.missingLockAssets} 个角色的锁定提示词`
          : `更新 ${counts.staleViews} 项过期参考视图`;
    return {
      stage: 'assets',
      headline,
      detail: '定妆与一致性锁定会直接影响首尾帧和视频的稳定性，先补齐再继续。',
      cta: '去处理资产',
      action: 'navigate',
    };
  }

  if (stages.script.status !== 'done') {
    if (!activeEpisode) {
      return {
        stage: 'script',
        headline: '选择或创建一集开始制作',
        detail: '本项目还没有当前分集，先从大纲分集梗概进入单集制作。',
        cta: '去剧本场次',
        action: 'navigate',
      };
    }
    return {
      stage: 'script',
      headline: '把分集梗概拆成可拍摄场次',
      detail: `第 ${activeEpisode.episodeNumber} 集「${activeEpisode.title}」还没有场次，用 AI 拆解生成场次与镜头基础。`,
      cta: '打开 AI 拆解',
      action: 'breakdown',
    };
  }

  const design = stages.storyboard_design;
  if (design.status !== 'done') {
    if ((design.counts.shotCount ?? 0) === 0) {
      return {
        stage: 'storyboard_design',
        headline: '先把本集场次拆成镜头',
        detail: '本集还没有镜头清单，先进入分镜设计补齐景别、运镜与画面提示词。',
        cta: '去分镜设计',
        action: 'navigate',
      };
    }
    return {
      stage: 'storyboard_design',
      headline: `补全 ${design.counts.missingPromptCount ?? 0} 个镜头的静态提示词`,
      detail: '先零算力核对景别、运镜、静态提示词与 2D 站位调度，再开始出图。',
      cta: '去核对分镜',
      action: 'navigate',
    };
  }

  const keyframes = stages.keyframes;
  if (keyframes.status !== 'done') {
    const shotCount = keyframes.counts.shotCount ?? 0;
    const startCount = keyframes.counts.startFrameCount ?? 0;
    return {
      stage: 'keyframes',
      headline:
        startCount === 0
          ? `为 ${shotCount} 个镜头生成首尾帧`
          : `补齐 ${shotCount - startCount} 个镜头的首帧`,
      detail: '低成本出图先确认构图、角色与场景一致性，避免高成本视频返工。',
      cta: '去首尾帧',
      action: 'navigate',
    };
  }

  const video = stages.video;
  if (video.status !== 'done') {
    const shotCount = video.counts.shotCount ?? 0;
    const videoCount = video.counts.videoCount ?? 0;
    const missingAudio = video.counts.missingAudioCount ?? 0;
    const approved = video.counts.approvedCount ?? 0;
    if (videoCount < shotCount) {
      return {
        stage: 'video',
        headline: `生成剩余 ${shotCount - videoCount} 个镜头视频`,
        detail:
          missingAudio > 0
            ? `同时补齐 ${missingAudio} 条对白配音，并逐镜完成审片。`
            : '逐镜生成视频并完成审片，全部通过后再进入合成导出。',
        cta: '去视频配音',
        action: 'navigate',
      };
    }
    if (missingAudio > 0) {
      return {
        stage: 'video',
        headline: `补齐 ${missingAudio} 条对白配音`,
        detail: '镜头视频已齐，补完对白配音后逐镜审片，全部通过再导出。',
        cta: '去配音',
        action: 'navigate',
      };
    }
    return {
      stage: 'video',
      headline: `还有 ${shotCount - approved} 个镜头待审片`,
      detail: '视频与配音已齐，建议打开质量门逐镜检查，全部通过后再合成导出。',
      cta: '打开质检',
      action: 'quality_gate',
    };
  }

  const timeline = stages.timeline;
  if (timeline.status !== 'done') {
    return {
      stage: 'timeline',
      headline:
        timeline.metric === '可导出' ? '镜头已齐，可以合成导出' : '完成本集时间线合成与导出',
      detail:
        timeline.metric === '可导出'
          ? '镜头、配音与审片已齐，但本集尚未导出 episode_mp4，去时间线完成合成导出。'
          : '在时间线编排镜头与配乐，导出本集 episode_mp4 成片。',
      cta: '去合成导出',
      action: 'navigate',
    };
  }

  return {
    stage: 'timeline',
    headline: '本集已导出，可继续下一集',
    detail: '本集成片已完成 episode_mp4 导出，可以回看质检结果或切换到下一集继续制作。',
    cta: '查看成片',
    action: 'navigate',
  };
}
