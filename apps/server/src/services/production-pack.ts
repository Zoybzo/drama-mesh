import {
  compileShotPrompt,
  type Asset,
  type Episode,
  type Project,
  type SceneStaging,
  type ScriptScene,
  type Shot,
} from '@drama-mesh/shared';

export interface ProductionPackBundle {
  project: Project;
  episode: Episode;
  scenes: ScriptScene[];
  shots: Shot[];
  assets: Asset[];
}

export interface ProductionPackReferenceRow {
  order: number;
  url: string;
  role: string;
  assetId?: string;
  assetName?: string;
  source: 'wardrobe' | 'main' | 'view' | 'extra';
}

export interface ProductionPackShot {
  index: number;
  shotId: string;
  title: string;
  sceneId?: string;
  sceneHeading: string;
  sceneBlocking: string;
  groupId: string;
  shotSize: string;
  cameraMove: string;
  transition: string;
  durationSec: number;
  trimStartSec: number;
  trimEndSec?: number;
  effectiveDurationSec: number;
  generationPrompt: string;
  videoMotionPrompt: string;
  negativePrompt: string;
  referenceImageUrls: string[];
  referenceOrder: ProductionPackReferenceRow[];
  lockPhrases: string[];
  dialogue: string;
  emotion: string;
  speaker: { id?: string; name: string; voiceProfile: string };
  boundAssets: Array<{ id: string; name: string; type: string }>;
  status: string;
  startFrameUrl?: string;
  endFrameUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
}

export interface ProductionPackGroup {
  groupId: string;
  shotIds: string[];
  shotIndexes: number[];
  startSec: number;
  endSec: number;
  totalDurationSec: number;
  videoMotionPrompt: string;
  referenceImageUrls: string[];
  shots: Array<{
    index: number;
    shotId: string;
    title: string;
    durationSec: number;
    videoMotionPrompt: string;
  }>;
}

export interface ProductionPackVoiceLine {
  index: number;
  shotId: string;
  shotTitle: string;
  speakerName: string;
  voiceProfile: string;
  emotion: string;
  text: string;
  durationSec: number;
}

export interface EpisodeProductionPackManifest {
  formatVersion: string;
  generatedAt: string;
  project: {
    id: string;
    title: string;
    logline: string;
    genre: string;
    visualStyle: string;
    aspectRatio: string;
  };
  episode: {
    id: string;
    episodeNumber: number;
    title: string;
    synopsis: string;
  };
  summary: {
    shotCount: number;
    sceneCount: number;
    assetCount: number;
    groupCount: number;
    totalDurationSec: number;
    effectiveDurationSec: number;
  };
  style: {
    visualStyle: string;
    aspectRatio: string;
    negativePrompt: string;
  };
  lockPhrases: string[];
  assets: Array<{
    id: string;
    type: string;
    name: string;
    summary: string;
    appearancePrompt: string;
    consistencySeed: string;
    voiceProfile: string;
    lockPhrase: string;
    referenceImageUrl: string;
    referenceViews: Array<{ kind: string; label: string; imageUrl: string; stale: boolean }>;
    wardrobes: Array<{ id: string; name: string; description: string; imageUrl: string }>;
  }>;
  shots: ProductionPackShot[];
  groups: ProductionPackGroup[];
  voiceoverScript: ProductionPackVoiceLine[];
  editParams: {
    fps: number;
    resolutions: string[];
    audioLoudnorm: string;
    trims: Array<{
      shotId: string;
      index: number;
      trimStartSec: number;
      trimEndSec?: number;
      effectiveDurationSec: number;
    }>;
    transitions: Array<{ shotId: string; index: number; transition: string }>;
  };
}

export interface EpisodeProductionPack {
  manifest: EpisodeProductionPackManifest;
  markdown: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function describeStaging(staging: SceneStaging | undefined): string {
  if (!staging) return '';
  const text = clean(staging.blockingText);
  if (text) return text;
  if (!Array.isArray(staging.placements) || staging.placements.length === 0) return '';
  const parts = staging.placements.map((placement) => {
    const label = placement.name || placement.assetId || '角色';
    const anchor = placement.anchorNote ? `（${placement.anchorNote}）` : '';
    return `${label} 位于 (${placement.x}%, ${placement.y}%)，${placement.posture} / ${placement.facing}${anchor}`;
  });
  return `开场站位：${parts.join('；')}。`;
}

function resolveReferenceRole(
  url: string,
  assets: Asset[],
  boundAssets: Asset[],
): { role: string; assetId?: string; assetName?: string; source: ProductionPackReferenceRow['source'] } {
  const ordered = [...boundAssets, ...assets];
  for (const asset of ordered) {
    const wardrobe = asset.wardrobes?.find((item) => clean(item.imageUrl) === url);
    if (wardrobe) {
      return {
        role: `@${asset.name} · 服装「${wardrobe.name}」`,
        assetId: asset.id,
        assetName: asset.name,
        source: 'wardrobe',
      };
    }
    if (clean(asset.referenceImageUrl) === url) {
      const kindLabel =
        asset.type === 'character' ? '角色主参考图' : asset.type === 'scene' ? '场景主参考图' : '道具主参考图';
      return {
        role: `@${asset.name} · ${kindLabel}`,
        assetId: asset.id,
        assetName: asset.name,
        source: 'main',
      };
    }
    const view = asset.referenceViews?.find((item) => clean(item.imageUrl) === url);
    if (view) {
      return {
        role: `@${asset.name} · 多视图「${view.label || view.kind}」`,
        assetId: asset.id,
        assetName: asset.name,
        source: 'view',
      };
    }
  }
  return { role: '补充参考图', source: 'extra' };
}

function mdEscape(value: unknown): string {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function buildMarkdown(manifest: EpisodeProductionPackManifest): string {
  const lines: string[] = [];
  lines.push(`# ${manifest.project.title} · ${manifest.episode.title} 投产交付手册`);
  lines.push('');
  lines.push('> 本手册由 DramaMesh Studio 自动生成，可直接用于即梦 / 可灵 / ComfyUI / 剪映等外部投产工具。');
  lines.push('');
  lines.push('## 1. 项目基础信息与全局连戏锁定');
  lines.push('');
  lines.push(`- 项目：${manifest.project.title}（${manifest.project.genre}）`);
  lines.push(`- 剧集：第 ${manifest.episode.episodeNumber} 集 · ${manifest.episode.title}`);
  lines.push(`- 画幅：${manifest.project.aspectRatio}`);
  lines.push(`- 视觉风格：${manifest.project.visualStyle}`);
  lines.push(`- 故事梗概：${manifest.project.logline || manifest.episode.synopsis}`);
  lines.push(
    `- 规模：${manifest.summary.shotCount} 镜 / ${manifest.summary.sceneCount} 场 / ${manifest.summary.assetCount} 资产 / ${manifest.summary.groupCount} 个合生分组`,
  );
  lines.push(`- 总时长：${manifest.summary.totalDurationSec.toFixed(2)}s（裁切后 ${manifest.summary.effectiveDurationSec.toFixed(2)}s）`);
  lines.push(`- 通用负面提示词：${manifest.style.negativePrompt}`);
  lines.push('');
  lines.push('### 全局连戏锁定词表');
  lines.push('');
  if (manifest.lockPhrases.length === 0) {
    lines.push('- （暂无锁定词）');
  } else {
    for (const phrase of manifest.lockPhrases) lines.push(`- ${phrase}`);
  }
  lines.push('');
  lines.push('## 2. 资产参考图清单');
  lines.push('');
  if (manifest.assets.length === 0) {
    lines.push('（暂无资产）');
  } else {
    for (const asset of manifest.assets) {
      lines.push(`### @${asset.name}（${asset.type}）`);
      lines.push('');
      if (asset.summary) lines.push(`- 设定：${asset.summary}`);
      if (asset.appearancePrompt) lines.push(`- 外观提示词：${asset.appearancePrompt}`);
      if (asset.lockPhrase) lines.push(`- 连戏锁定词：${asset.lockPhrase}`);
      if (asset.consistencySeed) lines.push(`- 一致性 Seed：${asset.consistencySeed}`);
      if (asset.voiceProfile) lines.push(`- 音色：${asset.voiceProfile}`);
      if (asset.referenceImageUrl) lines.push(`- 主参考图：${asset.referenceImageUrl}`);
      if (asset.referenceViews.length > 0) {
        lines.push('- 多视图参考：');
        for (const view of asset.referenceViews) {
          lines.push(`  - ${view.label || view.kind}（${view.kind}${view.stale ? ' · 已过期' : ''}）：${view.imageUrl}`);
        }
      }
      if (asset.wardrobes.length > 0) {
        lines.push('- 服装设定：');
        for (const wardrobe of asset.wardrobes) {
          lines.push(`  - ${wardrobe.name}：${wardrobe.description}${wardrobe.imageUrl ? `（${wardrobe.imageUrl}）` : ''}`);
        }
      }
      lines.push('');
    }
  }

  lines.push('## 3. 逐镜投产卡');
  lines.push('');
  if (manifest.shots.length === 0) lines.push('（本集暂无镜头）');
  for (const shot of manifest.shots) {
    lines.push(`### 镜头 ${String(shot.index).padStart(2, '0')} · ${shot.title}`);
    lines.push('');
    lines.push(`- 镜头 ID：${shot.shotId}`);
    lines.push(`- 所属场次：${shot.sceneHeading || '未分场'}`);
    if (shot.sceneBlocking) lines.push(`- 开场走位句：${shot.sceneBlocking}`);
    lines.push(`- 合生分组：${shot.groupId || '（独立生成）'}`);
    lines.push(`- 景别 / 运镜 / 转场：${shot.shotSize} / ${shot.cameraMove} / ${shot.transition}`);
    lines.push(
      `- 时长 / 入出点：规划 ${shot.durationSec}s · 入点 ${shot.trimStartSec}s${
        shot.trimEndSec !== undefined ? ` · 出点 ${shot.trimEndSec}s` : ''
      } · 有效 ${shot.effectiveDurationSec.toFixed(2)}s`,
    );
    lines.push(`- 首帧静态提示词（文生图/首帧）：`);
    lines.push('');
    lines.push('```text');
    lines.push(shot.generationPrompt);
    lines.push('```');
    lines.push('');
    lines.push(`- 视频动态提示词（图生视频）：`);
    lines.push('');
    lines.push('```text');
    lines.push(shot.videoMotionPrompt);
    lines.push('```');
    lines.push('');
    if (shot.negativePrompt) lines.push(`- 负面提示词：${shot.negativePrompt}`);
    if (shot.lockPhrases.length > 0) lines.push(`- 本镜连戏锁：${shot.lockPhrases.join(' / ')}`);
    lines.push('');
    lines.push('#### 挂图顺序表');
    lines.push('');
    if (shot.referenceOrder.length === 0) {
      lines.push('（本镜无参考图）');
    } else {
      lines.push('| 顺序 | 槽位 | 参考图 URL | 管的范围 |');
      lines.push('| --- | --- | --- | --- |');
      for (const ref of shot.referenceOrder) {
        lines.push(`| ${ref.order} | 图${ref.order} | ${mdEscape(ref.url)} | ${mdEscape(ref.role)} |`);
      }
    }
    lines.push('');
    lines.push('#### 台词与配音');
    lines.push('');
    if (shot.dialogue) {
      lines.push(`- 说话人：${shot.speaker.name || '未指定'}（音色：${shot.speaker.voiceProfile || '默认'}）`);
      lines.push(`- 情绪：${shot.emotion || '—'}`);
      lines.push(`- 台词：「${shot.dialogue}」`);
    } else {
      lines.push('- （无台词）');
    }
    lines.push('');
    if (shot.startFrameUrl || shot.endFrameUrl || shot.videoUrl || shot.audioUrl) {
      lines.push('#### 已生成素材');
      lines.push('');
      if (shot.startFrameUrl) lines.push(`- 首帧：${shot.startFrameUrl}`);
      if (shot.endFrameUrl) lines.push(`- 尾帧：${shot.endFrameUrl}`);
      if (shot.videoUrl) lines.push(`- 视频：${shot.videoUrl}`);
      if (shot.audioUrl) lines.push(`- 配音：${shot.audioUrl}`);
      lines.push('');
    }
  }

  lines.push('## 4. GROUP 多镜合生分组汇总表');
  lines.push('');
  if (manifest.groups.length === 0) {
    lines.push('（暂无 GROUP 合生分组）');
  } else {
    lines.push('| 分组 | 包含镜头 | 时间范围 | 总时长 | 参考图顺序 | 动态提示词 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const group of manifest.groups) {
      lines.push(
        `| ${mdEscape(group.groupId)} | ${mdEscape(
          group.shots.map((item) => `#${item.index} ${item.title}`).join('、'),
        )} | ${group.startSec.toFixed(2)}s - ${group.endSec.toFixed(2)}s | ${group.totalDurationSec.toFixed(2)}s | ${mdEscape(
          group.referenceImageUrls.map((url, i) => `图${i + 1}:${url}`).join('\n'),
        )} | ${mdEscape(group.videoMotionPrompt)} |`,
      );
    }
    lines.push('');
    for (const group of manifest.groups) {
      lines.push(`### ${group.groupId}`);
      lines.push('');
      lines.push(`- 镜头：${group.shots.map((item) => `#${item.index} ${item.title}`).join(' → ')}`);
      lines.push(`- 时间范围：${group.startSec.toFixed(2)}s - ${group.endSec.toFixed(2)}s（${group.totalDurationSec.toFixed(2)}s）`);
      lines.push('- 动态提示词汇总：');
      lines.push('');
      lines.push('```text');
      lines.push(group.videoMotionPrompt);
      lines.push('```');
      lines.push('');
      lines.push('- 挂图顺序：');
      if (group.referenceImageUrls.length === 0) {
        lines.push('  - （无参考图）');
      } else {
        group.referenceImageUrls.forEach((url, index) => {
          lines.push(`  - 图${index + 1}：${url}`);
        });
      }
      lines.push('');
    }
  }

  lines.push('## 5. 台词配音本');
  lines.push('');
  if (manifest.voiceoverScript.length === 0) {
    lines.push('（本集无台词）');
  } else {
    lines.push('| 序号 | 镜头 | 说话人 | 音色 | 情绪 | 台词 | 时长 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const line of manifest.voiceoverScript) {
      lines.push(
        `| ${line.index} | #${line.index} ${mdEscape(line.shotTitle)} | ${mdEscape(line.speakerName)} | ${mdEscape(
          line.voiceProfile,
        )} | ${mdEscape(line.emotion)} | ${mdEscape(line.text)} | ${line.durationSec}s |`,
      );
    }
  }
  lines.push('');
  lines.push('## 6. 剪辑参数');
  lines.push('');
  lines.push(`- 帧率：${manifest.editParams.fps} fps`);
  lines.push(`- 可选分辨率：${manifest.editParams.resolutions.join(' / ')}`);
  lines.push(`- 音频响度统一：${manifest.editParams.audioLoudnorm}`);
  lines.push('');
  lines.push('| 镜头 | 转场 | 入点(s) | 出点(s) | 有效时长(s) |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const trim of manifest.editParams.trims) {
    const transition = manifest.editParams.transitions.find((item) => item.shotId === trim.shotId);
    lines.push(
      `| #${trim.index} ${mdEscape(trim.shotId)} | ${mdEscape(transition?.transition ?? 'cut')} | ${trim.trimStartSec} | ${
        trim.trimEndSec !== undefined ? trim.trimEndSec : ''
      } | ${trim.effectiveDurationSec.toFixed(2)} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

export function buildEpisodeProductionPack(bundle: ProductionPackBundle): EpisodeProductionPack {
  const { project, episode, scenes, shots, assets } = bundle;
  const assetMap = new Map(assets.map((asset) => [asset.id, asset] as const));
  const sceneMap = new Map(scenes.map((scene) => [scene.id, scene] as const));
  const generatedAt = new Date().toISOString();

  const compiledShots = shots.map((shot, i) => {
    const scene = shot.sceneId ? sceneMap.get(shot.sceneId) : undefined;
    const boundAssets = shot.boundAssetIds
      .map((id) => assetMap.get(id))
      .filter((item): item is Asset => Boolean(item));
    const compiled = compileShotPrompt({
      project,
      shot,
      boundAssets,
      scene,
      frameTarget: 'start',
      strictBoundIds: true,
    });
    const trimStartSec =
      typeof shot.trimStartSec === 'number' && Number.isFinite(shot.trimStartSec) && shot.trimStartSec > 0
        ? shot.trimStartSec
        : 0;
    const trimEndSec =
      typeof shot.trimEndSec === 'number' && Number.isFinite(shot.trimEndSec) ? shot.trimEndSec : undefined;
    const planned = Math.max(0.5, Number.isFinite(shot.durationSec) ? shot.durationSec : 3);
    const effectiveDurationSec =
      trimEndSec !== undefined && trimEndSec > trimStartSec
        ? Math.min(planned, trimEndSec - trimStartSec)
        : planned;
    const referenceOrder: ProductionPackReferenceRow[] = compiled.referenceImageUrls.map((url, idx) => ({
      order: idx + 1,
      url,
      ...resolveReferenceRole(url, assets, boundAssets),
    }));
    const speakerAsset = shot.speakerAssetId ? assetMap.get(shot.speakerAssetId) : undefined;
    const shotIndex = i + 1;
    return {
      shot,
      shotIndex,
      sceneHeading: scene?.heading ?? '',
      sceneBlocking: describeStaging(scene?.staging),
      compiled,
      referenceOrder,
      effectiveDurationSec,
      trimStartSec,
      trimEndSec,
      speakerAsset,
      pack: {
        index: shotIndex,
        shotId: shot.id,
        title: shot.title,
        sceneId: shot.sceneId,
        sceneHeading: scene?.heading ?? '',
        sceneBlocking: describeStaging(scene?.staging),
        groupId: clean(shot.groupId),
        shotSize: shot.shotSize,
        cameraMove: shot.cameraMove,
        transition: shot.transition,
        durationSec: shot.durationSec,
        trimStartSec,
        ...(trimEndSec !== undefined ? { trimEndSec } : {}),
        effectiveDurationSec,
        generationPrompt: compiled.generationPrompt,
        videoMotionPrompt: compiled.videoMotionPrompt,
        negativePrompt: compiled.negativePrompt,
        referenceImageUrls: [...compiled.referenceImageUrls],
        referenceOrder,
        lockPhrases: [...compiled.lockPhrases],
        dialogue: shot.dialogue,
        emotion: shot.emotion,
        speaker: {
          ...(shot.speakerAssetId ? { id: shot.speakerAssetId } : {}),
          name: speakerAsset?.name ?? '',
          voiceProfile: speakerAsset?.voiceProfile ?? '',
        },
        boundAssets: boundAssets.map((asset) => ({ id: asset.id, name: asset.name, type: asset.type })),
        status: shot.status,
        ...(shot.startFrameUrl ? { startFrameUrl: shot.startFrameUrl } : {}),
        ...(shot.endFrameUrl ? { endFrameUrl: shot.endFrameUrl } : {}),
        ...(shot.videoUrl ? { videoUrl: shot.videoUrl } : {}),
        ...(shot.audioUrl ? { audioUrl: shot.audioUrl } : {}),
      } satisfies ProductionPackShot,
    };
  });

  const packShots = compiledShots.map((item) => item.pack);

  // Global lock phrases: all asset lock phrases plus any extra prompt locks, stable dedupe.
  const lockPhrases: string[] = [];
  const seenLocks = new Set<string>();
  const pushLock = (phrase: string): void => {
    const trimmed = clean(phrase);
    if (!trimmed || seenLocks.has(trimmed)) return;
    seenLocks.add(trimmed);
    lockPhrases.push(trimmed);
  };
  for (const asset of assets) {
    if (asset.lockPhrase) pushLock(asset.lockPhrase);
  }
  for (const item of compiledShots) {
    for (const phrase of item.compiled.lockPhrases) pushLock(phrase);
  }

  // Build grouped multi-shot segments by groupId.
  const groupMap = new Map<string, typeof compiledShots>();
  for (const item of compiledShots) {
    if (!item.pack.groupId) continue;
    const list = groupMap.get(item.pack.groupId) ?? [];
    list.push(item);
    groupMap.set(item.pack.groupId, list);
  }
  let cursor = 0;
  const startOffsets = new Map<string, { startSec: number; endSec: number }>();
  for (const item of compiledShots) {
    const startSec = cursor;
    cursor += item.effectiveDurationSec;
    startOffsets.set(item.pack.shotId, { startSec, endSec: cursor });
  }
  const groups: ProductionPackGroup[] = [...groupMap.entries()].map(([groupId, items]) => {
    const refUrls: string[] = [];
    for (const item of items) {
      for (const url of item.pack.referenceImageUrls) {
        if (!refUrls.includes(url)) refUrls.push(url);
      }
    }
    const startSec = startOffsets.get(items[0]!.pack.shotId)?.startSec ?? 0;
    const endSec = startOffsets.get(items[items.length - 1]!.pack.shotId)?.endSec ?? startSec;
    return {
      groupId,
      shotIds: items.map((item) => item.pack.shotId),
      shotIndexes: items.map((item) => item.shotIndex),
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      totalDurationSec: Number((endSec - startSec).toFixed(2)),
      videoMotionPrompt: items
        .map((item) => `【镜头 ${item.shotIndex} · ${item.pack.title}】${item.pack.videoMotionPrompt}`)
        .join('\n'),
      referenceImageUrls: refUrls,
      shots: items.map((item) => ({
        index: item.shotIndex,
        shotId: item.pack.shotId,
        title: item.pack.title,
        durationSec: item.effectiveDurationSec,
        videoMotionPrompt: item.pack.videoMotionPrompt,
      })),
    };
  });

  const voiceoverScript: ProductionPackVoiceLine[] = compiledShots
    .filter((item) => item.shot.dialogue.trim().length > 0)
    .map((item) => ({
      index: item.shotIndex,
      shotId: item.pack.shotId,
      shotTitle: item.pack.title,
      speakerName: item.pack.speaker.name,
      voiceProfile: item.pack.speaker.voiceProfile,
      emotion: item.shot.emotion,
      text: item.shot.dialogue,
      durationSec: item.effectiveDurationSec,
    }));

  const totalDurationSec = shots.reduce(
    (sum, shot) => sum + Math.max(0.5, Number.isFinite(shot.durationSec) ? shot.durationSec : 3),
    0,
  );
  const effectiveDurationSec = compiledShots.reduce((sum, item) => sum + item.effectiveDurationSec, 0);

  const manifest: EpisodeProductionPackManifest = {
    formatVersion: '1.0',
    generatedAt,
    project: {
      id: project.id,
      title: project.title,
      logline: project.logline,
      genre: project.genre,
      visualStyle: project.visualStyle,
      aspectRatio: project.aspectRatio,
    },
    episode: {
      id: episode.id,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      synopsis: episode.synopsis,
    },
    summary: {
      shotCount: shots.length,
      sceneCount: scenes.length,
      assetCount: assets.length,
      groupCount: groups.length,
      totalDurationSec: Number(totalDurationSec.toFixed(2)),
      effectiveDurationSec: Number(effectiveDurationSec.toFixed(2)),
    },
    style: {
      visualStyle: project.visualStyle,
      aspectRatio: project.aspectRatio,
      negativePrompt: compiledShots[0]?.pack.negativePrompt ?? '',
    },
    lockPhrases,
    assets: assets.map((asset) => ({
      id: asset.id,
      type: asset.type,
      name: asset.name,
      summary: asset.summary,
      appearancePrompt: asset.appearancePrompt,
      consistencySeed: asset.consistencySeed,
      voiceProfile: asset.voiceProfile,
      lockPhrase: asset.lockPhrase ?? '',
      referenceImageUrl: asset.referenceImageUrl,
      referenceViews: (asset.referenceViews ?? []).map((view) => ({
        kind: view.kind,
        label: view.label,
        imageUrl: view.imageUrl,
        stale: Boolean(view.stale),
      })),
      wardrobes: (asset.wardrobes ?? []).map((wardrobe) => ({
        id: wardrobe.id,
        name: wardrobe.name,
        description: wardrobe.description,
        imageUrl: wardrobe.imageUrl ?? '',
      })),
    })),
    shots: packShots,
    groups,
    voiceoverScript,
    editParams: {
      fps: 30,
      resolutions: ['720p', '1080p'],
      audioLoudnorm: 'loudnorm=I=-16:TP=-1.5:LRA=11',
      trims: compiledShots.map((item) => ({
        shotId: item.pack.shotId,
        index: item.shotIndex,
        trimStartSec: item.trimStartSec,
        ...(item.trimEndSec !== undefined ? { trimEndSec: item.trimEndSec } : {}),
        effectiveDurationSec: Number(item.effectiveDurationSec.toFixed(2)),
      })),
      transitions: compiledShots.map((item) => ({
        shotId: item.pack.shotId,
        index: item.shotIndex,
        transition: item.pack.transition,
      })),
    },
  };

  return { manifest, markdown: buildMarkdown(manifest) };
}
