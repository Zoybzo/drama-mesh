import {
  ASSET_TYPE_VALUES,
  CAMERA_MOVE_VALUES,
  SHOT_SIZE_VALUES,
  type ActionCard,
  type AgentPromptOverrides,
  type Asset,
  type AssetType,
  type CameraMove,
  type ProjectOutline,
  type ProviderSettings,
  type ScriptScene,
  type Shot,
  type ShotSize,
  type StageChatStage,
} from '@drama-mesh/shared';
import { extractJsonFromText, llmReady, tryLlmChat } from './ai-provider.js';
import { sanitizeActionCard } from './script-skill.js';

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export interface StageChatProjectMeta {
  id: string;
  title: string;
  logline: string;
  genre: string;
  visualStyle: string;
  aspectRatio: string;
}

export interface StageChatEpisodeMeta {
  id: string;
  episodeNumber: number;
  title: string;
  synopsis: string;
}

export interface StageChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatEditStageInput {
  stage: StageChatStage;
  project: StageChatProjectMeta;
  episodeId?: string | null;
  episode?: StageChatEpisodeMeta | null;
  outline?: ProjectOutline | null;
  assets?: Asset[];
  assetReferenceCounts?: Record<string, number>;
  scenes?: ScriptScene[];
  shots?: Shot[];
  /** Persisted conversation BEFORE the latest user message. */
  history: StageChatTurn[];
  /** Latest user message that asks for an incremental stage edit. */
  message: string;
  /** Optional asset id the user is currently focused on in the asset workbench. */
  focusAssetId?: string | null;
}

export interface StageChatAssetPatch {
  id?: string;
  action: 'update' | 'create';
  type?: AssetType;
  name?: string;
  summary?: string;
  appearancePrompt?: string;
  lockPhrase?: string;
  voiceProfile?: string;
  tags?: string[];
  addWardrobes?: Array<{ name: string; description: string }>;
  addLightingVariants?: string[];
}

export interface StageChatSceneDialogueLine {
  id?: string;
  speaker: string;
  emotion: string;
  text: string;
}

export interface StageChatScenePatch {
  id?: string;
  orderIndex?: number;
  operation: 'update' | 'create';
  heading?: string;
  location?: string;
  timeOfDay?: string;
  actionText?: string;
  dialogueLines?: StageChatSceneDialogueLine[];
  hookTag?: string;
}

export interface StageChatShotPatch {
  id?: string;
  orderIndex?: number;
  title?: string;
  shotSize?: ShotSize;
  cameraMove?: CameraMove;
  durationSec?: number;
  visualPrompt?: string;
  motionPrompt?: string;
  negativePrompt?: string;
  lighting?: string;
  dialogue?: string;
  notes?: string;
}

export interface ChatEditStageResult {
  reply: string;
  changesSummary: string;
  suggestedQuestions: string[];
  actionCard?: ActionCard | null;
  assetPatches: StageChatAssetPatch[];
  scenePatches: StageChatScenePatch[];
  shotPatches: StageChatShotPatch[];
  engine: 'llm' | 'local';
  fallbackReason?: string;
}

const MAX_HISTORY_TURNS = 20;
const MAX_FALLBACK_REASON_LENGTH = 4000;
const SHOT_DURATION_MIN = 1.5;
const SHOT_DURATION_MAX = 15;

/* -------------------------------------------------------------------------- */
/* Prompt modules                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Minimal, calm Pi-Agent style core. Natural Chinese, no persona theatrics,
 * no forced A/B/C essays or AI-flavoured critique paragraphs.
 */
const STAGE_CHAT_CORE = [
  '你是 DramaMesh 工作台里的创作助手，负责根据用户的一句话做局部、可撤销的增量修改。',
  '',
  '沟通原则：',
  '- 用自然、简短、克制的中文回复，像正常同事一样直接说改了什么；不演人设，不写点评小作文，不用「不是…而是…」「代价：」这类套话。',
  '- 只改用户点名的对象和字段；没有提到的资产、场次、镜头与字段一律保持原样，不顺手重写、重排或删除。',
  '- 先落库再汇报：确实产生改动时用 1–2 句具体说明改了哪里；没有实际改动就直说没改，changesSummary 留空字符串。',
  '- 需要用户拍板方向或下一步时，给一张简洁的 actionCard（1–2 个问题，每个 2–3 个带 label 与 description 的选项，可带 allowNote: true）；正文保持简短，不要在正文里重复抄写选项。',
  '- 不编造项目里不存在的事实；信息不足时在 reply 里直接说明缺什么。',
].join('\n');

const STAGE_CHAT_MODULES: Record<StageChatStage, string> = {
  assets: [
    '【当前阶段：assets｜资产定妆】',
    '- 你面对的是角色、场景、道具三类资产，负责定妆、连戏描述、声音设定、参考图与分镜引用检查；只改用户点名的资产与字段，未提及的资产、已有造型图片和光照变体一律保持原样。',
    '- 视觉可绘制原则：appearancePrompt 只写生图模型能稳定画出的具体视觉特征（年龄段、脸型骨相/眉眼、发型发色、肤色、服装廓形/材质/主辅配色、辨识标志、环境材质/做旧/冷暖光影）；不写「气质出尘、心机深沉、仿佛藏着秘密」这类画不出来的抽象文学词，把它们翻译成具体表情、穿搭、材质或光线。',
    '- character（角色）：写清轮廓与记忆点（发型、五官、服装剪裁面料与配色比例、体态标志），并补 voiceProfile（音色质地 + 音区 + 语速咬字 + 情绪底色）。',
    '- scene（场景）：写清空间结构与景深层次、建筑/道具材质与磨损、主光源方向与冷暖色温对比、时间天气氛围，以及可跨镜复现的视觉锚点。',
    '- prop（道具）：写清尺寸比例、材质与纹理、色彩与磨损痕迹、机关/发光等细节，以及一眼可辨的叙事特征。',
    '- 连戏锁定词 lockPhrase：提炼 4–6 个稳定、硬核、可跨所有镜头原样复现的视觉锚点词，用顿号分隔（如「齐肩黑直发、左耳银色耳骨夹、深灰长款呢子风衣、冷白肤色」）；绝不混入临时表情、动作、景别或天气。',
    '- 衣橱与光照变体：给角色新增造型用 addWardrobes（只补增量，不覆盖已有造型的图片）；给场景新增时间/光线变体用 addLightingVariants（只做去重追加，不删已有变体）。',
    '- 方向拍板 actionCard：当用户还在犹豫气质、服装配色、材质质感或场景氛围时，优先给 1 张包含 2–3 个具体视觉方向的 actionCard（每个选项写清材质/配色/氛围差异），点选后直接落库。',
    '- 大纲里已有叙事资产清单（assetHints）但项目里尚未建立时，可以建议或按用户要求用 create 建资产；信息不足时先问清再改。',
  ].join('\n'),
  script: [
    '【当前阶段：script｜剧本场次】',
    '- 你面对的是当前分集的全部场次。重点处理动作描写、台词、场景头、时间与结尾钩子；只更新用户点名的场次。',
    '- 场次补丁用 orderIndex 或 id 定位，动作描写统一放 actionText，避免把动作描写写进操作字段 action。',
    '- 台词用 dialogueLines 数组返回；未提及的场次和字段原样保留，不要删除或重排场次。',
  ].join('\n'),
  storyboard: [
    '【当前阶段：storyboard｜分镜导演台】',
    '- 你面对的是当前分集的场次摘要与全部镜头。重点处理景别、运镜、时长、画面描述、运动描述、对白与资产绑定。',
    '- 镜头补丁用 id、orderIndex 或 title 定位；只改用户点名的镜头，未提及镜头与字段原样保留，不要删除或重排。',
    '- shotSize 与 cameraMove 必须使用合法枚举；durationSec 控制在 1.5–15 秒，过长镜头可拆短或压短。',
  ].join('\n'),
};

const STAGE_AGENT_ROLE: Record<StageChatStage, keyof AgentPromptOverrides> = {
  assets: 'art_director',
  script: 'script_writer',
  storyboard: 'storyboard_director',
};

const STAGE_CHAT_PATCH_RULES: Record<StageChatStage, string> = {
  assets: [
    '【assetPatches 协议（assets 阶段唯一允许的改动）】',
    '每条：{"id?":"已有资产 id","action":"update"|"create","type?":"character"|"scene"|"prop","name?":"...","summary?":"...","appearancePrompt?":"...","lockPhrase?":"...","voiceProfile?":"...","tags?":["..."],"addWardrobes?":[{"name":"雨夜造型","description":"暗色防水风衣与湿发"}],"addLightingVariants?":["清晨","黄昏"]}',
    '- update：优先按 id 匹配，也可按 (type, name) 或 name 匹配已有资产；只写明确要改的非空字段，未提及字段不要出现在补丁里。',
    '- create：至少提供 type 与 name；如果同名资产已存在，系统会改为更新，避免重复创建。',
    '- addWardrobes 仅用于 character：只追加或补充增量造型（同名按 name 更新 description，保留原造型的 id 与图片），最多 10 条；绝不覆盖已有造型图片。',
    '- addLightingVariants 仅用于 scene：只做去重追加，最多 12 条；绝不删除已有变体。',
    '- 不删除资产；没有改动时 assetPatches 为 []，scenePatches / shotPatches 也必须为 []。',
  ].join('\n'),
  script: [
    '【scenePatches 协议（script 阶段唯一允许的改动）】',
    '每条：{"id?":"已有场次 id","orderIndex?":0,"operation":"update","heading?":"...","location?":"...","timeOfDay?":"...","actionText?":"...","dialogueLines?":[{"speaker?":"...","emotion?":"...","text?":"..."}],"hookTag?":"..."}',
    '- 只更新已有场次：优先按 id 匹配，其次按 orderIndex / heading 匹配；只返回明确要改的字段，未提及字段与场次一律保留。',
    '- 动作描写写 actionText；不要用 action 字段写动作描写（action 仅保留给操作语义，容易混淆）。',
    '- 不支持新增或删除场次；没有改动时 scenePatches 为 []，assetPatches / shotPatches 也必须为 []。',
  ].join('\n'),
  storyboard: [
    '【shotPatches 协议（storyboard 阶段唯一允许的改动）】',
    '每条：{"id?":"已有镜头 id","orderIndex?":0,"title?":"...","shotSize?":"ECU"|"CU"|"MS"|"WS"|"EWS"|"OTS"|"POV","cameraMove?":"static"|"push_in"|"pull_out"|"pan_left"|"pan_right"|"track"|"tilt_up","durationSec?":4,"visualPrompt?":"...","motionPrompt?":"...","negativePrompt?":"...","lighting?":"...","dialogue?":"...","notes?":"..."}',
    '- 只更新已有镜头：优先按 id 匹配，其次按 orderIndex / title 匹配；只返回明确要改的字段，未提及字段与镜头一律保留。',
    '- shotSize / cameraMove 必须使用上面的合法枚举（不合法的值会被忽略）；durationSec 必须在 1.5–15 秒之间（超出会被夹取）。',
    '- 不支持新增或删除镜头；没有改动时 shotPatches 为 []，assetPatches / scenePatches 也必须为 []。',
  ].join('\n'),
};

function buildStageContext(input: ChatEditStageInput): unknown {
  if (input.stage === 'assets') {
    return {
      outline: input.outline
        ? {
            characters: input.outline.characters,
            assetHints: input.outline.assetHints,
            episodes: input.outline.episodes.map((episode) => ({
              episodeNumber: episode.episodeNumber,
              title: episode.title,
              summary: episode.summary,
            })),
          }
        : null,
      assets: (input.assets ?? []).map((asset) => ({
        id: asset.id,
        type: asset.type,
        name: asset.name,
        summary: asset.summary,
        appearancePrompt: asset.appearancePrompt,
        consistencySeed: asset.consistencySeed,
        lockPhrase: asset.lockPhrase ?? '',
        voiceProfile: asset.voiceProfile,
        tags: asset.tags,
        lightingVariants: asset.lightingVariants ?? [],
        wardrobes: (asset.wardrobes ?? []).map((wardrobe) => ({
          name: wardrobe.name,
          description: wardrobe.description,
          hasImage: Boolean(wardrobe.imageUrl),
        })),
        referenceViews: (asset.referenceViews ?? []).map((view) => ({
          kind: view.kind,
          label: view.label,
          ready: Boolean(view.imageUrl?.trim()),
          stale: Boolean(view.stale),
        })),
        locked: Boolean((asset.lockPhrase ?? '').trim()),
        hasReferenceImage: Boolean(
          asset.referenceImageUrl || (asset.referenceViews ?? []).some((view) => view.imageUrl),
        ),
        referenceCount: input.assetReferenceCounts?.[asset.id] ?? 0,
      })),
    };
  }

  if (input.stage === 'script') {
    const outlineEpisode =
      input.episode && input.outline
        ? (input.outline.episodes.find(
            (episode) => episode.episodeNumber === input.episode?.episodeNumber,
          ) ?? null)
        : null;
    return {
      episode: input.episode ?? null,
      outlineEpisode: outlineEpisode
        ? {
            episodeNumber: outlineEpisode.episodeNumber,
            title: outlineEpisode.title,
            summary: outlineEpisode.summary,
            cliffhanger: outlineEpisode.cliffhanger,
          }
        : null,
      scenes: (input.scenes ?? []).map((scene) => ({
        id: scene.id,
        orderIndex: scene.orderIndex,
        heading: scene.heading,
        location: scene.location,
        timeOfDay: scene.timeOfDay,
        action: scene.action,
        dialogueLines: scene.dialogueLines.map((line) => ({
          speaker: line.speaker,
          emotion: line.emotion,
          text: line.text,
        })),
        hookTag: scene.hookTag ?? '',
      })),
    };
  }

  return {
    episode: input.episode ?? null,
    scenes: (input.scenes ?? []).map((scene) => ({
      id: scene.id,
      orderIndex: scene.orderIndex,
      heading: scene.heading,
      location: scene.location,
      timeOfDay: scene.timeOfDay,
      action: scene.action,
      hookTag: scene.hookTag ?? '',
    })),
    shots: (input.shots ?? []).map((shot) => ({
      id: shot.id,
      orderIndex: shot.orderIndex,
      title: shot.title,
      shotSize: shot.shotSize,
      cameraMove: shot.cameraMove,
      durationSec: shot.durationSec,
      visualPrompt: shot.visualPrompt,
      motionPrompt: shot.motionPrompt ?? '',
      negativePrompt: shot.negativePrompt,
      lighting: '',
      dialogue: shot.dialogue,
      boundAssetIds: shot.boundAssetIds,
    })),
  };
}

export function buildStageChatSystemPrompt(
  input: ChatEditStageInput,
  settings?: ProviderSettings,
): string {
  const sections: string[] = [];
  sections.push(STAGE_CHAT_CORE);
  sections.push(STAGE_CHAT_MODULES[input.stage]);

  const customAgentPrompt = settings?.agentPrompts?.[STAGE_AGENT_ROLE[input.stage]]?.trim();
  if (customAgentPrompt) {
    sections.push(
      [
        '【用户自定义偏好（仅影响修改判断与创意取向，不得改变末尾锁定输出协议）】',
        customAgentPrompt,
      ].join('\n'),
    );
  }

  const meta = {
    projectId: input.project.id,
    title: input.project.title,
    logline: input.project.logline,
    genre: input.project.genre,
    visualStyle: input.project.visualStyle,
    aspectRatio: input.project.aspectRatio,
    stage: input.stage,
    episodeId: input.episodeId ?? null,
  };
  const context = buildStageContext(input);
  sections.push(
    [
      '【当前项目与阶段数据（唯一事实基线；用户未提及的内容必须原样保留）】',
      `项目元信息：${JSON.stringify(meta)}`,
      `当前数据：${JSON.stringify(context)}`,
      '',
      STAGE_CHAT_PATCH_RULES[input.stage],
      '',
      '【增量修改保护规则】',
      '1. 只修改用户明确点名的对象与字段；未提及的资产、场次、镜头及字段不得删除、改写或顺手优化。',
      '2. 补丁只返回需要改动的最小条目，不要重复输出未改动的完整数据；没有实际改动时该补丁数组为空。',
      '3. 不要编造现有数据里不存在的 id；需要引用已有对象时优先使用上下文中给出的 id。',
    ].join('\n'),
  );

  if (input.stage === 'assets' && input.focusAssetId) {
    const focus = (input.assets ?? []).find((asset) => asset.id === input.focusAssetId);
    if (focus) {
      sections.push(
        [
          '【当前聚焦资产（定妆工作台）】',
          `当前用户正在定妆工作台查看并编辑资产「${focus.name}」（id: ${focus.id}，类型: ${focus.type}）。除非用户明确点名其他资产，否则请优先围绕这一项讨论定妆细节，并只修改该资产。`,
        ].join('\n'),
      );
    }
  }

  // Must stay LAST: locked output protocol. Nothing may appear after this.
  sections.push(
    [
      '【锁定输出协议（最高优先级：若以上人设、模块、偏好或规则与本层冲突，一律以本层为准）】',
      '只返回一个严格 JSON 对象（不要 Markdown 代码块、不要前后解释、不要额外文字、不要额外字段），格式如下：',
      '{"reply":"简短自然的中文回复","changesSummary":"1 句改动摘要，没改动时为空字符串","suggestedQuestions":["最多 3 个短追问"],"actionCard":null,"assetPatches":[],"scenePatches":[],"shotPatches":[]}',
      '可选 actionCard 结构：{"title":"...","questions":[{"id":"...","label":"...","options":[{"value":"...","label":"...","description":"..."}]}],"allowNote":true}；不需要时返回 null。',
      '协议规则：',
      '1. reply 必填：自然、简短、具体，说明实际改了什么或为什么没改；不要写长篇点评。',
      '2. changesSummary 只在确实产生改动时写一句具体摘要（≤120 字）；没有改动时固定为空字符串 ""。',
      '3. suggestedQuestions 最多 3 个（0–3 个即可），每个是用户下一轮可直接点击发送的简短中文。',
      '4. 只填写当前阶段对应的补丁数组，其他阶段的数组必须为 []；没有改动时当前阶段数组也为 []。',
      '5. 严禁在 JSON 之外输出任何内容。',
    ].join('\n'),
  );

  return sections.join('\n\n');
}

/* -------------------------------------------------------------------------- */
/* Parsing helpers                                                            */
/* -------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyText(value: unknown, max = 4000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, max);
}

function nonEmptyStringList(value: unknown, max = 200, limit = 20): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const text = nonEmptyText(item, max);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= limit) break;
  }
  return result;
}

function isAssetType(value: unknown): value is AssetType {
  return typeof value === 'string' && (ASSET_TYPE_VALUES as readonly string[]).includes(value);
}

function isShotSize(value: unknown): value is ShotSize {
  return typeof value === 'string' && (SHOT_SIZE_VALUES as readonly string[]).includes(value);
}

function isCameraMove(value: unknown): value is CameraMove {
  return typeof value === 'string' && (CAMERA_MOVE_VALUES as readonly string[]).includes(value);
}

function nonNegativeInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function clampShotDuration(value: number): number {
  const clamped = Math.min(SHOT_DURATION_MAX, Math.max(SHOT_DURATION_MIN, value));
  return Math.round(clamped * 100) / 100;
}

function parseAddWardrobes(
  raw: unknown,
): Array<{ name: string; description: string }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const result: Array<{ name: string; description: string }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const name = nonEmptyText(item.name, 80);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description =
      typeof item.description === 'string' ? item.description.trim().slice(0, 1000) : '';
    result.push({ name, description });
    if (result.length >= 10) break;
  }
  return result.length > 0 ? result : undefined;
}

function parseAddLightingVariants(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const text = nonEmptyText(item, 100);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text);
    if (result.length >= 12) break;
  }
  return result;
}

function parseAssetPatches(raw: unknown): StageChatAssetPatch[] {
  if (!Array.isArray(raw)) return [];
  const patches: StageChatAssetPatch[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const rawAction = item.action === 'create' || item.action === 'update' ? item.action : undefined;
    const rawOperation =
      item.operation === 'create' || item.operation === 'update' ? item.operation : undefined;
    const action = rawAction ?? rawOperation ?? 'update';
    const id = nonEmptyText(item.id, 120);
    const type = isAssetType(item.type) ? item.type : undefined;
    const name = nonEmptyText(item.name, 120);
    const summary = nonEmptyText(item.summary, 1000);
    const appearancePrompt = nonEmptyText(item.appearancePrompt, 4000);
    const lockPhrase = nonEmptyText(item.lockPhrase, 500);
    const voiceProfile = nonEmptyText(item.voiceProfile, 1000);
    const tags = nonEmptyStringList(item.tags, 60, 20);
    const addWardrobes = parseAddWardrobes(item.addWardrobes);
    const addLightingVariants = parseAddLightingVariants(item.addLightingVariants);

    if (action === 'create') {
      if (!name) continue;
      patches.push({
        ...(id ? { id } : {}),
        action: 'create',
        ...(type ? { type } : {}),
        name,
        ...(summary ? { summary } : {}),
        ...(appearancePrompt ? { appearancePrompt } : {}),
        ...(lockPhrase ? { lockPhrase } : {}),
        ...(voiceProfile ? { voiceProfile } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(addWardrobes ? { addWardrobes } : {}),
        ...(addLightingVariants.length > 0 ? { addLightingVariants } : {}),
      });
      continue;
    }

    if (!id && !name) continue;
    const hasField =
      Boolean(type) ||
      Boolean(summary) ||
      Boolean(appearancePrompt) ||
      Boolean(lockPhrase) ||
      Boolean(voiceProfile) ||
      tags.length > 0 ||
      Boolean(addWardrobes) ||
      addLightingVariants.length > 0;
    // A name alone is a valid update selector, but only keep it when paired
    // with an id or an actual payload field to avoid noisy no-op patches.
    if (!id && !hasField) continue;
    if (!hasField && !id) continue;
    if (!hasField && id && !name) continue;
    patches.push({
      ...(id ? { id } : {}),
      action: 'update',
      ...(type ? { type } : {}),
      ...(name ? { name } : {}),
      ...(summary ? { summary } : {}),
      ...(appearancePrompt ? { appearancePrompt } : {}),
      ...(lockPhrase ? { lockPhrase } : {}),
      ...(voiceProfile ? { voiceProfile } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(addWardrobes ? { addWardrobes } : {}),
      ...(addLightingVariants.length > 0 ? { addLightingVariants } : {}),
    });
  }
  return patches;
}

function parseDialogueLines(raw: unknown): StageChatSceneDialogueLine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  if (raw.length === 0) return [];
  const lines: StageChatSceneDialogueLine[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const speaker = nonEmptyText(item.speaker, 80);
    const text = nonEmptyText(item.text, 2000);
    if (!speaker || !text) continue;
    const emotion = typeof item.emotion === 'string' ? item.emotion.trim().slice(0, 60) : '';
    const id = nonEmptyText(item.id, 120);
    lines.push({ ...(id ? { id } : {}), speaker, emotion, text });
  }
  return lines.length > 0 ? lines : undefined;
}

function parseScenePatches(raw: unknown): StageChatScenePatch[] {
  if (!Array.isArray(raw)) return [];
  const patches: StageChatScenePatch[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const rawOperation =
      item.operation === 'update' || item.operation === 'create' ? item.operation : undefined;
    const rawAction = typeof item.action === 'string' ? item.action.trim() : undefined;
    let operation: 'update' | 'create' = rawOperation ?? 'update';
    let actionCandidate: string | undefined;
    if (rawOperation) {
      if (rawAction && rawAction !== 'update' && rawAction !== 'create') {
        actionCandidate = rawAction;
      }
    } else if (rawAction === 'update' || rawAction === 'create') {
      operation = rawAction;
    } else if (rawAction) {
      actionCandidate = rawAction;
    }

    const id = nonEmptyText(item.id, 120);
    const orderIndex = nonNegativeInt(item.orderIndex);
    const heading = nonEmptyText(item.heading, 200);
    const location = nonEmptyText(item.location, 200);
    const timeOfDay = nonEmptyText(item.timeOfDay, 80);
    const actionText =
      nonEmptyText(item.actionText, 4000) ?? nonEmptyText(actionCandidate, 4000);
    const dialogueLines = parseDialogueLines(item.dialogueLines);
    const hookTag = nonEmptyText(item.hookTag, 200);

    const hasUpdateField =
      Boolean(heading) ||
      Boolean(location) ||
      Boolean(timeOfDay) ||
      Boolean(actionText) ||
      dialogueLines !== undefined ||
      Boolean(hookTag);
    if (!id && orderIndex === undefined && !heading) continue;
    if (!hasUpdateField && !id) continue;
    if (!hasUpdateField && id && !heading) continue;

    patches.push({
      ...(id ? { id } : {}),
      ...(orderIndex !== undefined ? { orderIndex } : {}),
      operation,
      ...(heading ? { heading } : {}),
      ...(location ? { location } : {}),
      ...(timeOfDay ? { timeOfDay } : {}),
      ...(actionText ? { actionText } : {}),
      ...(dialogueLines !== undefined ? { dialogueLines } : {}),
      ...(hookTag ? { hookTag } : {}),
    });
  }
  return patches;
}

function parseShotPatches(raw: unknown): StageChatShotPatch[] {
  if (!Array.isArray(raw)) return [];
  const patches: StageChatShotPatch[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = nonEmptyText(item.id, 120);
    const orderIndex = nonNegativeInt(item.orderIndex);
    const title = nonEmptyText(item.title, 200);
    const shotSize = isShotSize(item.shotSize) ? item.shotSize : undefined;
    const cameraMove = isCameraMove(item.cameraMove) ? item.cameraMove : undefined;
    const rawDuration = finiteNumber(item.durationSec);
    const durationSec =
      rawDuration !== undefined ? clampShotDuration(rawDuration) : undefined;
    const visualPrompt = nonEmptyText(item.visualPrompt, 4000);
    const motionPrompt = nonEmptyText(item.motionPrompt, 4000);
    const negativePrompt = nonEmptyText(item.negativePrompt, 2000);
    const lighting = nonEmptyText(item.lighting, 1000);
    const dialogue = nonEmptyText(item.dialogue, 2000);
    const notes = nonEmptyText(item.notes, 1000);

    const hasField =
      Boolean(title) ||
      Boolean(shotSize) ||
      Boolean(cameraMove) ||
      durationSec !== undefined ||
      Boolean(visualPrompt) ||
      Boolean(motionPrompt) ||
      Boolean(negativePrompt) ||
      Boolean(lighting) ||
      Boolean(dialogue) ||
      Boolean(notes);
    if (!id && orderIndex === undefined && !title) continue;
    if (!hasField) continue;

    patches.push({
      ...(id ? { id } : {}),
      ...(orderIndex !== undefined ? { orderIndex } : {}),
      ...(title ? { title } : {}),
      ...(shotSize ? { shotSize } : {}),
      ...(cameraMove ? { cameraMove } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      ...(visualPrompt ? { visualPrompt } : {}),
      ...(motionPrompt ? { motionPrompt } : {}),
      ...(negativePrompt ? { negativePrompt } : {}),
      ...(lighting ? { lighting } : {}),
      ...(dialogue ? { dialogue } : {}),
      ...(notes ? { notes } : {}),
    });
  }
  return patches;
}

interface ParsedStageChatReply {
  reply: string;
  changesSummary: string;
  suggestedQuestions: string[];
  actionCard: ActionCard | null;
  assetPatches: StageChatAssetPatch[];
  scenePatches: StageChatScenePatch[];
  shotPatches: StageChatShotPatch[];
}

function parseStageChatReply(rawText: string): ParsedStageChatReply | null {
  const extracted = extractJsonFromText(rawText);
  if (!isRecord(extracted)) return null;

  const reply = nonEmptyText(extracted.reply, 4000);
  const changesSummary = nonEmptyText(extracted.changesSummary, 240) ?? '';
  const suggestedQuestions = nonEmptyStringList(extracted.suggestedQuestions, 120, 3);
  const actionCard = sanitizeActionCard(extracted.actionCard);
  const assetPatches = parseAssetPatches(extracted.assetPatches);
  const scenePatches = parseScenePatches(extracted.scenePatches);
  const shotPatches = parseShotPatches(extracted.shotPatches);

  const hasAnyPatch =
    assetPatches.length > 0 || scenePatches.length > 0 || shotPatches.length > 0;
  if (!reply && !changesSummary && !actionCard && !hasAnyPatch) return null;

  const fallbackReply = hasAnyPatch
    ? '已按你的要求整理好了。'
    : '收到，我看到了当前内容；告诉我具体想改哪一处即可。';
  return {
    reply: reply ?? fallbackReply,
    changesSummary,
    suggestedQuestions,
    actionCard: actionCard ?? null,
    assetPatches,
    scenePatches,
    shotPatches,
  };
}

/* -------------------------------------------------------------------------- */
/* Local diagnostics fallback                                                 */
/* -------------------------------------------------------------------------- */

function nameList(items: Array<{ name?: string; title?: string; orderIndex?: number }>): string {
  const names = items
    .map((item) => {
      const label = item.name?.trim() || item.title?.trim();
      if (label) return label;
      return item.orderIndex !== undefined ? `#${item.orderIndex + 1}` : '';
    })
    .filter(Boolean);
  const shown = names.slice(0, 4).join('、');
  return names.length > 4 ? `${shown} 等 ${names.length} 个` : shown || '若干项';
}

function uniqueShort(list: string[], fallback: string[]): string[] {
  const result: string[] = [];
  for (const item of [...list, ...fallback]) {
    const text = item.trim();
    if (!text || result.includes(text)) continue;
    result.push(text);
    if (result.length >= 3) break;
  }
  return result;
}

function makeActionCard(
  title: string,
  questionId: string,
  questionLabel: string,
  suggestions: string[],
): ActionCard | null {
  const options = suggestions.slice(0, 3).map((suggestion, index) => ({
    value: suggestion.slice(0, 120),
    label: suggestion.slice(0, 40),
    description:
      index === 0
        ? '按当前诊断优先处理这一项'
        : index === 1
          ? '继续补齐当前阶段最明显的缺口'
          : '顺手检查并补齐剩余项',
  }));
  const unique = new Map(options.map((option) => [option.value, option]));
  const finalOptions = [...unique.values()].slice(0, 3);
  if (finalOptions.length === 0) return null;
  return sanitizeActionCard({
    title: title.slice(0, 80),
    questions: [
      {
        id: questionId,
        label: questionLabel.slice(0, 120),
        options: finalOptions,
      },
    ],
    allowNote: true,
  });
}

interface StageDiagnostics {
  reply: string;
  suggestedQuestions: string[];
  actionCard: ActionCard | null;
}

function buildAssetDiagnostics(input: ChatEditStageInput): StageDiagnostics {
  const assets = input.assets ?? [];
  const counts = input.assetReferenceCounts ?? {};
  const focusAsset = input.focusAssetId
    ? (assets.find((asset) => asset.id === input.focusAssetId) ?? null)
    : null;

  if (focusAsset) {
    const focusFindings: string[] = [`当前聚焦资产「${focusAsset.name}」（${focusAsset.type}）`];
    if (!(focusAsset.lockPhrase ?? '').trim()) {
      focusFindings.push('还缺连戏词 lockPhrase');
    }
    if (!focusAsset.appearancePrompt.trim()) {
      focusFindings.push('还缺外观一致性提示词 appearancePrompt');
    }
    if (focusAsset.type === 'character' && !focusAsset.voiceProfile.trim()) {
      focusFindings.push('还缺角色音色 voiceProfile');
    }
    if (
      !focusAsset.referenceImageUrl &&
      !(focusAsset.referenceViews ?? []).some((view) => view.imageUrl)
    ) {
      focusFindings.push('还没有参考图');
    }
    if ((counts[focusAsset.id] ?? 0) === 0) {
      focusFindings.push('还没被任何分镜引用');
    }
    if (focusFindings.length === 1) {
      focusFindings.push('连戏词、外观提示词、参考图与分镜引用暂未发现明显缺口');
    }

    const focusName = focusAsset.name;
    const focusSuggestions = uniqueShort(
      [
        ...(!(focusAsset.lockPhrase ?? '').trim()
          ? [`给「${focusName}」补上连戏词 lockPhrase`]
          : []),
        ...(!focusAsset.appearancePrompt.trim()
          ? [`给「${focusName}」补一段外观一致性提示词`]
          : []),
        ...(focusAsset.type === 'character' && !focusAsset.voiceProfile.trim()
          ? [`给「${focusName}」补上角色音色 voiceProfile`]
          : []),
        ...(!focusAsset.referenceImageUrl &&
        !(focusAsset.referenceViews ?? []).some((view) => view.imageUrl)
          ? [`为「${focusName}」补齐定妆参考图`]
          : []),
        ...((counts[focusAsset.id] ?? 0) === 0
          ? [`检查「${focusName}」为何未被分镜引用`]
          : []),
      ],
      [
        `补齐「${focusName}」的连戏词与外观提示词`,
        `优化「${focusName}」的定妆描述细节`,
        `检查「${focusName}」与分镜的绑定情况`,
      ],
    );

    return {
      reply: `当前无法调用 LLM，我先针对当前资产「${focusName}」做了定妆检查：${focusFindings.join('；')}。`,
      suggestedQuestions: focusSuggestions,
      actionCard: makeActionCard(
        `「${focusName}」定妆下一步`,
        'assets_next',
        `想先调整「${focusName}」的哪一项？`,
        focusSuggestions,
      ),
    };
  }

  const hints = input.outline?.assetHints ?? [];
  const existingKeys = new Set(
    assets.map((asset) => `${asset.type}::${asset.name.trim().toLowerCase()}`),
  );
  const missingHints = hints.filter(
    (hint) => !existingKeys.has(`${hint.type}::${hint.name.trim().toLowerCase()}`),
  );
  const characters = assets.filter((asset) => asset.type === 'character');
  const missingLock = characters.filter((asset) => !(asset.lockPhrase ?? '').trim());
  const missingVoice = characters.filter((asset) => !asset.voiceProfile.trim());
  const missingReference = assets.filter(
    (asset) =>
      !asset.referenceImageUrl && !(asset.referenceViews ?? []).some((view) => view.imageUrl),
  );
  const unreferenced = assets.filter((asset) => (counts[asset.id] ?? 0) === 0);

  const findings: string[] = [];
  if (assets.length === 0) {
    findings.push('项目里还没有任何资产');
  } else {
    findings.push(`当前共有 ${assets.length} 个资产（角色 ${characters.length} 个）`);
  }
  if (missingLock.length > 0) {
    findings.push(`缺连戏词 lockPhrase 的角色：${nameList(missingLock)}`);
  }
  if (missingVoice.length > 0) {
    findings.push(`缺声音设定 voiceProfile 的角色：${nameList(missingVoice)}`);
  }
  if (missingReference.length > 0) {
    findings.push(`缺参考图的资产：${nameList(missingReference)}`);
  }
  if (unreferenced.length > 0) {
    findings.push(`还没被任何分镜引用的资产：${nameList(unreferenced)}`);
  }
  if (missingHints.length > 0) {
    findings.push(
      `大纲资产清单里尚未建立的资产：${hints
        .filter((hint) => !existingKeys.has(`${hint.type}::${hint.name.trim().toLowerCase()}`))
        .slice(0, 4)
        .map((hint) => hint.name)
        .join('、')}`,
    );
  }
  if (findings.length === 1 && assets.length > 0) {
    findings.push('连戏词、参考图与分镜引用暂未发现明显缺口');
  }

  const suggestions = uniqueShort(
    [
      ...(missingLock.length > 0 ? ['给缺少连戏词的角色补上 lockPhrase 锁定描述'] : []),
      ...(missingReference.length > 0 ? ['补齐缺参考图资产的定妆描述与参考图'] : []),
      ...(missingHints.length > 0 ? ['按大纲资产清单补建缺失的资产'] : []),
      ...(unreferenced.length > 0 ? ['检查未被分镜引用的资产是否保留'] : []),
      ...(missingVoice.length > 0 ? ['给角色补上声音设定 voiceProfile'] : []),
    ],
    ['补齐角色的连戏词与参考图', '统一所有资产的画风描述', '检查未被分镜引用的资产'],
  );

  return {
    reply: `当前无法调用 LLM，我先按现有数据做了资产检查：${findings.join('；')}。`,
    suggestedQuestions: suggestions,
    actionCard: makeActionCard(
      '资产定妆下一步',
      'assets_next',
      '想先处理哪一项？',
      suggestions,
    ),
  };
}

function buildScriptDiagnostics(input: ChatEditStageInput): StageDiagnostics {
  const scenes = input.scenes ?? [];
  const episode = input.episode ?? null;
  const outlineEpisode =
    episode && input.outline
      ? (input.outline.episodes.find(
          (item) => item.episodeNumber === episode.episodeNumber,
        ) ?? null)
      : null;
  const missingHook = scenes.filter((scene) => !(scene.hookTag ?? '').trim());
  const emptyAction = scenes.filter((scene) => !scene.action.trim());
  const noDialogue = scenes.filter((scene) => scene.dialogueLines.length === 0);
  const lastScene = scenes[scenes.length - 1] ?? null;
  const outlineCliffhanger = outlineEpisode?.cliffhanger?.trim() ?? '';
  const hookMismatch =
    Boolean(outlineCliffhanger) &&
    Boolean(lastScene) &&
    !(lastScene.hookTag ?? '').trim();

  const findings: string[] = [];
  if (!episode) {
    findings.push('还没有选定具体分集，无法读取该集场次');
  } else if (scenes.length === 0) {
    findings.push(`第 ${episode.episodeNumber} 集《${episode.title}》还没有场次`);
  } else {
    findings.push(
      `第 ${episode.episodeNumber} 集《${episode.title}》共 ${scenes.length} 场，其中 ${noDialogue.length} 场没有台词`,
    );
  }
  if (missingHook.length > 0) {
    findings.push(`缺钩子标签 hookTag 的场次：${missingHook.map((s) => `#${s.orderIndex + 1}`).join('、')}`);
  }
  if (emptyAction.length > 0) {
    findings.push(`缺动作描写的场次：${emptyAction.map((s) => `#${s.orderIndex + 1}`).join('、')}`);
  }
  if (hookMismatch && lastScene) {
    findings.push(
      `大纲第 ${episode?.episodeNumber ?? ''} 集结尾卡点是「${outlineCliffhanger.slice(0, 60)}」，结尾场次 #${lastScene.orderIndex + 1} 还没写 hookTag`,
    );
  }
  if (findings.length === 1 && scenes.length > 0) {
    findings.push('动作描写、台词与结尾钩子暂未发现明显缺口');
  }

  const suggestions = uniqueShort(
    [
      ...(missingHook.length > 0 ? ['给缺少钩子标签的场次补上 hookTag'] : []),
      ...(emptyAction.length > 0 ? ['把缺动作描写的场次补成可拍动作'] : []),
      ...(noDialogue.length > 0 ? ['给没有台词的场次补一段对白'] : []),
      ...(hookMismatch ? ['按大纲卡点强化本集结尾钩子'] : []),
    ],
    ['补强本集结尾钩子', '把场次动作改得更容易拍', '检查对白是否符合人物口吻'],
  );

  return {
    reply: `当前无法调用 LLM，我先检查了本集场次：${findings.join('；')}。`,
    suggestedQuestions: suggestions,
    actionCard: makeActionCard(
      '剧本场次下一步',
      'script_next',
      '想先改哪一处？',
      suggestions,
    ),
  };
}

function buildStoryboardDiagnostics(input: ChatEditStageInput): StageDiagnostics {
  const shots = input.shots ?? [];
  const scenes = input.scenes ?? [];
  const missingVisual = shots.filter((shot) => !shot.visualPrompt.trim());
  const missingMotion = shots.filter((shot) => !(shot.motionPrompt ?? '').trim());
  const longShots = shots.filter((shot) => shot.durationSec > 8);
  const noDialogue = shots.filter((shot) => !shot.dialogue.trim());
  const noBinding = shots.filter((shot) => shot.boundAssetIds.length === 0);
  const sceneIdsWithShots = new Set(
    shots.map((shot) => shot.sceneId).filter((sceneId): sceneId is string => Boolean(sceneId)),
  );
  const scenesWithoutShots = scenes.filter((scene) => !sceneIdsWithShots.has(scene.id));

  const findings: string[] = [];
  if (shots.length === 0) {
    findings.push(
      scenes.length > 0
        ? `本集有 ${scenes.length} 场戏但还没有镜头`
        : '本集还没有场次与镜头',
    );
  } else {
    findings.push(
      `本集共 ${shots.length} 个镜头，其中 ${missingVisual.length} 个缺画面描述、${missingMotion.length} 个缺运动描述`,
    );
  }
  if (longShots.length > 0) {
    findings.push(
      `偏长镜头（>8 秒）：${longShots
        .map((shot) => `#${shot.orderIndex + 1}《${shot.title}》${shot.durationSec}s`)
        .slice(0, 4)
        .join('、')}`,
    );
  }
  if (noBinding.length > 0) {
    findings.push(`未绑定资产的镜头：${noBinding.map((shot) => `#${shot.orderIndex + 1}`).join('、')}`);
  }
  if (noDialogue.length > 0 && shots.length > 0) {
    findings.push(`没有对白的镜头：${noDialogue.map((shot) => `#${shot.orderIndex + 1}`).join('、')}`);
  }
  if (scenesWithoutShots.length > 0) {
    findings.push(
      `还没有镜头的场次：${scenesWithoutShots
        .map((scene) => `#${scene.orderIndex + 1} ${scene.heading}`)
        .slice(0, 3)
        .join('、')}`,
    );
  }
  if (findings.length === 1 && shots.length > 0) {
    findings.push('画面、运动、时长与资产绑定暂未发现明显缺口');
  }

  const suggestions = uniqueShort(
    [
      ...(longShots.length > 0 ? ['把超过 8 秒的镜头压短或拆成两个镜头'] : []),
      ...(missingMotion.length > 0 ? ['给缺运动描述的镜头补 motionPrompt'] : []),
      ...(missingVisual.length > 0 ? ['给缺画面描述的镜头补 visualPrompt'] : []),
      ...(noBinding.length > 0 ? ['给未绑定资产的镜头补角色与场景引用'] : []),
      ...(scenesWithoutShots.length > 0 ? ['给还没有镜头的场次补分镜'] : []),
      ...(shots.length === 0 ? ['按场次生成第一版分镜'] : []),
    ],
    ['把偏长镜头拆短，提升节奏', '补齐镜头的运动描述', '检查未绑定资产的镜头'],
  );

  return {
    reply: `当前无法调用 LLM，我先检查了本集分镜：${findings.join('；')}。`,
    suggestedQuestions: suggestions,
    actionCard: makeActionCard(
      '分镜导演台下一步',
      'storyboard_next',
      '想先处理哪一项？',
      suggestions,
    ),
  };
}

function buildLocalStageFallback(
  input: ChatEditStageInput,
  reason?: string,
): ChatEditStageResult {
  const diagnostics =
    input.stage === 'assets'
      ? buildAssetDiagnostics(input)
      : input.stage === 'script'
        ? buildScriptDiagnostics(input)
        : buildStoryboardDiagnostics(input);
  return {
    reply: diagnostics.reply,
    changesSummary: '',
    suggestedQuestions: diagnostics.suggestedQuestions,
    actionCard: diagnostics.actionCard,
    assetPatches: [],
    scenePatches: [],
    shotPatches: [],
    engine: 'local',
    ...(reason ? { fallbackReason: reason.slice(0, MAX_FALLBACK_REASON_LENGTH) } : {}),
  };
}

function defaultSuggestions(input: ChatEditStageInput): string[] {
  if (input.stage === 'assets') {
    return ['补齐角色的连戏词与参考图', '统一所有资产的画风描述', '检查未被分镜引用的资产'];
  }
  if (input.stage === 'script') {
    return ['补强本集结尾钩子', '把场次动作改得更容易拍', '检查对白是否符合人物口吻'];
  }
  return ['把偏长镜头拆短，提升节奏', '补齐镜头的运动描述', '检查未绑定资产的镜头'];
}

function formatLlmError(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : JSON.stringify(error) ?? String(error);
  const reason = message.trim() ? `llm-error: ${message}` : 'llm-error';
  return reason.slice(0, MAX_FALLBACK_REASON_LENGTH);
}

/* -------------------------------------------------------------------------- */
/* Main entry                                                                 */
/* -------------------------------------------------------------------------- */

export async function chatEditStage(
  input: ChatEditStageInput,
  settings: ProviderSettings,
): Promise<ChatEditStageResult> {
  const message = input.message.trim().slice(0, 4000);
  if (!message) {
    return buildLocalStageFallback(input, 'empty-message');
  }

  if (!(settings.mode === 'hybrid' && llmReady(settings))) {
    return buildLocalStageFallback(
      input,
      'llm-offline: 未启用混合模式或 LLM 未配置，使用本地诊断建议',
    );
  }

  try {
    const history = input.history
      .filter((turn) => turn.content.trim().length > 0)
      .slice(-MAX_HISTORY_TURNS)
      .map((turn) => ({
        role: turn.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: turn.content.trim().slice(0, 4000),
      }));

    const raw = await tryLlmChat(settings, {
      system: buildStageChatSystemPrompt(input, settings),
      messages: [...history, { role: 'user', content: message }],
      temperature: 0.55,
      maxTokens: 8192,
      timeoutMs: 90000,
      sessionId: `dramamesh-stage-chat-${input.project.id}-${input.stage}-${input.episodeId ?? 'project'}`,
    });

    if (!raw) {
      return buildLocalStageFallback(input, 'empty-llm-response');
    }

    const parsed = parseStageChatReply(raw);
    if (!parsed) {
      return buildLocalStageFallback(input, 'unparseable-llm-response');
    }

    return {
      reply: parsed.reply,
      changesSummary: parsed.changesSummary,
      suggestedQuestions:
        parsed.suggestedQuestions.length > 0
          ? parsed.suggestedQuestions
          : defaultSuggestions(input),
      ...(parsed.actionCard ? { actionCard: parsed.actionCard } : {}),
      assetPatches: parsed.assetPatches,
      scenePatches: parsed.scenePatches,
      shotPatches: parsed.shotPatches,
      engine: 'llm',
    };
  } catch (error) {
    const reason = formatLlmError(error);
    console.warn('[stage-chat] LLM call failed, falling back to local guidance:', reason);
    return buildLocalStageFallback(input, reason);
  }
}
