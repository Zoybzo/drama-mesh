import {
  AGENT_CREW_OPERATION_VALUES,
  AGENT_ROLES,
  agentCrewApplySchema,
  createAssetSchema,
  createSceneSchema,
  createShotSchema,
  projectOutlineSchema,
  updateAssetSchema,
  updateSceneSchema,
  updateShotSchema,
  type AgentCrewOperation,
  type AgentCrewOperationKind,
  type AgentCrewPlan,
  type AgentCrewRunInput,
  type AgentCrewStep,
  type AgentRoleKey,
  type Asset,
  type Episode,
  type ProjectBundle,
  type ProjectOutline,
  type ProviderSettings,
  type ScriptScene,
  type Shot,
  type ShotSize,
} from '@drama-mesh/shared';
import { newId, nowIso, type Actor } from '../lib/common.js';
import { StoreError } from '../db/store.js';
import { extractJsonFromText, llmReady, tryLlmChat } from './ai-provider.js';
import { resolveAgentPrompt } from './outline-engine.js';
import { buildDefaultMotionPrompt, runEpisodeQualityCheck } from './quality-gate.js';
import { publishProjectEvent } from '../routes/events.js';
import { parseWith, type RouteContext } from '../routes/context.js';

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeOperation(
  op: AgentCrewOperationKind,
  targetId: string | undefined,
  summary: string,
  payload: Record<string, unknown>,
): AgentCrewOperation {
  return {
    op,
    ...(targetId ? { targetId } : {}),
    summary,
    payload,
  };
}

function agentLabel(agent: AgentRoleKey): string {
  return AGENT_ROLES.find((role) => role.value === agent)?.label ?? agent;
}

function parseChineseNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const digits: Record<string, number> = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  if (trimmed === '十') return 10;
  if (trimmed.includes('十')) {
    const [tensRaw, onesRaw] = trimmed.split('十');
    const tens = tensRaw ? (digits[tensRaw] ?? 0) : 1;
    const ones = onesRaw ? (digits[onesRaw] ?? 0) : 0;
    return tens * 10 + ones;
  }
  return digits[trimmed] ?? null;
}

function resolveTargetEpisode(
  bundle: ProjectBundle,
  episodeId: string | null | undefined,
  instruction: string,
): Episode | undefined {
  const episodes = [...bundle.episodes].sort((a, b) => a.orderIndex - b.orderIndex);
  if (episodeId) {
    const found = episodes.find((episode) => episode.id === episodeId);
    if (!found) throw new StoreError('剧集不存在或不属于当前项目', 'EPISODE_NOT_FOUND');
    return found;
  }
  const match = instruction.match(/第\s*([0-9一二三四五六七八九十两]+)\s*集/);
  if (match?.[1]) {
    const wanted = parseChineseNumber(match[1]);
    if (wanted !== null) {
      const byNumber = episodes.find(
        (episode) => episode.episodeNumber === wanted || episode.orderIndex + 1 === wanted,
      );
      if (byNumber) return byNumber;
    }
  }
  return episodes[0];
}

function extractEntityName(instruction: string, pattern: RegExp, fallback: string): string {
  const match = instruction.match(pattern);
  const raw = match?.[1]?.trim();
  if (!raw) return fallback;
  return raw.replace(/^[「“"'【\s]+|[」”"'】\s]+$/g, '').slice(0, 30) || fallback;
}

function lockPhraseForAsset(asset: Pick<Asset, 'name' | 'appearancePrompt' | 'summary'>): string {
  const appearance = asset.appearancePrompt.trim();
  if (appearance) {
    const firstSentence = appearance.split(/[。；;\n]/)[0]?.trim() ?? '';
    return (firstSentence || appearance).slice(0, 120);
  }
  const summary = asset.summary.trim();
  if (summary) return summary.slice(0, 120);
  return `${asset.name} 固定发型、服装与配饰，跨镜保持一致`;
}

const ROLE_ORDER: AgentRoleKey[] = [
  'script_writer',
  'art_director',
  'storyboard_director',
  'quality_reviewer',
];

interface LocalDraft {
  scriptOps: AgentCrewOperation[];
  artOps: AgentCrewOperation[];
  storyboardOps: AgentCrewOperation[];
  scriptSummary: string;
  artSummary: string;
  storyboardSummary: string;
}

interface LocalPlanContext {
  bundle: ProjectBundle;
  instruction: string;
  episode: Episode | undefined;
  episodeScenes: ScriptScene[];
  episodeShots: Shot[];
}

/* -------------------------------------------------------------------------- */
/* Deterministic offline planner                                               */
/* -------------------------------------------------------------------------- */

function buildLocalDraft(ctx: LocalPlanContext): LocalDraft {
  const { bundle, instruction, episode, episodeScenes, episodeShots } = ctx;
  const scriptOps: AgentCrewOperation[] = [];
  const artOps: AgentCrewOperation[] = [];
  const storyboardOps: AgentCrewOperation[] = [];
  const createShotOps: AgentCrewOperation[] = [];

  const paceIntent = /节奏|加快|快节奏|紧凑|压镜|压缩|缩短|剪短|镜长|时长|拖沓|太慢|提速/.test(
    instruction,
  );
  const hookIntent = /钩子|反转|前\s*3\s*秒|开场|黄金|悬念|抓人|吸引/.test(instruction);
  const lockIntent = /连戏锁|锁定词|连戏|一致性|形象锁|lock/i.test(instruction);
  const motionIntent = /动态提示词|动态|运镜提示|motion|视频提示/i.test(instruction);
  const groupIntent = /编组|分组|连贯场次|group/i.test(instruction);
  const outlineIntent = /大纲|分集梗概|故事结构|整体结构|故事梗概|季纲/.test(instruction);

  const addShotMatch = instruction.match(
    /(?:加|增加|新增|补充|补)\s*([0-9一二两三四五六七八九十]+)?\s*个?\s*(?:新)?镜头/,
  );
  const addShotIntent = Boolean(addShotMatch);
  const addShotCount = addShotMatch?.[1] ? clamp(parseChineseNumber(addShotMatch[1]) ?? 1, 1, 12) : 1;

  const createSceneMatch =
    /(?:新建|创建|添加|新增|增加)\s*(?:一个|个)?\s*(?:新)?(?:场次|场景)\s*[「“"'【]?([^「」“”"'【】\s，,。；;、]+)?/.exec(
      instruction,
    );
  const createSceneIntent = Boolean(createSceneMatch);
  const createSceneName = extractEntityName(
    instruction,
    /(?:新建|创建|添加|新增|增加)\s*(?:一个|个)?\s*(?:新)?(?:场次|场景)\s*[「“"'【]?([^「」“”"'【】\s，,。；;、]+)?/,
    '新增场次',
  );

  const createCharPattern =
    /(?:新建|创建|添加|新增|增加|建)\s*(?:一个|一位|个)?\s*(?:新)?\s*(?:角色|人物)\s*[「“"'【]?([^「」“”"'【】\s，,。；;、]+)?/;
  const createCharIntent = createCharPattern.test(instruction);
  const createCharName = extractEntityName(instruction, createCharPattern, '新角色');

  /* ------------------------------ Script writer ---------------------------- */
  if (hookIntent) {
    const firstScene = episodeScenes[0];
    if (firstScene) {
      const existingHook = (firstScene.hookTag ?? '').trim();
      const hookTag = existingHook
        ? /反转/.test(existingHook)
          ? existingHook
          : `${existingHook}｜前3秒强反转钩子`
        : '前3秒强反转钩子';
      const noteTag = '【AI剧组·开场钩子】前3秒直切冲突与反转，强化悬念抓力';
      const notes = firstScene.notes.includes(noteTag)
        ? firstScene.notes
        : `${firstScene.notes ? `${firstScene.notes}\n` : ''}${noteTag}`;
      scriptOps.push(
        makeOperation('update_scene', firstScene.id, `强化首场「${firstScene.heading}」前3秒反转钩子`, {
          hookTag,
          notes,
        }),
      );
    } else if (episode) {
      scriptOps.push(
        makeOperation('create_scene', undefined, '新建第1集开场钩子场次', {
          heading: `第${episode.episodeNumber}集 开场钩子`,
          location: '主场景',
          timeOfDay: '夜',
          action: '开场3秒内直接抛出冲突与反转钩子，制造强悬念。',
          dialogueLines: [],
          hookTag: '前3秒强反转钩子',
          notes: '【AI剧组】自动补齐开场钩子场次',
        }),
      );
    }
  }

  if (createSceneIntent) {
    const nextOrder = episodeScenes.reduce((max, scene) => Math.max(max, scene.orderIndex + 1), 0);
    const heading = createSceneName.includes('场') ? createSceneName : `${createSceneName} 场`;
    scriptOps.push(
      makeOperation('create_scene', undefined, `新建场次「${heading}」`, {
        orderIndex: nextOrder,
        heading,
        location: createSceneName,
        timeOfDay: '夜',
        action: `围绕「${createSceneName}」展开关键剧情冲突，推进主线并服务用户指令：${instruction.slice(0, 80)}`,
        dialogueLines: [],
        hookTag: hookIntent ? '前3秒强反转钩子' : null,
        notes: '【AI剧组】按制片指令新建场次',
      }),
    );
  }

  if (outlineIntent) {
    const existing = bundle.project.outline;
    const outline: ProjectOutline = {
      sourceSummary: existing?.sourceSummary ?? bundle.project.logline,
      adaptationNotes: `${existing?.adaptationNotes ? `${existing.adaptationNotes}\n` : ''}【AI剧组】${instruction.slice(0, 200)}`,
      coreConflict: existing?.coreConflict ?? bundle.project.logline,
      targetEpisodeCount: existing?.targetEpisodeCount ?? Math.max(1, bundle.episodes.length),
      characters: existing?.characters ?? [],
      hookTable: existing?.hookTable ?? [],
      episodes:
        existing?.episodes ??
        [...bundle.episodes]
          .sort((a, b) => a.orderIndex - b.orderIndex)
          .map((ep) => ({
            episodeNumber: ep.episodeNumber,
            title: ep.title,
            summary: ep.synopsis,
            cliffhanger: '',
            keyLocations: [],
            keyCharacters: [],
          })),
      assetHints: existing?.assetHints ?? [],
      updatedAt: nowIso(),
    };
    scriptOps.push(
      makeOperation('update_outline', undefined, '按制片指令更新项目大纲与分集梗概', {
        outline,
      }),
    );
  }

  /* ------------------------------ Art director ----------------------------- */
  if (createCharIntent) {
    const appearancePrompt = `${createCharName}，具有鲜明辨识度的短剧角色造型，固定发型、服装与配饰，跨镜保持一致。`;
    const summary = `由 AI 剧组按指令创建的角色「${createCharName}」，用于补全人物关系与戏剧冲突。`;
    artOps.push(
      makeOperation('create_asset', undefined, `新建角色资产「${createCharName}」`, {
        type: 'character',
        name: createCharName,
        summary,
        appearancePrompt,
        consistencySeed: '',
        voiceProfile: '自然清晰的普通话青年音色',
        referenceImageUrl: '',
        wardrobes: [],
        tags: ['AI剧组新增', '角色'],
        ...(lockIntent
          ? { lockPhrase: lockPhraseForAsset({ name: createCharName, appearancePrompt, summary }) }
          : {}),
      }),
    );
  }

  if (lockIntent) {
    const characters = bundle.assets.filter((asset) => asset.type === 'character');
    const targets = characters.length > 0 ? characters : bundle.assets;
    for (const asset of targets) {
      if ((asset.lockPhrase ?? '').trim().length > 0) continue;
      artOps.push(
        makeOperation('update_asset', asset.id, `补齐「${asset.name}」连戏锁`, {
          lockPhrase: lockPhraseForAsset(asset),
        }),
      );
    }
  }

  /* --------------------------- Storyboard director ------------------------- */
  if (addShotIntent && episode) {
    const lastScene = episodeScenes[episodeScenes.length - 1];
    const orderedScenes = [...episodeScenes].sort((a, b) => a.orderIndex - b.orderIndex);
    const lastSceneIndex = lastScene ? orderedScenes.findIndex((scene) => scene.id === lastScene.id) : -1;
    const newShotGroupId = groupIntent
      ? lastScene && lastSceneIndex >= 0
        ? `GROUP-EP${episode.episodeNumber}-S${String(lastSceneIndex + 1).padStart(2, '0')}`
        : `GROUP-EP${episode.episodeNumber}-S00`
      : null;
    const sceneId = lastScene?.id ?? null;
    let nextOrder = episodeShots.reduce((max, shot) => Math.max(max, shot.orderIndex + 1), 0);
    const shotSizes: ShotSize[] = ['WS', 'MS', 'CU', 'ECU', 'OTS'];
    for (let i = 0; i < addShotCount; i += 1) {
      const size = shotSizes[i % shotSizes.length] ?? 'MS';
      const title = `补拍镜头 ${i + 1}：${lastScene?.heading ?? episode.title}`;
      const visualPrompt = `${lastScene?.heading ?? episode.title}，${size} 景别，突出人物情绪与关键动作，服务「${instruction.slice(0, 50)}」。`;
      const payload = {
        sceneId,
        title,
        shotSize: size,
        cameraMove: i % 2 === 0 ? 'push_in' : 'static',
        durationSec: 3,
        transition: 'cut',
        visualPrompt,
        negativePrompt: '',
        dialogue: '',
        speakerAssetId: null,
        emotion: '紧张',
        boundAssetIds: [],
        wardrobeId: null,
        orderIndex: nextOrder,
        status: 'draft',
        motionPrompt: `镜头${i % 2 === 0 ? '缓推' : '固定'}：${visualPrompt} 人物细微表情与衣料自然摆动，画面稳定无闪烁。`.slice(
          0,
          240,
        ),
        groupId: newShotGroupId,
      } satisfies Record<string, unknown>;
      nextOrder += 1;
      createShotOps.push(
        makeOperation('create_shot', undefined, `新增镜头「${title}」`, payload),
      );
    }
  }

  if (paceIntent) {
    for (const shot of episodeShots) {
      const nextDuration = round1(
        clamp(Math.max(1.5, shot.durationSec * 0.72), 1.5, 8),
      );
      if (nextDuration >= shot.durationSec - 0.05) continue;
      storyboardOps.push(
        makeOperation('update_shot', shot.id, `压缩镜头「${shot.title}」镜长至 ${nextDuration}s`, {
          durationSec: nextDuration,
        }),
      );
    }
  }

  if (motionIntent) {
    for (const shot of episodeShots) {
      if ((shot.motionPrompt ?? '').trim().length > 0) continue;
      storyboardOps.push(
        makeOperation('update_shot', shot.id, `补齐镜头「${shot.title}」视频动态提示词`, {
          motionPrompt: buildDefaultMotionPrompt(shot),
        }),
      );
    }
  }

  if (groupIntent && episode) {
    const orderedScenes = [...episodeScenes].sort((a, b) => a.orderIndex - b.orderIndex);
    const groupedShotIds: string[] = [];
    orderedScenes.forEach((scene, sceneIndex) => {
      const groupId = `GROUP-EP${episode.episodeNumber}-S${String(sceneIndex + 1).padStart(2, '0')}`;
      const sceneShots = episodeShots
        .filter((shot) => shot.sceneId === scene.id)
        .sort((a, b) => a.orderIndex - b.orderIndex);
      for (const shot of sceneShots) {
        groupedShotIds.push(shot.id);
        if (shot.groupId === groupId) continue;
        storyboardOps.push(
          makeOperation('update_shot', shot.id, `将镜头「${shot.title}」编入连贯场次分组 ${groupId}`, {
            groupId,
          }),
        );
      }
    });
    const orphanShots = episodeShots
      .filter((shot) => !shot.sceneId)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    for (const shot of orphanShots) {
      groupedShotIds.push(shot.id);
      if (shot.groupId === `GROUP-EP${episode.episodeNumber}-S00`) continue;
      storyboardOps.push(
        makeOperation('update_shot', shot.id, `将未归属场次镜头「${shot.title}」编入组 GROUP-EP${episode.episodeNumber}-S00`, {
          groupId: `GROUP-EP${episode.episodeNumber}-S00`,
        }),
      );
    }
    if (groupedShotIds.length > 0) {
      storyboardOps.push(
        makeOperation('reorder_shots', undefined, '按连贯场次与镜头顺序重排分镜', {
          episodeId: episode.id,
          ids: groupedShotIds,
        }),
      );
    }
  }

  storyboardOps.push(...createShotOps);

  /* ------------------------------- Summaries ------------------------------- */
  const scriptSummary =
    scriptOps.length > 0
      ? `完成剧本侧调整：${scriptOps.map((op) => op.summary).join('；')}。`
      : '剧本结构保持稳定，本次无需改动场次。';
  const artSummary =
    artOps.length > 0
      ? `完成美术资产调整：${artOps.map((op) => op.summary).join('；')}。`
      : '角色与资产连戏锁定已完整，无需额外调整。';
  const storyboardSummary =
    storyboardOps.length > 0
      ? `完成分镜调整：${storyboardOps.map((op) => op.summary).slice(0, 3).join('；')}${storyboardOps.length > 3 ? ` 等 ${storyboardOps.length} 项` : ''}。`
      : '分镜节奏与动态提示词已满足要求，无需额外调整。';

  return {
    scriptOps,
    artOps,
    storyboardOps,
    scriptSummary,
    artSummary,
    storyboardSummary,
  };
}

function buildQualityStep(bundle: ProjectBundle, episode: Episode | undefined, plannedOperationCount: number): AgentCrewStep {
  const label = agentLabel('quality_reviewer');
  if (!episode) {
    return {
      agent: 'quality_reviewer',
      label,
      status: 'completed',
      summary: `质量审查完成：本次计划包含 ${plannedOperationCount} 个原子操作，建议创建剧集后再执行完整质检。`,
      changesPreview: [],
    };
  }
  const scenes = bundle.scenes.filter((scene) => scene.episodeId === episode.id);
  const shots = bundle.shots.filter((shot) => shot.episodeId === episode.id);
  const report = runEpisodeQualityCheck(
    { project: bundle.project, episode, scenes, shots, assets: bundle.assets },
    episode.id,
  );
  return {
    agent: 'quality_reviewer',
    label,
    status: 'completed',
    summary: `质量审查完成：当前版本 ${report.errorCount} 个错误 / ${report.warningCount} 个警告 / ${report.infoCount} 个提示；本次计划通过 ${plannedOperationCount} 个操作优化节奏、钩子与资产一致性。`,
    changesPreview: report.issues.slice(0, 4).map((issue) => `${issue.entityTitle ?? issue.entityType ?? ''}：${issue.message}`),
  };
}

function buildLocalPlan(
  bundle: ProjectBundle,
  input: AgentCrewRunInput,
  episode: Episode | undefined,
  fallbackNote?: string,
): AgentCrewPlan {
  const episodeScenes = episode
    ? bundle.scenes
        .filter((scene) => scene.episodeId === episode.id)
        .sort((a, b) => a.orderIndex - b.orderIndex)
    : [];
  const episodeShots = episode
    ? bundle.shots
        .filter((shot) => shot.episodeId === episode.id)
        .sort((a, b) => a.orderIndex - b.orderIndex)
    : [];

  const draft = buildLocalDraft({
    bundle,
    instruction: input.instruction,
    episode,
    episodeScenes,
    episodeShots,
  });
  const operations = [...draft.scriptOps, ...draft.artOps, ...draft.storyboardOps];
  const qualityStep = buildQualityStep(bundle, episode, operations.length);

  const steps: AgentCrewStep[] = [
    {
      agent: 'script_writer',
      label: agentLabel('script_writer'),
      status: 'completed',
      summary: draft.scriptSummary,
      changesPreview: draft.scriptOps.map((op) => op.summary),
    },
    {
      agent: 'art_director',
      label: agentLabel('art_director'),
      status: 'completed',
      summary: draft.artSummary,
      changesPreview: draft.artOps.map((op) => op.summary),
    },
    {
      agent: 'storyboard_director',
      label: agentLabel('storyboard_director'),
      status: 'completed',
      summary: draft.storyboardSummary,
      changesPreview: draft.storyboardOps.map((op) => op.summary),
    },
    qualityStep,
  ];

  const summaryBase =
    operations.length > 0
      ? `已完成 4 位 Agent 协作规划，共生成 ${operations.length} 个可执行原子操作。`
      : '已完成 4 位 Agent 协作评估：当前项目已满足该指令，无需生成变更操作。';

  return {
    runId: newId('crew'),
    instruction: input.instruction,
    ...(episode ? { episodeId: episode.id } : {}),
    engine: 'local_studio',
    summary: fallbackNote ? `${fallbackNote}：${summaryBase}` : summaryBase,
    steps,
    operations,
    createdAt: nowIso(),
  };
}

/* -------------------------------------------------------------------------- */
/* Hybrid LLM planner                                                          */
/* -------------------------------------------------------------------------- */

const OPERATION_GUIDE = `可用原子操作（op）：
- create_scene: payload 需符合 CreateSceneInput（heading 必填，location/timeOfDay/action/dialogueLines/hookTag/notes 等）
- update_scene: targetId 为场次 id，payload 为 UpdateSceneInput（可含 heading/hookTag/action/notes/staging 等）
- create_asset: payload 需符合 CreateAssetInput（type 为 character|scene|prop，name 必填，summary/appearancePrompt/voiceProfile/lockPhrase/referenceViews 等）
- update_asset: targetId 为资产 id，payload 为 UpdateAssetInput（可含 lockPhrase/appearancePrompt/summary/referenceViews 等）
- create_shot: payload 需符合 CreateShotInput（title 必填，sceneId/durationSec/shotSize/cameraMove/visualPrompt/motionPrompt/groupId 等）
- update_shot: targetId 为镜头 id，payload 为 UpdateShotInput（可含 durationSec/motionPrompt/groupId/visualPrompt 等）
- reorder_shots: payload { episodeId, ids: string[] }
- update_outline: payload { outline: ProjectOutline }`;

function buildLlmContext(bundle: ProjectBundle, episode: Episode | undefined): string {
  const payload = {
    project: {
      title: bundle.project.title,
      logline: bundle.project.logline,
      genre: bundle.project.genre,
      visualStyle: bundle.project.visualStyle,
    },
    episodes: bundle.episodes.map((ep) => ({
      id: ep.id,
      episodeNumber: ep.episodeNumber,
      title: ep.title,
      synopsis: ep.synopsis.slice(0, 160),
    })),
    targetEpisodeId: episode?.id,
    scenes: bundle.scenes
      .filter((scene) => !episode || scene.episodeId === episode.id)
      .map((scene) => ({
        id: scene.id,
        episodeId: scene.episodeId,
        orderIndex: scene.orderIndex,
        heading: scene.heading,
        hookTag: scene.hookTag ?? '',
        action: scene.action.slice(0, 160),
      })),
    assets: bundle.assets.map((asset) => ({
      id: asset.id,
      type: asset.type,
      name: asset.name,
      summary: asset.summary.slice(0, 120),
      lockPhrase: asset.lockPhrase ?? '',
      appearancePrompt: asset.appearancePrompt.slice(0, 120),
    })),
    shots: bundle.shots
      .filter((shot) => !episode || shot.episodeId === episode.id)
      .map((shot) => ({
        id: shot.id,
        episodeId: shot.episodeId,
        sceneId: shot.sceneId,
        orderIndex: shot.orderIndex,
        title: shot.title,
        durationSec: shot.durationSec,
        motionPrompt: (shot.motionPrompt ?? '').slice(0, 120),
        groupId: shot.groupId ?? '',
        visualPrompt: shot.visualPrompt.slice(0, 120),
      })),
  };
  return JSON.stringify(payload);
}

function extractLlmOperations(rawText: string): { summary: string; operations: AgentCrewOperation[] } {
  const parsed = extractJsonFromText(rawText);
  if (!isRecord(parsed)) throw new Error('LLM 返回内容不是 JSON 对象');
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const rawOps = Array.isArray(parsed.operations) ? parsed.operations : [];
  const operations: AgentCrewOperation[] = [];
  for (const item of rawOps) {
    if (!isRecord(item)) continue;
    const op = item.op;
    if (typeof op !== 'string') continue;
    if (!(AGENT_CREW_OPERATION_VALUES as readonly string[]).includes(op)) continue;
    const payload = isRecord(item.payload) ? item.payload : {};
    const targetId = typeof item.targetId === 'string' && item.targetId.trim() ? item.targetId.trim() : undefined;
    const opSummary = typeof item.summary === 'string' && item.summary.trim() ? item.summary.trim() : op;
    operations.push(makeOperation(op as AgentCrewOperationKind, targetId, opSummary, payload));
  }
  return { summary, operations };
}

async function buildLlmPlan(
  bundle: ProjectBundle,
  input: AgentCrewRunInput,
  settings: ProviderSettings,
  episode: Episode | undefined,
): Promise<AgentCrewPlan> {
  const contextJson = buildLlmContext(bundle, episode);
  const steps: AgentCrewStep[] = [];
  const allOperations: AgentCrewOperation[] = [];
  const previousSummaries: string[] = [];

  for (const role of ROLE_ORDER) {
    const label = agentLabel(role);
    const systemPrompt = resolveAgentPrompt(role, settings);
    const userPrompt = [
      `你是短剧 AI 剧组中的${label}（${role}）。`,
      `用户制片指令：${input.instruction}`,
      `当前项目数据：${contextJson}`,
      previousSummaries.length > 0
        ? `前序 Agent 协作摘要：\n${previousSummaries.map((line) => `- ${line}`).join('\n')}`
        : '',
      OPERATION_GUIDE,
      role === 'quality_reviewer'
        ? '请审查前序 Agent 计划的合理性，返回 summary 与可选的补充修复 operations（无则空数组）。'
        : '请只输出与你职责相关的、可立即执行的原子操作，避免重复和无效操作。',
      '严格只返回 JSON：{"summary":"本环节摘要","operations":[{"op":"...","targetId":"可选 id","summary":"操作说明","payload":{}}]}',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await tryLlmChat(settings, {
      system: systemPrompt,
      user: userPrompt,
      temperature: 0.35,
      maxTokens: 1800,
      timeoutMs: 45_000,
    });
    if (!response || !response.trim()) throw new Error(`${label} 未返回内容`);
    const parsed = extractLlmOperations(response);
    const stepSummary =
      parsed.summary ||
      (parsed.operations.length > 0
        ? `${label} 生成 ${parsed.operations.length} 个操作。`
        : `${label} 评估无需改动。`);
    steps.push({
      agent: role,
      label,
      status: 'completed',
      summary: stepSummary,
      changesPreview: parsed.operations.slice(0, 5).map((op) => op.summary),
    });
    previousSummaries.push(`${label}：${stepSummary}`);
    allOperations.push(...parsed.operations);
  }

  return {
    runId: newId('crew'),
    instruction: input.instruction,
    ...(episode ? { episodeId: episode.id } : {}),
    engine: 'llm',
    summary: `LLM 协同规划完成，4 位 Agent 共生成 ${allOperations.length} 个原子操作。`,
    steps,
    operations: allOperations.slice(0, 100),
    createdAt: nowIso(),
  };
}

/* -------------------------------------------------------------------------- */
/* Public planner entry                                                        */
/* -------------------------------------------------------------------------- */

export async function planAgentCrewRun(
  bundle: ProjectBundle,
  input: Omit<AgentCrewRunInput, 'applyImmediately'> & { applyImmediately?: boolean },
  settings: ProviderSettings,
): Promise<AgentCrewPlan> {
  const normalizedInput: AgentCrewRunInput = {
    ...input,
    applyImmediately: input.applyImmediately ?? false,
  };
  const episode = resolveTargetEpisode(bundle, normalizedInput.episodeId, normalizedInput.instruction);
  if (settings.mode === 'hybrid' && llmReady(settings)) {
    try {
      const plan = await buildLlmPlan(bundle, normalizedInput, settings, episode);
      return plan;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'LLM 规划失败';
      return buildLocalPlan(
        bundle,
        normalizedInput,
        episode,
        `LLM 规划不可用（${reason.slice(0, 80)}），已回退本地离线智能规划`,
      );
    }
  }
  return buildLocalPlan(bundle, normalizedInput, episode);
}

/* -------------------------------------------------------------------------- */
/* Transactional operation applier                                             */
/* -------------------------------------------------------------------------- */

interface PendingEvent {
  eventType: 'project:updated' | 'scene:created' | 'scene:updated' | 'asset:created' | 'asset:updated' | 'shot:created' | 'shot:updated' | 'shot:reordered';
  payload: Record<string, unknown>;
}

export interface ApplyAgentCrewResult {
  appliedCount: number;
  revision: number;
  notes: string[];
}

export function applyAgentCrewOperations(
  ctx: RouteContext,
  projectId: string,
  episodeId: string | null | undefined,
  operations: unknown,
  actor: Actor,
): ApplyAgentCrewResult {
  const parsed = parseWith(
    agentCrewApplySchema,
    { operations, ...(episodeId ? { episodeId } : {}) },
    'VALIDATION_ERROR',
  );
  const project = ctx.store.getProject(projectId);
  if (!project) throw new StoreError('项目不存在', 'PROJECT_NOT_FOUND');

  const actorName = actor.name?.trim() || 'AI 剧组';
  const bundle = ctx.store.getBundle(projectId);
  if (!bundle) throw new StoreError('项目不存在', 'PROJECT_NOT_FOUND');
  const explicitEpisode = resolveTargetEpisode(bundle, parsed.episodeId ?? null, '');

  const notes: string[] = [];
  const pendingEvents: PendingEvent[] = [];
  let appliedCount = 0;

  const resolveEpisodeForOp = (requested: string | null | undefined): Episode => {
    let candidate: Episode | undefined;
    if (requested) {
      const context = ctx.store.getEpisodeContext(requested);
      if (!context || context.projectId !== projectId) {
        throw new StoreError('剧集不存在或不属于当前项目', 'EPISODE_NOT_FOUND');
      }
      candidate = context.episode;
    } else if (explicitEpisode) {
      candidate = explicitEpisode;
    }
    if (candidate) return candidate;
    const first = ctx.store
      .listEpisodes(projectId)
      .sort((a, b) => a.orderIndex - b.orderIndex)[0];
    if (!first) throw new StoreError('项目下没有可用剧集，请先创建剧集', 'EPISODE_NOT_FOUND');
    return first;
  };

  ctx.store.db.transaction(() => {
    for (const operation of parsed.operations) {
      const payload = operation.payload;
      const targetId = operation.targetId;
      switch (operation.op) {
        case 'create_scene': {
          const requestedEpisodeId =
            typeof payload.episodeId === 'string' && payload.episodeId ? payload.episodeId : null;
          const targetEpisode = resolveEpisodeForOp(requestedEpisodeId);
          const data = parseWith(createSceneSchema, payload, 'INVALID_OPERATION');
          const scene = ctx.store.createScene(targetEpisode.id, data, actorName);
          pendingEvents.push({ eventType: 'scene:created', payload: { scene, episodeId: targetEpisode.id } });
          notes.push(`新建场次「${scene.heading}」`);
          break;
        }
        case 'update_scene': {
          if (!targetId) throw new StoreError('update_scene 缺少 targetId', 'INVALID_OPERATION');
          const sceneContext = ctx.store.getSceneContext(targetId);
          if (!sceneContext || sceneContext.projectId !== projectId) {
            throw new StoreError('场次不存在或不属于当前项目', 'SCENE_NOT_FOUND');
          }
          const data = parseWith(updateSceneSchema, payload, 'INVALID_OPERATION');
          const scene = ctx.store.updateScene(targetId, data, actorName);
          if (!scene) throw new StoreError('场次更新失败', 'SCENE_UPDATE_FAILED');
          pendingEvents.push({
            eventType: 'scene:updated',
            payload: { scene, episodeId: sceneContext.episode.id },
          });
          notes.push(`更新场次「${scene.heading}」`);
          break;
        }
        case 'create_asset': {
          const data = parseWith(createAssetSchema, payload, 'INVALID_OPERATION');
          const asset = ctx.store.createAsset(projectId, data, actorName);
          pendingEvents.push({ eventType: 'asset:created', payload: { asset } });
          notes.push(`新建资产「${asset.name}」`);
          break;
        }
        case 'update_asset': {
          if (!targetId) throw new StoreError('update_asset 缺少 targetId', 'INVALID_OPERATION');
          const existing = ctx.store.getAsset(targetId);
          if (!existing || existing.projectId !== projectId) {
            throw new StoreError('资产不存在或不属于当前项目', 'ASSET_NOT_FOUND');
          }
          const data = parseWith(updateAssetSchema, payload, 'INVALID_OPERATION');
          const asset = ctx.store.updateAsset(targetId, data, actorName);
          if (!asset) throw new StoreError('资产更新失败', 'ASSET_UPDATE_FAILED');
          pendingEvents.push({ eventType: 'asset:updated', payload: { asset } });
          notes.push(`更新资产「${asset.name}」`);
          break;
        }
        case 'create_shot': {
          const sceneId = typeof payload.sceneId === 'string' && payload.sceneId ? payload.sceneId : null;
          let targetEpisode: Episode;
          if (sceneId) {
            const sceneContext = ctx.store.getSceneContext(sceneId);
            if (!sceneContext || sceneContext.projectId !== projectId) {
              throw new StoreError('镜头关联场次不存在或不属于当前项目', 'SCENE_NOT_FOUND');
            }
            targetEpisode = sceneContext.episode;
          } else {
            const requestedEpisodeId =
              typeof payload.episodeId === 'string' && payload.episodeId ? payload.episodeId : null;
            targetEpisode = resolveEpisodeForOp(requestedEpisodeId);
          }
          const data = parseWith(createShotSchema, payload, 'INVALID_OPERATION');
          const shot = ctx.store.createShot(targetEpisode.id, data, actorName);
          pendingEvents.push({ eventType: 'shot:created', payload: { shot, episodeId: targetEpisode.id } });
          notes.push(`新建镜头「${shot.title}」`);
          break;
        }
        case 'update_shot': {
          if (!targetId) throw new StoreError('update_shot 缺少 targetId', 'INVALID_OPERATION');
          const shotContext = ctx.store.getShotContext(targetId);
          if (!shotContext || shotContext.projectId !== projectId) {
            throw new StoreError('镜头不存在或不属于当前项目', 'SHOT_NOT_FOUND');
          }
          const data = parseWith(updateShotSchema, payload, 'INVALID_OPERATION');
          const shot = ctx.store.updateShot(targetId, data, actorName);
          if (!shot) throw new StoreError('镜头更新失败', 'SHOT_UPDATE_FAILED');
          pendingEvents.push({
            eventType: 'shot:updated',
            payload: { shot, episodeId: shotContext.episode.id },
          });
          notes.push(`更新镜头「${shot.title}」`);
          break;
        }
        case 'reorder_shots': {
          const requestedEpisodeId =
            typeof payload.episodeId === 'string' && payload.episodeId ? payload.episodeId : null;
          const targetEpisode = resolveEpisodeForOp(requestedEpisodeId);
          const rawIds = payload.ids ?? payload.shotIds;
          if (!Array.isArray(rawIds) || rawIds.some((id) => typeof id !== 'string' || !id.trim())) {
            throw new StoreError('reorder_shots 需要字符串 ids 数组', 'INVALID_OPERATION');
          }
          const ids = rawIds.map((id) => String(id));
          const shots = ctx.store.reorderShots(targetEpisode.id, ids, actorName);
          pendingEvents.push({
            eventType: 'shot:reordered',
            payload: { episodeId: targetEpisode.id, shots, shotIds: ids },
          });
          notes.push(`重排 ${shots.length} 个镜头顺序`);
          break;
        }
        case 'update_outline': {
          const outlineInput = payload.outline ?? payload;
          const outline = parseWith(projectOutlineSchema, outlineInput, 'INVALID_OPERATION');
          const updated = ctx.store.updateProject(projectId, { outline });
          if (!updated) throw new StoreError('项目大纲更新失败', 'PROJECT_UPDATE_FAILED');
          pendingEvents.push({ eventType: 'project:updated', payload: { project: updated } });
          notes.push('更新项目大纲');
          break;
        }
        default:
          throw new StoreError(`不支持的操作类型：${String(operation.op)}`, 'INVALID_OPERATION');
      }
      appliedCount += 1;
    }
  });

  for (const event of pendingEvents) {
    if (event.eventType === 'project:updated') {
      const preBumped = ctx.store.bumpRevision(projectId) ?? 0;
      const fresh = ctx.store.getProject(projectId);
      publishProjectEvent(
        ctx,
        projectId,
        'project:updated',
        { project: fresh ?? event.payload.project },
        actor,
        preBumped,
      );
      continue;
    }
    publishProjectEvent(ctx, projectId, event.eventType, event.payload, actor);
  }
  const revision = ctx.store.getProject(projectId)?.revision ?? 0;
  return { appliedCount, revision, notes };
}
