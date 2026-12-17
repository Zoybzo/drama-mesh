import {
  CAMERA_MOVES,
  type Asset,
  type Episode,
  type Project,
  type QualityCheckReport,
  type QualityIssue,
  type QualitySeverity,
  type QualityStage,
  type ScriptScene,
  type Shot,
} from '@drama-mesh/shared';
import { newId } from '../lib/common.js';
import type { StudioStore, UpdateShotData } from '../db/store.js';

/* -------------------------------------------------------------------------- */
/* Quality gate bundle & constants                                             */
/* -------------------------------------------------------------------------- */

export interface QualityCheckBundle {
  project?: Project;
  episode?: Episode;
  scenes: ScriptScene[];
  shots: Shot[];
  assets: Asset[];
}

export const QUALITY_RULE_CODES = {
  EP_NO_SCENES: 'EP_NO_SCENES',
  EP_NO_SHOTS: 'EP_NO_SHOTS',
  EP_MISSING_OPENING_HOOK: 'EP_MISSING_OPENING_HOOK',
  SCENE_NO_STAGING: 'SCENE_NO_STAGING',
  ASSET_MISSING_REF_IMAGE: 'ASSET_MISSING_REF_IMAGE',
  ASSET_STALE_VIEWS: 'ASSET_STALE_VIEWS',
  CHAR_MISSING_LOCK_PHRASE: 'CHAR_MISSING_LOCK_PHRASE',
  SHOT_UNBOUND_SPEAKER: 'SHOT_UNBOUND_SPEAKER',
  SHOT_DANGLING_ASSET: 'SHOT_DANGLING_ASSET',
  SHOT_DURATION_PACING: 'SHOT_DURATION_PACING',
  SHOT_DIALOGUE_DURATION_MISMATCH: 'SHOT_DIALOGUE_DURATION_MISMATCH',
  SHOT_EMPTY_VISUAL_PROMPT: 'SHOT_EMPTY_VISUAL_PROMPT',
  SHOT_MISSING_MOTION_PROMPT: 'SHOT_MISSING_MOTION_PROMPT',
  SHOT_MISSING_START_FRAME: 'SHOT_MISSING_START_FRAME',
  SHOT_MISSING_DIALOGUE_AUDIO: 'SHOT_MISSING_DIALOGUE_AUDIO',
} as const;

export const MIN_SHOT_DURATION_SEC = 1.5;
export const MAX_SHOT_DURATION_SEC = 8;
export const DIALOGUE_SEC_PER_CHAR = 0.24;
export const DIALOGUE_BASE_OVERHEAD_SEC = 0.5;
export const DIALOGUE_DURATION_TOLERANCE = 0.25;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function dialogueCharCount(dialogue: string): number {
  return Array.from(
    dialogue.replace(/[\s，。！？、；：,.!?;:"'“”‘’（）()《》【】\[\]—…·\-]/g, ''),
  ).length;
}

/** Estimated spoken duration for Chinese dialogue: 0.24s per character + 0.5s. */
export function estimateDialogueDuration(dialogue: string): number {
  const chars = dialogueCharCount(dialogue);
  if (chars <= 0) return 0;
  return round1(chars * DIALOGUE_SEC_PER_CHAR + DIALOGUE_BASE_OVERHEAD_SEC);
}

export function buildDefaultMotionPrompt(shot: Shot): string {
  const cameraLabel =
    CAMERA_MOVES.find((move) => move.value === shot.cameraMove)?.label ?? shot.cameraMove;
  const visual = shot.visualPrompt.trim() || shot.title;
  return `镜头${cameraLabel}（${shot.cameraMove}）：${visual}。人物细微表情、呼吸与衣料自然摆动，${shot.durationSec} 秒连贯动态，画面稳定无闪烁。`.slice(
    0,
    240,
  );
}

function extractLockPhraseFromAsset(asset: Asset): string {
  const appearance = asset.appearancePrompt.trim();
  if (appearance) {
    const firstSentence = appearance.split(/[。；;\n]/)[0]?.trim() ?? '';
    const source = firstSentence || appearance;
    return source.slice(0, 120);
  }
  const summary = asset.summary.trim();
  if (summary) return summary.slice(0, 120);
  return `${asset.name} 固定发型、服装与配饰，跨镜保持一致`;
}

/* -------------------------------------------------------------------------- */
/* Deterministic 15-rule quality gate                                          */
/* -------------------------------------------------------------------------- */

interface IssueInput {
  ruleCode: string;
  severity: QualitySeverity;
  stage: QualityStage;
  entityType: QualityIssue['entityType'];
  entityId?: string;
  entityTitle?: string;
  message: string;
  suggestion: string;
  autoFixable?: boolean;
  autoFixAction?: string;
}

export function runEpisodeQualityCheck(
  bundle: QualityCheckBundle,
  episodeId: string,
): QualityCheckReport {
  const issues: QualityIssue[] = [];
  const push = (input: IssueInput): void => {
    const issue: QualityIssue = {
      id: newId('qc'),
      ruleCode: input.ruleCode,
      severity: input.severity,
      stage: input.stage,
      entityType: input.entityType,
      entityId: input.entityId,
      entityTitle: input.entityTitle,
      message: input.message,
      suggestion: input.suggestion,
      autoFixable: input.autoFixable ?? false,
      autoFixAction: input.autoFixAction,
    };
    issues.push(issue);
  };

  const episodeTitle = bundle.episode?.title || `剧集 ${episodeId}`;
  const scenes = [...bundle.scenes].sort((a, b) => a.orderIndex - b.orderIndex);
  const shots = [...bundle.shots].sort((a, b) => a.orderIndex - b.orderIndex);
  const assets = bundle.assets;
  const assetById = new Map(assets.map((asset) => [asset.id, asset] as const));

  // 1) EP_NO_SCENES
  if (scenes.length === 0) {
    push({
      ruleCode: QUALITY_RULE_CODES.EP_NO_SCENES,
      severity: 'error',
      stage: 'script',
      entityType: 'episode',
      entityId: episodeId,
      entityTitle: episodeTitle,
      message: '本集没有任何剧本场次，无法进入分镜与导出。',
      suggestion: '先在剧本工坊编写或通过 AI 生成/拆解本集剧本场次。',
      autoFixable: false,
    });
  }

  // 2) EP_NO_SHOTS
  if (shots.length === 0) {
    push({
      ruleCode: QUALITY_RULE_CODES.EP_NO_SHOTS,
      severity: 'error',
      stage: 'storyboard',
      entityType: 'episode',
      entityId: episodeId,
      entityTitle: episodeTitle,
      message: '本集没有任何分镜镜头，无法生成首帧或视频。',
      suggestion: '在分镜导演台添加镜头，或使用 AI 拆解把剧本转成镜头表。',
      autoFixable: false,
    });
  }

  // 3) EP_MISSING_OPENING_HOOK
  const firstScene = scenes[0];
  if (firstScene && !(firstScene.hookTag ?? '').trim()) {
    push({
      ruleCode: QUALITY_RULE_CODES.EP_MISSING_OPENING_HOOK,
      severity: 'warning',
      stage: 'script',
      entityType: 'scene',
      entityId: firstScene.id,
      entityTitle: firstScene.heading,
      message: '首场缺少黄金 3 秒钩子标记（hookTag）。',
      suggestion: '在首场标注「开场钩子」并强化前 3 秒冲突、悬念或反转。',
      autoFixable: false,
    });
  }

  // 4) SCENE_NO_STAGING
  for (const scene of scenes) {
    const hasStaging =
      Boolean(scene.staging) &&
      (scene.staging!.placements.length > 0 || Boolean(scene.staging!.blockingText.trim()));
    if (!hasStaging) {
      push({
        ruleCode: QUALITY_RULE_CODES.SCENE_NO_STAGING,
        severity: 'info',
        stage: 'script',
        entityType: 'scene',
        entityId: scene.id,
        entityTitle: scene.heading,
        message: '场次尚未配置 2D 开场站位调度（staging）。',
        suggestion: '在剧本场次中设置开场站位与走位调度，便于分镜稳定生成。',
        autoFixable: false,
      });
    }
  }

  // 5) ASSET_MISSING_REF_IMAGE (referenced character / scene assets)
  const referencedIds = new Set<string>();
  for (const shot of shots) {
    for (const id of shot.boundAssetIds) referencedIds.add(id);
    if (shot.speakerAssetId) referencedIds.add(shot.speakerAssetId);
  }
  for (const assetId of referencedIds) {
    const asset = assetById.get(assetId);
    if (!asset) continue;
    if (asset.type !== 'character' && asset.type !== 'scene') continue;
    if (!asset.referenceImageUrl.trim()) {
      push({
        ruleCode: QUALITY_RULE_CODES.ASSET_MISSING_REF_IMAGE,
        severity: 'error',
        stage: 'assets',
        entityType: 'asset',
        entityId: asset.id,
        entityTitle: asset.name,
        message: `本集镜头引用的${asset.type === 'character' ? '角色' : '场景'}资产「${asset.name}」缺少定妆参考图。`,
        suggestion: '在资产定妆库为该资产生成或上传参考图，确保跨镜形象一致。',
        autoFixable: false,
      });
    }
  }

  // 6) ASSET_STALE_VIEWS
  for (const asset of assets) {
    if (asset.type !== 'character') continue;
    const staleViews = (asset.referenceViews ?? []).filter((view) => view.stale === true);
    if (staleViews.length > 0) {
      push({
        ruleCode: QUALITY_RULE_CODES.ASSET_STALE_VIEWS,
        severity: 'warning',
        stage: 'assets',
        entityType: 'asset',
        entityId: asset.id,
        entityTitle: asset.name,
        message: `角色资产「${asset.name}」有 ${staleViews.length} 个衍生参考视图已过期（${staleViews
          .map((view) => view.label || view.kind)
          .join('、')}），主锚点更新后尚未重出。`,
        suggestion: '基于最新正面锚点重新生成已标过期的衍生视图。',
        autoFixable: false,
      });
    }
  }

  // 7) CHAR_MISSING_LOCK_PHRASE
  for (const asset of assets) {
    if (asset.type !== 'character') continue;
    if ((asset.lockPhrase ?? '').trim()) continue;
    push({
      ruleCode: QUALITY_RULE_CODES.CHAR_MISSING_LOCK_PHRASE,
      severity: 'warning',
      stage: 'assets',
      entityType: 'asset',
      entityId: asset.id,
      entityTitle: asset.name,
      message: `角色资产「${asset.name}」缺少跨镜连戏锁定词（lockPhrase）。`,
      suggestion: '填写角色固定发型、服装与特征描述，确保跨镜一致性。',
      autoFixable: true,
      autoFixAction: 'fill_lock_phrase_from_appearance',
    });
  }

  // Per-shot rules 8-15
  for (const shot of shots) {
    const shotTitle = shot.title || `镜头 ${shot.orderIndex + 1}`;

    // 8) SHOT_UNBOUND_SPEAKER
    if (shot.speakerAssetId && !shot.boundAssetIds.includes(shot.speakerAssetId)) {
      const speakerName = assetById.get(shot.speakerAssetId)?.name ?? shot.speakerAssetId;
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_UNBOUND_SPEAKER,
        severity: 'error',
        stage: 'storyboard',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: `镜头设置了说话人「${speakerName}」，但未加入绑定资产列表（boundAssetIds）。`,
        suggestion: '把说话人资产加入镜头绑定资产，避免生成时角色形象丢失。',
        autoFixable: true,
        autoFixAction: 'bind_speaker_asset',
      });
    }

    // 9) SHOT_DANGLING_ASSET
    const danglingIds = shot.boundAssetIds.filter((id) => !assetById.has(id));
    if (danglingIds.length > 0) {
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_DANGLING_ASSET,
        severity: 'error',
        stage: 'storyboard',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: `镜头绑定的资产包含已删除或不存在的 ID：${danglingIds.join('、')}。`,
        suggestion: '移除悬空资产 ID，或重新绑定正确资产。',
        autoFixable: true,
        autoFixAction: 'remove_dangling_asset_ids',
      });
    }

    // 10) SHOT_DURATION_PACING
    if (shot.durationSec < MIN_SHOT_DURATION_SEC || shot.durationSec > MAX_SHOT_DURATION_SEC) {
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_DURATION_PACING,
        severity: 'warning',
        stage: 'storyboard',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: `镜头时长 ${shot.durationSec}s 超出短剧单镜推荐范围（${MIN_SHOT_DURATION_SEC}s - ${MAX_SHOT_DURATION_SEC}s）。`,
        suggestion: `将镜头时长调整到 ${MIN_SHOT_DURATION_SEC}s - ${MAX_SHOT_DURATION_SEC}s 区间内。`,
        autoFixable: true,
        autoFixAction: 'clamp_shot_duration',
      });
    }

    // 11) SHOT_DIALOGUE_DURATION_MISMATCH
    const dialogue = shot.dialogue.trim();
    if (dialogue) {
      const expected = estimateDialogueDuration(dialogue);
      if (expected > 0 && expected > shot.durationSec * (1 + DIALOGUE_DURATION_TOLERANCE)) {
        push({
          ruleCode: QUALITY_RULE_CODES.SHOT_DIALOGUE_DURATION_MISMATCH,
          severity: 'warning',
          stage: 'storyboard',
          entityType: 'shot',
          entityId: shot.id,
          entityTitle: shotTitle,
          message: `镜头台词约 ${dialogueCharCount(dialogue)} 字，按语速折算需 ${expected}s，超过镜头时长 ${shot.durationSec}s 的 25%，导出易被截断或节奏失真。`,
          suggestion: `将镜头时长对齐至约 ${expected}s，或精简台词。`,
          autoFixable: true,
          autoFixAction: 'align_duration_to_dialogue',
        });
      }
    }

    // 12) SHOT_EMPTY_VISUAL_PROMPT
    if (!shot.visualPrompt.trim()) {
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_EMPTY_VISUAL_PROMPT,
        severity: 'error',
        stage: 'storyboard',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: '镜头缺少画面提示词（visualPrompt）。',
        suggestion: '补充画面构图、人物动作、环境光影与镜头景别描述。',
        autoFixable: false,
      });
    }

    // 13) SHOT_MISSING_MOTION_PROMPT
    if (!(shot.motionPrompt ?? '').trim()) {
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_MISSING_MOTION_PROMPT,
        severity: 'info',
        stage: 'storyboard',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: '镜头缺少独立视频动态提示词（motionPrompt）。',
        suggestion: '补充人物动作、表情变化与镜头运动描述，提升图生视频稳定性。',
        autoFixable: true,
        autoFixAction: 'generate_motion_prompt',
      });
    }

    // 14) SHOT_MISSING_START_FRAME
    const hasStartFrame =
      Boolean(shot.startFrameUrl?.trim()) ||
      (shot.mediaHistory ?? []).some((take) => take.kind === 'start_frame' && Boolean(take.url));
    if (!hasStartFrame) {
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_MISSING_START_FRAME,
        severity: 'warning',
        stage: 'storyboard',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: '镜头尚未生成首帧画面。',
        suggestion: '在分镜导演台生成本镜头的首帧画面，作为视频生成起点。',
        autoFixable: false,
      });
    }

    // 15) SHOT_MISSING_DIALOGUE_AUDIO
    const hasAudio =
      Boolean(shot.audioUrl?.trim()) ||
      (shot.mediaHistory ?? []).some((take) => take.kind === 'audio' && Boolean(take.url));
    if (dialogue && !hasAudio) {
      push({
        ruleCode: QUALITY_RULE_CODES.SHOT_MISSING_DIALOGUE_AUDIO,
        severity: 'warning',
        stage: 'timeline',
        entityType: 'shot',
        entityId: shot.id,
        entityTitle: shotTitle,
        message: '镜头包含台词，但尚未生成或上传配音（audioUrl）。',
        suggestion: '在时间轴或镜头面板生成 TTS 配音，或上传真人录音。',
        autoFixable: false,
      });
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') errorCount += 1;
    else if (issue.severity === 'warning') warningCount += 1;
    else infoCount += 1;
  }
  const score = Math.max(0, 100 - errorCount * 12 - warningCount * 4 - infoCount * 1);

  return {
    projectId: bundle.project?.id ?? '',
    episodeId,
    score,
    passed: errorCount === 0,
    errorCount,
    warningCount,
    infoCount,
    checkedAt: new Date().toISOString(),
    issues,
  };
}

/* -------------------------------------------------------------------------- */
/* Auto-fix                                                                    */
/* -------------------------------------------------------------------------- */

export interface QualityAutoFixResult {
  fixedCount: number;
  fixedNotes: string[];
  report: QualityCheckReport;
  updatedAssetIds: string[];
  updatedShotIds: string[];
}

export function autoFixEpisodeQualityIssues(
  store: StudioStore,
  projectId: string,
  episodeId: string,
  actorName: string,
  ruleCodes?: string[],
): QualityAutoFixResult {
  const loadBundle = (): QualityCheckBundle => {
    const context = store.getEpisodeContext(episodeId);
    const project = store.getProject(projectId);
    return {
      project,
      episode: context?.episode,
      scenes: store.listScenesByEpisode(episodeId),
      shots: store.listShotsByEpisode(episodeId),
      assets: store.listAssets(projectId),
    };
  };

  const initialBundle = loadBundle();
  const initialReport = runEpisodeQualityCheck(initialBundle, episodeId);
  const allowedCodes =
    ruleCodes && ruleCodes.length > 0 ? new Set(ruleCodes) : null;
  const targetIssues = initialReport.issues.filter(
    (issue) =>
      issue.autoFixable === true && (allowedCodes === null || allowedCodes.has(issue.ruleCode)),
  );

  const fixedNotes: string[] = [];
  const updatedAssetIds = new Set<string>();
  const updatedShotIds = new Set<string>();
  if (targetIssues.length === 0) {
    return {
      fixedCount: 0,
      fixedNotes,
      report: initialReport,
      updatedAssetIds: [],
      updatedShotIds: [],
    };
  }

  const assetById = new Map(initialBundle.assets.map((asset) => [asset.id, asset] as const));

  // Asset auto-fixes (rule 7): CHAR_MISSING_LOCK_PHRASE
  for (const issue of targetIssues) {
    if (issue.ruleCode !== QUALITY_RULE_CODES.CHAR_MISSING_LOCK_PHRASE) continue;
    if (!issue.entityId) continue;
    const asset = store.getAsset(issue.entityId);
    if (!asset || asset.lockPhrase?.trim()) continue;
    const lockPhrase = extractLockPhraseFromAsset(asset);
    const updated = store.updateAsset(asset.id, { lockPhrase }, actorName);
    if (!updated) continue;
    assetById.set(updated.id, updated);
    updatedAssetIds.add(asset.id);
    fixedNotes.push(`角色「${asset.name}」已从定妆描述生成连戏锁定词：${lockPhrase}`);
  }

  // Group shot issues by shot and apply one coalesced patch per shot.
  const shotIssues = new Map<string, QualityIssue[]>();
  for (const issue of targetIssues) {
    if (issue.entityType !== 'shot' || !issue.entityId) continue;
    const list = shotIssues.get(issue.entityId);
    if (list) list.push(issue);
    else shotIssues.set(issue.entityId, [issue]);
  }

  for (const [shotId, issues] of shotIssues) {
    const shot = store.getShot(shotId);
    if (!shot) continue;
    const codes = new Set(issues.map((issue) => issue.ruleCode));
    const patch: UpdateShotData = {};
    const changes: string[] = [];

    // Rule 8 + 9: asset bindings
    if (
      codes.has(QUALITY_RULE_CODES.SHOT_UNBOUND_SPEAKER) ||
      codes.has(QUALITY_RULE_CODES.SHOT_DANGLING_ASSET)
    ) {
      let bound = [...shot.boundAssetIds];
      let changed = false;
      if (
        codes.has(QUALITY_RULE_CODES.SHOT_DANGLING_ASSET) &&
        bound.some((id) => !assetById.has(id))
      ) {
        const before = bound.length;
        bound = bound.filter((id) => assetById.has(id));
        if (bound.length !== before) {
          changes.push(`移除 ${before - bound.length} 个悬空资产绑定`);
          changed = true;
        }
      }
      if (
        codes.has(QUALITY_RULE_CODES.SHOT_UNBOUND_SPEAKER) &&
        shot.speakerAssetId &&
        !bound.includes(shot.speakerAssetId) &&
        assetById.has(shot.speakerAssetId)
      ) {
        bound.push(shot.speakerAssetId);
        changes.push(`补绑说话人资产「${assetById.get(shot.speakerAssetId)?.name ?? shot.speakerAssetId}」`);
        changed = true;
      }
      if (changed) patch.boundAssetIds = bound;
    }

    // Rules 10 + 11: duration pacing & dialogue alignment
    const wantsPacing = codes.has(QUALITY_RULE_CODES.SHOT_DURATION_PACING);
    const wantsDialogueAlign = codes.has(QUALITY_RULE_CODES.SHOT_DIALOGUE_DURATION_MISMATCH);
    if (wantsPacing || wantsDialogueAlign) {
      let target = shot.durationSec;
      if (wantsDialogueAlign && shot.dialogue.trim()) {
        const expected = estimateDialogueDuration(shot.dialogue);
        if (expected > shot.durationSec * (1 + DIALOGUE_DURATION_TOLERANCE)) {
          target = expected;
        }
      }
      if (wantsPacing || wantsDialogueAlign) {
        target = Math.min(MAX_SHOT_DURATION_SEC, Math.max(MIN_SHOT_DURATION_SEC, target));
      }
      const rounded = round1(target);
      if (Math.abs(rounded - shot.durationSec) >= 0.05) {
        patch.durationSec = rounded;
        changes.push(`镜头时长 ${shot.durationSec}s → ${rounded}s`);
      }
    }

    // Rule 13: motion prompt
    if (
      codes.has(QUALITY_RULE_CODES.SHOT_MISSING_MOTION_PROMPT) &&
      !(shot.motionPrompt ?? '').trim()
    ) {
      patch.motionPrompt = buildDefaultMotionPrompt(shot);
      changes.push('补充默认视频动态提示词');
    }

    if (Object.keys(patch).length === 0) continue;
    const updated = store.updateShot(shotId, patch, actorName);
    if (!updated) continue;
    updatedShotIds.add(shotId);
    fixedNotes.push(`镜头「${shot.title}」：${changes.join('；')}`);
  }

  const refreshedBundle = loadBundle();
  const report = runEpisodeQualityCheck(refreshedBundle, episodeId);
  return {
    fixedCount: fixedNotes.length,
    fixedNotes,
    report,
    updatedAssetIds: [...updatedAssetIds],
    updatedShotIds: [...updatedShotIds],
  };
}
