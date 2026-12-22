import {
  projectOutlineSchema,
  type ActionCard,
  type OutlineAssetHint,
  type OutlineBeatHook,
  type OutlineCharacterSummary,
  type OutlineEpisodeSynopsis,
  type ProjectOutline,
  type ProviderSettings,
} from '@drama-mesh/shared';
import { extractJsonFromText, llmReady, tryLlmChat } from './ai-provider.js';
import { BRAINSTORM_SOUL, SHORT_DRAMA_CRAFT_GUIDE } from './brainstorm-soul.js';
import {
  SCRIPT_SKILL_MODULES,
  buildLocalOutlineActionCard,
  resolveScriptSkillStage,
  sanitizeActionCard,
} from './script-skill.js';

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export interface OutlineChatProjectMeta {
  id: string;
  title: string;
  logline: string;
  genre: string;
  visualStyle: string;
  aspectRatio: string;
}

export interface OutlineChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatEditOutlineInput {
  project: OutlineChatProjectMeta;
  outline: ProjectOutline | null;
  /** Persisted conversation BEFORE the latest user message. */
  history: OutlineChatTurn[];
  /** Latest user message that asks for an incremental outline edit. */
  message: string;
}

export interface ChatEditOutlineResult {
  reply: string;
  outlineUpdated: boolean;
  /** The merged outline when `outlineUpdated` is true; otherwise the input outline. */
  outline: ProjectOutline | null;
  changesSummary: string;
  suggestedQuestions: string[];
  actionCard?: ActionCard | null;
  engine: 'llm' | 'local';
  fallbackReason?: string;
}

const MAX_HISTORY_TURNS = 20;
const MAX_PATCH_EPISODE_NUMBER = 999;

/* -------------------------------------------------------------------------- */
/* Small parsing helpers                                                      */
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

function toPositiveInt(value: unknown, max: number): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= max) return parsed;
  }
  return undefined;
}

function positiveIntList(value: unknown, max: number): number[] {
  if (!Array.isArray(value)) return [];
  const numbers = new Set<number>();
  for (const item of value) {
    const parsed = toPositiveInt(item, max);
    if (parsed !== undefined) numbers.add(parsed);
  }
  return [...numbers];
}

function nonEmptyStringList(value: unknown, max = 200): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const text = nonEmptyText(item, max);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

function rawList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isAssetType(value: unknown): value is OutlineAssetHint['type'] {
  return value === 'character' || value === 'scene' || value === 'prop';
}

function assetKey(type: OutlineAssetHint['type'], name: string): string {
  return `${type}::${name.trim().toLowerCase()}`;
}

/** Deterministic stringify so "no-op patch" detection ignores key ordering. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/* -------------------------------------------------------------------------- */
/* Incremental patch merge                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Merges a partial outline patch into the current outline.
 *
 * - episodes merge by `episodeNumber`; characters by `name`; hookTable by
 *   `episodeNumber`; assetHints by `(type, name)`.
 * - Anything not mentioned by the patch is kept untouched (never dropped).
 * - Deletions only happen through explicit `removeEpisodeNumbers`,
 *   `removeCharacterNames`, `removeHookEpisodeNumbers`, `removeAssetHints`.
 * - Also accepts a full outline-shaped object (e.g. model echoes everything).
 * - Returns the validated merged outline, or `null` when there is no actual
 *   change (or the result fails `projectOutlineSchema`).
 *
 * When `current` is `null`, a new outline is only created if the patch supplies
 * both `episodes` and `characters` and the merged result passes validation.
 */
export function applyOutlinePatch(
  current: ProjectOutline | null,
  rawPatch: Record<string, unknown>,
): ProjectOutline | null {
  if (!isRecord(rawPatch)) return null;

  let base: ProjectOutline;
  if (current) {
    const parsedCurrent = projectOutlineSchema.safeParse(current);
    if (!parsedCurrent.success) return null;
    base = parsedCurrent.data;
  } else {
    base = {
      sourceSummary: '',
      adaptationNotes: '',
      coreConflict: '',
      targetEpisodeCount: 10,
      characters: [],
      hookTable: [],
      episodes: [],
      assetHints: [],
      updatedAt: '',
    };
  }

  const sourceSummary = nonEmptyText(rawPatch.sourceSummary, 12000);
  const adaptationNotes = nonEmptyText(rawPatch.adaptationNotes, 12000);
  const coreConflict = nonEmptyText(rawPatch.coreConflict, 4000);
  const targetEpisodeCount = toPositiveInt(rawPatch.targetEpisodeCount, 120);

  /* ------------------------------- Episodes ------------------------------ */
  const episodeMap = new Map<number, OutlineEpisodeSynopsis>();
  for (const episode of base.episodes) {
    episodeMap.set(episode.episodeNumber, {
      ...episode,
      keyLocations: [...episode.keyLocations],
      keyCharacters: [...episode.keyCharacters],
    });
  }
  for (const raw of rawList(rawPatch.episodes)) {
    if (!isRecord(raw)) continue;
    const episodeNumber = toPositiveInt(raw.episodeNumber, MAX_PATCH_EPISODE_NUMBER);
    if (episodeNumber === undefined) continue;
    const existing = episodeMap.get(episodeNumber);
    const keyLocations = nonEmptyStringList(raw.keyLocations);
    const keyCharacters = nonEmptyStringList(raw.keyCharacters);
    episodeMap.set(episodeNumber, {
      episodeNumber,
      title: nonEmptyText(raw.title, 400) ?? existing?.title ?? '',
      summary: nonEmptyText(raw.summary, 6000) ?? existing?.summary ?? '',
      cliffhanger: nonEmptyText(raw.cliffhanger, 2000) ?? existing?.cliffhanger ?? '',
      keyLocations: keyLocations.length > 0 ? keyLocations : existing?.keyLocations ?? [],
      keyCharacters: keyCharacters.length > 0 ? keyCharacters : existing?.keyCharacters ?? [],
    });
  }
  for (const episodeNumber of positiveIntList(
    rawPatch.removeEpisodeNumbers,
    MAX_PATCH_EPISODE_NUMBER,
  )) {
    episodeMap.delete(episodeNumber);
  }
  const episodes = [...episodeMap.values()].sort((a, b) => a.episodeNumber - b.episodeNumber);

  /* ------------------------------ Characters ----------------------------- */
  const characterMap = new Map<string, OutlineCharacterSummary>();
  for (const character of base.characters) {
    const name = character.name.trim();
    if (!name) continue;
    characterMap.set(name, { ...character, name });
  }
  for (const raw of rawList(rawPatch.characters)) {
    if (!isRecord(raw)) continue;
    const name = nonEmptyText(raw.name, 200);
    if (!name) continue;
    const existing = characterMap.get(name);
    const merged: OutlineCharacterSummary = {
      name,
      role: nonEmptyText(raw.role, 1000) ?? existing?.role ?? '',
      motivation: nonEmptyText(raw.motivation, 3000) ?? existing?.motivation ?? '',
      arc: nonEmptyText(raw.arc, 3000) ?? existing?.arc ?? '',
    };
    const appearanceHint = nonEmptyText(raw.appearanceHint, 2000) ?? existing?.appearanceHint;
    if (appearanceHint) merged.appearanceHint = appearanceHint;
    const voiceHint = nonEmptyText(raw.voiceHint, 1000) ?? existing?.voiceHint;
    if (voiceHint) merged.voiceHint = voiceHint;
    characterMap.set(name, merged);
  }
  for (const raw of rawList(rawPatch.removeCharacterNames)) {
    const name = nonEmptyText(raw, 200);
    if (name) characterMap.delete(name);
  }
  const characters = [...characterMap.values()];

  /* ------------------------------- Hook table ---------------------------- */
  const hookMap = new Map<number, OutlineBeatHook>();
  for (const hook of base.hookTable) {
    hookMap.set(hook.episodeNumber, { ...hook });
  }
  for (const raw of rawList(rawPatch.hookTable)) {
    if (!isRecord(raw)) continue;
    const episodeNumber = toPositiveInt(raw.episodeNumber, MAX_PATCH_EPISODE_NUMBER);
    if (episodeNumber === undefined) continue;
    const existing = hookMap.get(episodeNumber);
    hookMap.set(episodeNumber, {
      episodeNumber,
      timestampHint: nonEmptyText(raw.timestampHint, 200) ?? existing?.timestampHint ?? '',
      hookType: nonEmptyText(raw.hookType, 200) ?? existing?.hookType ?? '',
      summary: nonEmptyText(raw.summary, 2000) ?? existing?.summary ?? '',
    });
  }
  for (const episodeNumber of positiveIntList(
    rawPatch.removeHookEpisodeNumbers,
    MAX_PATCH_EPISODE_NUMBER,
  )) {
    hookMap.delete(episodeNumber);
  }
  const hookTable = [...hookMap.values()].sort((a, b) => a.episodeNumber - b.episodeNumber);

  /* ------------------------------ Asset hints ---------------------------- */
  const assetMap = new Map<string, OutlineAssetHint>();
  for (const hint of base.assetHints) {
    const name = hint.name.trim();
    if (!name) continue;
    assetMap.set(assetKey(hint.type, name), { ...hint, name });
  }
  for (const raw of rawList(rawPatch.assetHints)) {
    if (!isRecord(raw)) continue;
    if (!isAssetType(raw.type)) continue;
    const name = nonEmptyText(raw.name, 200);
    if (!name) continue;
    const key = assetKey(raw.type, name);
    const existing = assetMap.get(key);
    const merged: OutlineAssetHint = {
      type: raw.type,
      name,
      note: nonEmptyText(raw.note, 2000) ?? existing?.note ?? '',
    };
    const isNarrativeProp =
      typeof raw.isNarrativeProp === 'boolean' ? raw.isNarrativeProp : existing?.isNarrativeProp;
    if (typeof isNarrativeProp === 'boolean') merged.isNarrativeProp = isNarrativeProp;
    assetMap.set(key, merged);
  }
  for (const raw of rawList(rawPatch.removeAssetHints)) {
    if (!isRecord(raw)) continue;
    if (!isAssetType(raw.type)) continue;
    const name = nonEmptyText(raw.name, 200);
    if (!name) continue;
    assetMap.delete(assetKey(raw.type, name));
  }
  const assetHints = [...assetMap.values()];

  const candidate: ProjectOutline = {
    sourceSummary: sourceSummary ?? base.sourceSummary,
    adaptationNotes: adaptationNotes ?? base.adaptationNotes,
    coreConflict: coreConflict ?? base.coreConflict,
    targetEpisodeCount: targetEpisodeCount ?? base.targetEpisodeCount,
    characters,
    hookTable,
    episodes,
    assetHints,
    updatedAt: new Date().toISOString(),
  };

  const parsedNext = projectOutlineSchema.safeParse(candidate);
  if (!parsedNext.success) return null;
  const next = parsedNext.data;

  if (!current) {
    // Creating an outline from scratch requires the complete skeleton.
    if (next.episodes.length === 0 || next.characters.length === 0) return null;
    return next;
  }

  const before = stableStringify({ ...base, updatedAt: '' });
  const after = stableStringify({ ...next, updatedAt: '' });
  if (before === after) return null;
  return next;
}

/* -------------------------------------------------------------------------- */
/* Prompt (5 layers, locked protocol last)                                    */
/* -------------------------------------------------------------------------- */

export function buildOutlineChatSystemPrompt(
  project: Pick<
    OutlineChatProjectMeta,
    'id' | 'title' | 'logline' | 'genre' | 'visualStyle' | 'aspectRatio'
  >,
  outline: ProjectOutline | null,
  settings?: ProviderSettings,
  turnCount = 0,
): string {
  const sections: string[] = [];
  const hasOutline = Boolean(outline);
  const hasDraftStory = Boolean(outline || project.logline.trim().length > 0);
  const stage = resolveScriptSkillStage({
    hasOutline,
    hasDraftStory,
    missingSpecs: false,
    turnCount,
  });

  // Layer 1 + 2: showrunner soul + short-drama craft methodology.
  sections.push(BRAINSTORM_SOUL);
  sections.push(SHORT_DRAMA_CRAFT_GUIDE);

  // Layer 3: ONLY the user's custom outline_architect override. Never fall
  // back to DEFAULT_AGENT_PROMPTS.outline_architect here.
  const customArchitect = settings?.agentPrompts?.outline_architect?.trim();
  if (customArchitect) {
    sections.push(
      [
        '【用户自定义大纲架构师偏好（仅影响修改判断与创意取向，不得改变末尾锁定输出协议）】',
        customArchitect,
      ].join('\n'),
    );
  }

  // Layer 4: project meta + current complete outline + incremental protection.
  const meta = {
    projectId: project.id,
    title: project.title,
    logline: project.logline,
    genre: project.genre,
    visualStyle: project.visualStyle,
    aspectRatio: project.aspectRatio,
    targetEpisodeCount: outline?.targetEpisodeCount ?? 10,
    episodeCount: outline?.episodes.length ?? 0,
    characterCount: outline?.characters.length ?? 0,
  };
  sections.push(
    [
      SCRIPT_SKILL_MODULES[stage],
      '',
      '【当前项目元信息】',
      JSON.stringify(meta),
      '',
      '【当前完整故事大纲 JSON（唯一事实基线；用户未提及的内容必须原样保留）】',
      outline ? JSON.stringify(outline) : 'null',
      '',
      '【增量修改保护规则（必须遵守）】',
      '1. 用户的修改指令只涉及哪些剧集、人物、钩子或资产，就只改对应部分；未提及的剧集、人物、钩子、资产提示与顶层设定字段一律不得删除、改写、重排或“顺手优化”。',
      '2. outlinePatch 只返回需要新增或修改的条目，按以下主键合并（未提供的字段保留原值）：',
      '   - episodes: [{"episodeNumber":3,"title?":"...","summary?":"...","cliffhanger?":"...","keyLocations?":["..."],"keyCharacters?":["..."]}]（按 episodeNumber 合并）；',
      '   - characters: [{"name":"...","role?":"...","motivation?":"...","arc?":"...","appearanceHint?":"...","voiceHint?":"..."}]（按 name 合并）；',
      '   - hookTable: [{"episodeNumber":3,"timestampHint?":"...","hookType?":"...","summary?":"..."}]（按 episodeNumber 合并）；',
      '   - assetHints: [{"type":"character"|"scene"|"prop","name":"...","note?":"...","isNarrativeProp?":true}]（按 (type, name) 合并）；',
      '   - 顶层可选修改字段：sourceSummary、adaptationNotes、coreConflict、targetEpisodeCount（1–120 整数）。',
      '3. 只有需要删除时才显式列出：removeEpisodeNumbers:[集数]、removeCharacterNames:[人物名]、removeHookEpisodeNumbers:[集数]、removeAssetHints:[{"type":"...","name":"..."}]。没有明确删除要求时禁止使用这些字段。',
      '4. 不需要改动的字段不要出现在 outlinePatch 中。严禁把未改动的完整 episodes / characters 数组整批重复输出。',
      outline
        ? '5. 当前项目已有大纲：局部修改某一集、某个人物、某个钩子或资产时，只返回对应最小 patch；`outlinePatch` 不要为空对象之外再附带整份大纲。'
        : '5. 当前项目还没有大纲（当前大纲为 null）：不要声称已修改大纲。若用户只是讨论方向，必须在 reply 中引导用户切到「生成初版」tab 生成第一版大纲，outlineUpdated 必须为 false、outlinePatch 为 {}；只有当用户消息已给出足够完整的设定时，才允许在 outlineUpdated:true 的 outlinePatch 中一次性提供完整非空的 episodes 与 characters（可同时给 coreConflict、hookTable、assetHints、sourceSummary、adaptationNotes、targetEpisodeCount）来直接创建初版大纲。',
      '6. 只有当合并后的结果确定能通过完整大纲校验（每条 episode 有 episodeNumber、每个角色有非空 name、每个资产有合法 type 与非空 name、targetEpisodeCount 为 1–120 的整数）时才可 outlineUpdated:true；否则 outlineUpdated:false 并在 reply 里说明还缺什么。',
    ].join('\n'),
  );

  // Layer 5 (LAST): locked output protocol. Nothing may appear after this.
  sections.push(
    [
      '【锁定输出协议（最高优先级：若以上人设、方法论、用户偏好或规则与本层冲突，一律以本层为准）】',
      '只返回一个严格 JSON 对象（不要 Markdown 代码块、不要前后解释、不要额外文字、不要额外字段），格式如下：',
      '{"reply":"给用户的中文回复","outlineUpdated":true,"changesSummary":"把第3集卡点改为假盟友背刺","outlinePatch":{"episodes":[{"episodeNumber":3,"cliffhanger":"..."}]},"suggestedQuestions":["...","..."],"actionCard":null}',
      '可选 actionCard 结构：{"title":"...","questions":[{"id":"...","label":"...","options":[{"value":"...","label":"...","description":"..."}]}],"allowNote":true}；不需要时返回 null。',
      '协议规则：',
      '1. reply 是必填字符串：直接、具体、有判断，中文短句，不堆砌「建议您考虑」等套话；改了大纲要明确说明改了哪里。',
      '2. outlineUpdated 必须是布尔值 true 或 false。',
      '3. outlinePatch 必须是对象；没有任何实际改动时 outlineUpdated 为 false、outlinePatch 为 {}、changesSummary 为空字符串 ""。',
      '4. changesSummary 只在 outlineUpdated 为 true 时填写具体改动摘要（≤60 字，例如「把第3集卡点改为假盟友背刺」）；outlineUpdated 为 false 时固定为 ""。',
      '5. suggestedQuestions 是 2–4 个用户下一轮可直接点击发送的简短中文选项，彼此要有明显反差（不同方向，不能是同义改写）。',
      '6. 再次强调：outlineUpdated 为 false 时禁止夹带任何大纲改动；outlineUpdated 为 true 时 outlinePatch 必须只包含真正发生变化的条目，且不得丢失基线中未提及的内容。',
      '7. 需要用户拍板修改方向或选择下一步（去资产定妆 / 生成第 1 集剧本 / 继续调整大纲）时，附一张简洁 actionCard（1–2 个问题，每个 2–3 个带 label 与 description 的选项，可带 allowNote:true）；reply 保持简短，不带 A/B/C 选项清单。',
    ].join('\n'),
  );

  return sections.join('\n\n');
}

/* -------------------------------------------------------------------------- */
/* LLM reply parsing + local fallback                                         */
/* -------------------------------------------------------------------------- */

interface ParsedOutlineChatReply {
  reply: string;
  outlineUpdated: boolean;
  outline: ProjectOutline | null;
  changesSummary: string;
  suggestedQuestions: string[];
  actionCard: ActionCard | null;
}

function parseOutlineChatReply(
  rawText: string,
  current: ProjectOutline | null,
): ParsedOutlineChatReply | null {
  const extracted = extractJsonFromText(rawText);
  if (!isRecord(extracted)) return null;

  const reply = nonEmptyText(extracted.reply, 4000) ?? '';
  const wantsUpdate = extracted.outlineUpdated === true;

  let outline: ProjectOutline | null = current;
  let outlineUpdated = false;

  if (wantsUpdate) {
    const patch = isRecord(extracted.outlinePatch) ? extracted.outlinePatch : null;
    const fallbackOutline = isRecord(extracted.outline) ? extracted.outline : null;
    const patchSource =
      patch && Object.keys(patch).length > 0
        ? patch
        : fallbackOutline && Object.keys(fallbackOutline).length > 0
          ? fallbackOutline
          : null;
    if (patchSource) {
      const merged = applyOutlinePatch(current, patchSource);
      if (merged) {
        outline = merged;
        outlineUpdated = true;
      }
    }
  }

  const changesSummary = outlineUpdated
    ? (nonEmptyText(extracted.changesSummary, 120) ?? '已更新大纲')
    : '';

  const suggestedQuestions = Array.isArray(extracted.suggestedQuestions)
    ? nonEmptyStringList(extracted.suggestedQuestions, 120).slice(0, 4)
    : [];

  const fallbackReply = outlineUpdated
    ? `已按你的要求更新大纲${changesSummary ? `：${changesSummary}` : '。'}`
    : '我已记下你的想法，可以继续说明想调整第几集、哪个人物或哪个钩子。';

  const actionCard = sanitizeActionCard(extracted.actionCard);
  return {
    reply: reply || fallbackReply,
    outlineUpdated,
    outline,
    changesSummary,
    suggestedQuestions,
    actionCard: actionCard ?? null,
  };
}

function defaultSuggestions(outline: ProjectOutline | null): string[] {
  if (outline) {
    return [
      '把第 3 集的结尾卡点再收紧一点',
      '给反派补一个更隐蔽的动机',
      '再加一个贯穿全剧的关键道具',
    ];
  }
  return ['先帮我理清主角和核心冲突', '先定下第 1 集的黄金 3 秒开场', '聊聊这个故事最抓人的卖点'];
}

function buildLocalOutlineChatFallback(
  outline: ProjectOutline | null,
  message: string,
  reason?: string,
): ChatEditOutlineResult {
  const excerpt = message.trim().replace(/\s+/g, ' ').slice(0, 60);
  const suffix = excerpt ? `「${excerpt}${message.trim().length > 60 ? '…' : ''}」` : '这条想法';
  const reply = outline
    ? `当前无法自动改大纲，我先把你对${suffix}的要求记在这里；配置好可用的 LLM 后可以继续让我局部修改，或切到「生成初版」重新生成整份大纲。`
    : `项目还没有第一版大纲，暂时无法直接局部修改。你说的是${suffix}——请先切到左侧「生成初版」生成初版大纲，生成后就能回到「对话改大纲」继续逐集、逐人物调整。`;
  return {
    reply,
    outlineUpdated: false,
    outline,
    changesSummary: '',
    suggestedQuestions: defaultSuggestions(outline),
    actionCard: buildLocalOutlineActionCard(outline),
    engine: 'local',
    ...(reason ? { fallbackReason: reason } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* Main entry                                                                 */
/* -------------------------------------------------------------------------- */

export async function chatEditOutline(
  input: ChatEditOutlineInput,
  settings: ProviderSettings,
): Promise<ChatEditOutlineResult> {
  const current = input.outline ?? null;
  const message = input.message.trim().slice(0, 4000);
  if (!message) {
    return buildLocalOutlineChatFallback(current, input.message, 'empty-message');
  }

  if (!(settings.mode === 'hybrid' && llmReady(settings))) {
    return buildLocalOutlineChatFallback(current, message);
  }

  try {
    const history = input.history
      .filter((turn) => turn.content.trim().length > 0)
      .slice(-MAX_HISTORY_TURNS)
      .map((turn) => ({
        role: turn.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: turn.content.trim().slice(0, 4000),
      }));

    const priorUserTurns = history.filter((turn) => turn.role === 'user').length;
    const raw = await tryLlmChat(settings, {
      system: buildOutlineChatSystemPrompt(input.project, current, settings, priorUserTurns),
      messages: [...history, { role: 'user', content: message }],
      temperature: 0.55,
      maxTokens: current ? 8192 : 10000,
      timeoutMs: 90000,
      sessionId: `dramamesh-outline-chat-${input.project.id}`,
    });

    if (!raw) {
      return buildLocalOutlineChatFallback(current, message, 'empty-llm-response');
    }

    const parsed = parseOutlineChatReply(raw, current);
    if (!parsed) {
      return buildLocalOutlineChatFallback(current, message, 'unparseable-llm-response');
    }

    return {
      reply: parsed.reply,
      outlineUpdated: parsed.outlineUpdated,
      outline: parsed.outline,
      changesSummary: parsed.changesSummary,
      suggestedQuestions:
        parsed.suggestedQuestions.length > 0
          ? parsed.suggestedQuestions
          : defaultSuggestions(parsed.outline),
      ...(parsed.actionCard ? { actionCard: parsed.actionCard } : {}),
      engine: 'llm',
    };
  } catch (error) {
    console.warn(
      '[outline-chat] LLM call failed, falling back to local guidance:',
      error instanceof Error ? error.message : String(error),
    );
    return buildLocalOutlineChatFallback(current, message, 'llm-error');
  }
}
