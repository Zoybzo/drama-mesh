import { createHash } from 'node:crypto';
import {
  ASPECT_RATIOS,
  ASPECT_RATIO_VALUES,
  VISUAL_STYLES,
  type AspectRatio,
  type BrainstormDraft,
  type BrainstormMessage,
  type BrainstormProjectInput,
  type BrainstormProjectResponse,
  type ProviderSettings,
} from '@drama-mesh/shared';
import { extractJsonFromText, llmReady, tryLlmChat } from './ai-provider.js';
import {
  BRAINSTORM_SOUL,
  OUTLINE_SOURCE_TEMPLATE_HINT,
  SHORT_DRAMA_CRAFT_GUIDE,
  inferBrainstormPhase,
} from './brainstorm-soul.js';
import {
  SCRIPT_SKILL_MODULES,
  buildLocalBrainstormActionCard,
  resolveScriptSkillStage,
  sanitizeActionCard,
} from './script-skill.js';

const VALID_ASPECT_RATIOS = new Set<string>(ASPECT_RATIO_VALUES);
const VALID_VISUAL_STYLES = new Set<string>(VISUAL_STYLES.map((style) => style.value));
const MAX_OUTLINE_SOURCE = 12000;
const MAX_HISTORY_MESSAGES = 20;

export interface NormalizedDraft {
  title: string;
  logline: string;
  genre: string;
  aspectRatio?: AspectRatio;
  visualStyle?: string;
  targetEpisodes?: number;
  outlineSourceText: string;
}

/* -------------------------------------------------------------------------- */
/* Draft normalization & merging (LLM output sanitization)                    */
/* -------------------------------------------------------------------------- */

function clampEpisodes(value: unknown): number | undefined {
  let numeric: number | undefined;
  if (typeof value === 'number' && Number.isFinite(value)) {
    numeric = value;
  } else if (typeof value === 'string' && /^\d{1,4}$/.test(value.trim())) {
    numeric = Number(value.trim());
  }
  if (numeric === undefined) return undefined;
  return Math.min(120, Math.max(1, Math.round(numeric)));
}

function sanitizeAspectRatio(value: unknown): AspectRatio | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return VALID_ASPECT_RATIOS.has(trimmed) ? (trimmed as AspectRatio) : undefined;
}

function sanitizeVisualStyle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return VALID_VISUAL_STYLES.has(trimmed) ? trimmed : undefined;
}

function textValue(value: unknown, maxLength = 0): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return maxLength > 0 ? trimmed.slice(0, maxLength) : trimmed;
}

function normalizeBaseDraft(draft?: BrainstormDraft): NormalizedDraft {
  const aspectRatio = sanitizeAspectRatio(draft?.aspectRatio);
  const visualStyle = sanitizeVisualStyle(draft?.visualStyle);
  const targetEpisodes = clampEpisodes(draft?.targetEpisodes);
  return {
    title: textValue(draft?.title, 120) ?? '',
    logline: textValue(draft?.logline, 1000) ?? '',
    genre: textValue(draft?.genre, 80) ?? '',
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(visualStyle ? { visualStyle } : {}),
    ...(targetEpisodes !== undefined ? { targetEpisodes } : {}),
    outlineSourceText: textValue(draft?.outlineSourceText, MAX_OUTLINE_SOURCE) ?? '',
  };
}

/**
 * Merges candidate draft fields onto the user's current draft.
 * Non-empty strings / valid enum values / clamped episode counts override the
 * base; empty or invalid candidate values are dropped so the user's existing
 * values are never replaced with dirty data.
 */
function mergeDraft(base: NormalizedDraft, candidate: Record<string, unknown>): NormalizedDraft {
  const next: NormalizedDraft = { ...base };
  const title = textValue(candidate.title, 120);
  if (title) next.title = title;
  const logline = textValue(candidate.logline, 1000);
  if (logline) next.logline = logline;
  const genre = textValue(candidate.genre, 80);
  if (genre) next.genre = genre;
  const aspectRatio = sanitizeAspectRatio(candidate.aspectRatio);
  if (aspectRatio) next.aspectRatio = aspectRatio;
  const visualStyle = sanitizeVisualStyle(candidate.visualStyle);
  if (visualStyle) next.visualStyle = visualStyle;
  const targetEpisodes = clampEpisodes(candidate.targetEpisodes);
  if (targetEpisodes !== undefined) next.targetEpisodes = targetEpisodes;
  const outlineSourceText = textValue(candidate.outlineSourceText, MAX_OUTLINE_SOURCE);
  if (outlineSourceText) next.outlineSourceText = outlineSourceText;
  return next;
}

function isReadyToCreate(draft: NormalizedDraft): boolean {
  return Boolean(draft.title && (draft.logline || draft.outlineSourceText));
}

/* -------------------------------------------------------------------------- */
/* Local rule-based extraction                                                 */
/* -------------------------------------------------------------------------- */

const RATIO_RULES: Array<{ value: AspectRatio; pattern: RegExp }> = [
  { value: '9:16', pattern: /9\s*[:：比]\s*16|竖屏|竖版|抖音|快手|tiktok/i },
  { value: '16:9', pattern: /16\s*[:：比]\s*9|横屏|横版|b站|bilibili|哔哩|youtube|油管/i },
  { value: '3:4', pattern: /3\s*[:：比]\s*4|小红书|漫剧画幅|四比三/i },
];

const STYLE_RULES: Array<{ value: string; pattern: RegExp }> = [
  {
    value: 'cyberpunk-neon-noir',
    pattern: /cyberpunk-neon-noir|赛博朋克|赛博|霓虹|科幻|未来感/i,
  },
  {
    value: 'retro-hongkong-film',
    pattern: /retro-hongkong-film|港风|复古|港片|香港|王家卫/i,
  },
  {
    value: 'chinese-ink-wuxia',
    pattern: /chinese-ink-wuxia|古风|武侠|水墨|仙侠|国风|江湖/i,
  },
  {
    value: 'modern-urban-cinematic',
    pattern: /modern-urban-cinematic|都市|现实|职场|豪门|甜宠|写实|现代/i,
  },
  {
    value: 'anime-cel-shaded',
    pattern: /anime-cel-shaded|动漫|漫剧|二次元|动画|日系|番剧/i,
  },
  {
    value: 'dark-fantasy-concept',
    pattern: /dark-fantasy-concept|暗黑|奇幻|魔幻|史诗|玄幻/i,
  },
];

const GENRE_KEYWORDS = [
  '都市异能',
  '悬疑罪案',
  '古装权谋',
  '甜宠逆袭',
  '科幻末日',
  '玄幻修仙',
  '悬疑',
  '罪案',
  '甜宠',
  '逆袭',
  '古装',
  '权谋',
  '科幻',
  '玄幻',
  '修仙',
  '重生',
  '职场',
  '都市',
  '豪门',
  '奇幻',
  '武侠',
  '仙侠',
  '末世',
  '末日',
  '复仇',
  '探案',
  '刑侦',
  '宫斗',
  '校园',
  '青春',
  '爱情',
  '喜剧',
  '惊悚',
  '恐怖',
  '家庭',
  '年代',
  '谍战',
  '商战',
  '穿越',
  '赘婿',
  '战神',
  '神医',
];

const GENRE_KEYWORDS_BY_LENGTH = [...GENRE_KEYWORDS].sort((a, b) => b.length - a.length);

const META_TITLE_RE =
  /(?:剧名|片名|项目名|标题)\s*(?:叫做|叫|是|为|定为|暂定(?:为|叫)?|：|:)?\s*[《「『"“]?[^\s，,。.!！?？；;：《》「」『』"”]{1,24}[》」』"”]?|《[^》\n]{1,30}》/g;
const META_RATIO_RE =
  /9\s*[:：比]\s*16|16\s*[:：比]\s*9|3\s*[:：比]\s*4|竖屏|竖版|横屏|横版|抖音|快手|tiktok|b站|bilibili|哔哩|youtube|油管|小红书|漫剧画幅|四比三/gi;
const META_STYLE_RE =
  /cyberpunk-neon-noir|retro-hongkong-film|chinese-ink-wuxia|modern-urban-cinematic|anime-cel-shaded|dark-fantasy-concept|赛博朋克|赛博|霓虹|科幻|未来感|港风|复古|港片|香港|古风|武侠|水墨|仙侠|国风|江湖|都市|现实|职场|豪门|甜宠|写实|现代|动漫|漫剧|二次元|动画|日系|暗黑|奇幻|魔幻|史诗|玄幻/gi;
const META_GENRE_RE = new RegExp(GENRE_KEYWORDS.join('|'), 'g');
const META_EPISODE_RE =
  /(?:共|一共|目标|计划|拍|做|定|先做|先拍)?\s*(?:[0-9]{1,3}|[零一二两三四五六七八九十百]+)\s*集/g;
const META_FILLER_RE =
  /我|你|想|要|打算|准备|拍|做|写|弄|构思|策划|一个|一部|部|个|短剧|微短剧|漫剧|剧集|剧|题材|类型|风格|画幅|视觉|目标|一共|共|左右|大概|先|定|暂定|叫|名字|叫做|故事|剧情|内容|设定|方向|一下|吧|呢|啊|呀|嘛|了|的|是|为|走|选|用|偏|和|跟|与|及|请|帮我|给|来|可以|能|觉得|怎么样|合适|换|换成|改成|改为|调整|调成|设为|设置|保留|保持|现状|这样|行|好的|好|嗯|再|还|也|都|把|将|让|使|会|吗|么/gi;

function pickEarliest<T extends string>(
  text: string,
  rules: Array<{ value: T; pattern: RegExp }>,
): T | undefined {
  let best: { value: T; index: number } | undefined;
  for (const rule of rules) {
    const match = rule.pattern.exec(text);
    if (!match) continue;
    if (!best || match.index < best.index) {
      best = { value: rule.value, index: match.index };
    }
  }
  return best?.value;
}

function parseNumberText(raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  if (/^\d+$/.test(text)) return Number(text);
  const digits: Record<string, number> = {
    零: 0,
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
  if (text.includes('百')) {
    const [left, right = ''] = text.split('百');
    const hundreds = left === '' ? 1 : digits[left];
    if (hundreds === undefined) return undefined;
    let rest = 0;
    if (right) {
      if (right.startsWith('十')) {
        const onesChar = right.slice(1);
        const ones = onesChar ? digits[onesChar] : 0;
        if (ones === undefined) return undefined;
        rest = 10 + ones;
      } else {
        const ones = digits[right];
        if (ones === undefined) return undefined;
        rest = ones;
      }
    }
    return hundreds * 100 + rest;
  }
  if (text.includes('十')) {
    const [left, right = ''] = text.split('十');
    const tens = left === '' ? 1 : digits[left];
    const ones = right === '' ? 0 : digits[right];
    if (tens === undefined || ones === undefined) return undefined;
    return tens * 10 + ones;
  }
  if (text.length === 1) return digits[text];
  return undefined;
}

function extractTitle(text: string): string | undefined {
  const cleanTitle = (raw: string): string | undefined => {
    const value = raw
      .trim()
      .replace(/^[《「『"“'‘]+/, '')
      .replace(/[》」』"”'’。，,.!?！？；;：:]+$/, '')
      .trim();
    if (!value) return undefined;
    if (/^(?:未定|待定|你定|你来定|随便|什么|啥|没想好|还没|不知道|一个|一下|个)/.test(value)) {
      return undefined;
    }
    return value.slice(0, 60);
  };

  const bracket = text.match(/《([^》\n]{1,30})》/);
  if (bracket?.[1]) {
    const title = cleanTitle(bracket[1]);
    if (title) return title;
  }
  const named = text.match(
    /(?:剧名|片名|项目名|标题)\s*(?:叫做|叫|是|为|定为|暂定(?:为|叫)?|：|:)?\s*[《「『"“]?([^\s，,。.!！?？；;：《》「」『』"”]{1,24})/,
  );
  if (named?.[1]) {
    const title = cleanTitle(named[1]);
    if (title) return title;
  }
  const called = text.match(
    /(?:就叫|叫做|取名(?:叫)?|起名(?:叫)?|暂定叫|暂定名为)\s*[《「『"“]?([^\s，,。.!！?？；;：《》「」『』"”]{1,24})/,
  );
  if (called?.[1]) {
    const title = cleanTitle(called[1]);
    if (title) return title;
  }
  return undefined;
}

function extractGenre(text: string): string | undefined {
  const explicit = text.match(
    /(?:题材|类型)\s*(?:是|为|定|选|走|叫|：|:)\s*([^\s，,。.!！?？；;]{1,12})/,
  );
  if (explicit?.[1]) {
    const value = explicit[1]
      .replace(/(?:风格|题材|类型|方向)$/, '')
      .trim();
    if (
      value &&
      value.length <= 12 &&
      !/(?:没想好|还没|不知道|你定|你来定|随便|都行|不限|待定|未定|什么|啥|看情况)/.test(value)
    ) {
      return value.slice(0, 40);
    }
  }
  const found: string[] = [];
  let cursor = 0;
  while (cursor < text.length && found.length < 2) {
    let matched: string | undefined;
    for (const keyword of GENRE_KEYWORDS_BY_LENGTH) {
      if (text.startsWith(keyword, cursor)) {
        matched = keyword;
        break;
      }
    }
    if (matched) {
      if (!found.includes(matched)) found.push(matched);
      cursor += matched.length;
    } else {
      cursor += 1;
    }
  }
  return found.length > 0 ? found.join('·') : undefined;
}

function extractTargetEpisodes(text: string): number | undefined {
  const pattern =
    /(?:共|一共|目标|计划|拍|做|定|先做|先拍)?\s*([0-9]{1,3}|[零一二两三四五六七八九十百]+)\s*集/g;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > 0 && text[index - 1] === '第') continue;
    const raw = match[1];
    if (!raw) continue;
    const parsed = parseNumberText(raw);
    if (parsed !== undefined) return Math.min(120, Math.max(1, parsed));
  }
  return undefined;
}

function extractExplicitLogline(text: string): string | undefined {
  const match = text.match(
    /(?:一句话梗概|logline|梗概|简介|一句话故事)\s*(?:是|为|：|:|叫)?\s*([^\n]{4,400})/i,
  );
  if (!match?.[1]) return undefined;
  const value = match[1].trim().replace(/^[：:，,\s]+/, '');
  if (value.length < 4) return undefined;
  return value.slice(0, 500);
}

function isMetaOnlyClause(clause: string): boolean {
  const stripped = clause
    .replace(META_TITLE_RE, '')
    .replace(META_RATIO_RE, '')
    .replace(META_STYLE_RE, '')
    .replace(META_GENRE_RE, '')
    .replace(META_EPISODE_RE, '')
    .replace(META_FILLER_RE, '')
    .replace(/[\s，,。.!！?？；;：:、~～\-—_()（）"'“”‘’《》「」『』]/g, '');
  return stripped.length < 3;
}

function stripLeadingIntent(text: string): string {
  let value = text.trim();
  for (let i = 0; i < 4; i += 1) {
    const next = value.replace(
      /^(?:嗯+|哦+|好的?|可以|然后|那|那么|就|请|帮我|我想|我要|我想做|想拍|想写|想法是|脑洞是|设想是|构思一下|构思|拍一个|拍一部|做一个|做一部|写一个|写一部|来个|来一个|一个|一部)\s*[，,、：:\s]*/,
      '',
    );
    if (next === value) break;
    value = next;
  }
  return value;
}

function extractStoryText(message: string): string {
  const clauses = message
    .split(/[\n。！？!?；;，,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const storyClauses: string[] = [];
  for (const rawClause of clauses) {
    if (
      /^(?:你好|您好|嗨|hi|hello|在吗|嗯+|哦+|好的?|可以|行|没问题|随便|都行|你定|你来定|继续|然后呢|谢谢|辛苦|ok|yes|对|是的)$/i.test(
        rawClause,
      )
    ) {
      continue;
    }
    if (isMetaOnlyClause(rawClause)) continue;
    let clause = stripLeadingIntent(rawClause);
    clause = clause.replace(/^(?:讲的是|讲述的是|讲述|故事讲的是|故事是|剧情是|内容是|说的是|关于)\s*/, '');
    if (clause.length < 2) continue;
    storyClauses.push(clause);
  }
  return storyClauses.join('，').slice(0, 4000);
}

interface ExtractedHints {
  title?: string;
  logline?: string;
  genre?: string;
  aspectRatio?: AspectRatio;
  visualStyle?: string;
  targetEpisodes?: number;
  story: string;
}

function extractHints(message: string): ExtractedHints {
  const text = message.trim();
  const hints: ExtractedHints = { story: '' };
  if (!text) return hints;
  const title = extractTitle(text);
  if (title) hints.title = title;
  const aspectRatio = pickEarliest(text, RATIO_RULES);
  if (aspectRatio) hints.aspectRatio = aspectRatio;
  const visualStyle = pickEarliest(text, STYLE_RULES);
  if (visualStyle) hints.visualStyle = visualStyle;
  const genre = extractGenre(text);
  if (genre) hints.genre = genre;
  const targetEpisodes = extractTargetEpisodes(text);
  if (targetEpisodes !== undefined) hints.targetEpisodes = targetEpisodes;
  const logline = extractExplicitLogline(text);
  if (logline) hints.logline = logline;
  hints.story = extractStoryText(text);
  return hints;
}

/* -------------------------------------------------------------------------- */
/* Local reply & follow-up questions                                           */
/* -------------------------------------------------------------------------- */

function summarizeLogline(story: string): string {
  const line = story.replace(/\s+/g, ' ').trim();
  return line.length > 140 ? `${line.slice(0, 138)}…` : line;
}

function pushUnique(list: string[], value: string): void {
  if (value && !list.includes(value)) list.push(value);
}

function buildSuggestedQuestions(draft: NormalizedDraft): string[] {
  const suggestions: string[] = [];
  const push = (value: string): void => {
    if (suggestions.length < 3 && !suggestions.includes(value)) suggestions.push(value);
  };
  if (!draft.title) {
    push('就叫《霓虹回响》');
    push('就叫《逆光而行》');
  }
  if (!draft.logline && !draft.outlineSourceText) {
    push('主角是失忆女侦探，在雨夜追查连环失踪案');
  }
  if (!draft.genre) push('悬疑罪案');
  if (!draft.visualStyle) {
    push('港风复古胶片');
    push('赛博霓虹黑色电影');
  }
  if (!draft.aspectRatio) {
    push('竖屏 9:16 抖音');
    push('横屏 16:9 B站');
  }
  if (draft.targetEpisodes === undefined) push('先定 12 集');
  const fallbackPool = [
    draft.visualStyle && draft.visualStyle !== 'retro-hongkong-film'
      ? '风格换成港风复古胶片'
      : '风格换成赛博霓虹黑色电影',
    draft.aspectRatio && draft.aspectRatio !== '9:16' ? '改成竖屏 9:16' : '改成横屏 16:9',
    draft.targetEpisodes !== undefined && draft.targetEpisodes !== 20
      ? '目标改成 20 集'
      : '目标改成 12 集',
    '再加一个反转设定',
  ];
  for (const item of fallbackPool) {
    if (suggestions.length >= 3) break;
    push(item);
  }
  if (suggestions.length < 2) push('保持现状，直接建项');
  return suggestions.slice(0, 3);
}

function buildLocalBrainstormReply(
  messages: BrainstormMessage[],
  base: NormalizedDraft,
  latestUser: string,
  draftHasContent: boolean,
): BrainstormProjectResponse {
  const draft: NormalizedDraft = { ...base };
  const recognized: string[] = [];
  const allUserMessages = messages.filter((item) => item.role === 'user').map((item) => item.content);
  const sources = draftHasContent ? (latestUser ? [latestUser] : []) : allUserMessages;
  let storyText = '';
  let explicitLogline = '';

  for (const source of sources) {
    const hints = extractHints(source);
    if (hints.title) {
      draft.title = hints.title;
      pushUnique(recognized, `剧名《${hints.title}》`);
    }
    if (hints.genre) {
      draft.genre = hints.genre;
      pushUnique(recognized, `题材「${hints.genre}」`);
    }
    if (hints.aspectRatio) {
      draft.aspectRatio = hints.aspectRatio;
      const label =
        ASPECT_RATIOS.find((item) => item.value === hints.aspectRatio)?.label ?? hints.aspectRatio;
      pushUnique(recognized, `画幅 ${label}`);
    }
    if (hints.visualStyle) {
      draft.visualStyle = hints.visualStyle;
      const label =
        VISUAL_STYLES.find((item) => item.value === hints.visualStyle)?.label ?? hints.visualStyle;
      pushUnique(recognized, `视觉风格「${label}」`);
    }
    if (hints.targetEpisodes !== undefined) {
      draft.targetEpisodes = hints.targetEpisodes;
      pushUnique(recognized, `目标 ${hints.targetEpisodes} 集`);
    }
    if (hints.logline) explicitLogline = hints.logline;
    if (hints.story) storyText = storyText ? `${storyText}\n${hints.story}` : hints.story;
  }

  if (explicitLogline) {
    draft.logline = explicitLogline;
    pushUnique(recognized, '一句话梗概');
  }

  if (storyText) {
    const additions = storyText
      .split('\n')
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && !draft.outlineSourceText.includes(item));
    if (additions.length > 0) {
      const appended = draft.outlineSourceText
        ? `${draft.outlineSourceText}\n${additions.join('\n')}`
        : additions.join('\n');
      draft.outlineSourceText = appended.slice(0, MAX_OUTLINE_SOURCE);
      pushUnique(recognized, '故事设定');
    }
    if (!draft.logline) {
      draft.logline = summarizeLogline(additions[0] ?? storyText);
    }
  }

  if (!draft.outlineSourceText && explicitLogline) {
    draft.outlineSourceText = explicitLogline.slice(0, MAX_OUTLINE_SOURCE);
  }

  const readyToCreate = isReadyToCreate(draft);
  const missing: string[] = [];
  if (!draft.title) missing.push('title');
  if (!draft.logline && !draft.outlineSourceText) missing.push('story');
  if (!draft.genre) missing.push('genre');
  if (!draft.visualStyle) missing.push('style');
  if (!draft.aspectRatio) missing.push('ratio');
  if (draft.targetEpisodes === undefined) missing.push('episodes');

  const replyParts: string[] = [];
  if (recognized.length > 0) {
    replyParts.push(`好，我已经把${recognized.join('、')}同步到右侧提案卡。`);
  } else {
    replyParts.push('收到。你可以继续用聊天补充设定，也可以直接修改右侧提案卡。');
  }
  if (missing.length > 0) {
    replyParts.push('还差的选项可以直接点下面的卡片，也可以继续用文字补充。');
  } else {
    replyParts.push('右侧提案已经齐了，确认无误后点「确认创建项目」即可；还想调整哪一项，继续告诉我就行。');
  }

  return {
    reply: replyParts.join('\n\n'),
    draft,
    readyToCreate,
    engine: 'local',
    suggestedQuestions: buildSuggestedQuestions(draft),
    actionCard: buildLocalBrainstormActionCard(draft),
  };
}

/* -------------------------------------------------------------------------- */
/* LLM branch                                                                  */
/* -------------------------------------------------------------------------- */

export function buildBrainstormSystemPrompt(
  draft: NormalizedDraft,
  settings?: ProviderSettings,
  turnCount = 0,
): string {
  const ratioGuide = ASPECT_RATIOS.map((item) => `- ${item.value}（${item.label}）`).join('\n');
  const styleGuide = VISUAL_STYLES.map((style) => `- ${style.value}（${style.label}）`).join('\n');
  const phaseInfo = inferBrainstormPhase(draft);
  const customOutlinePreference = settings?.agentPrompts?.outline_architect?.trim();
  const hasOutline = draft.outlineSourceText.trim().length > 0;
  const hasDraftStory = draft.logline.trim().length > 0 || hasOutline;
  const missingSpecs = Boolean(
    !draft.title ||
      !draft.genre ||
      !draft.aspectRatio ||
      !draft.visualStyle ||
      draft.targetEpisodes === undefined,
  );
  const stage = resolveScriptSkillStage({
    hasOutline,
    hasDraftStory,
    missingSpecs,
    turnCount,
  });

  const sections: string[] = [BRAINSTORM_SOUL, SHORT_DRAMA_CRAFT_GUIDE];

  // Layer 3: only a user-authored override is layered in. NEVER fall back to
  // DEFAULT_AGENT_PROMPTS.outline_architect (its outline JSON schema conflicts
  // with the brainstorm protocol below).
  if (customOutlinePreference) {
    sections.push(
      [
        '【用户自定义大纲架构师偏好（仅影响创意风格与构思深度，禁止改变输出 JSON 结构）】',
        customOutlinePreference,
      ].join('\n'),
    );
  }

  // Layer 4: current phase cue + ONLY the active progressive skill module +
  // outlineSourceText template + accumulation guard.
  sections.push(
    [
      `【当前构思阶段：${phaseInfo.label}（${phaseInfo.phase}，已定 ${phaseInfo.completedCount}/${phaseInfo.totalCount}）】`,
      `本轮聚焦：${phaseInfo.focus}`,
      SCRIPT_SKILL_MODULES[stage],
      OUTLINE_SOURCE_TEMPLATE_HINT,
      '【累积合并保护】保留用户当前提案卡与 outlineSourceText 的既有内容，只做增量补充、整理与去重；除非用户在最新消息里明确要求修改，否则不得删除或覆盖已有设定。',
    ].join('\n'),
  );

  // Layer 5: locked output protocol, always last and authoritative.
  sections.push(
    [
      '【锁定输出协议（最高优先级：若上方人设、方法论或用户偏好与本层冲突，一律以本层为准）】',
      '你只负责返回一个严格 JSON 对象（不要 markdown 代码块、不要前后解释、不要额外字段），结构固定为：',
      '{"reply":"给用户的自然中文回复","draft":{"title":"","logline":"","genre":"","aspectRatio":"9:16","visualStyle":"cyberpunk-neon-noir","targetEpisodes":10,"outlineSourceText":""},"readyToCreate":false,"suggestedQuestions":["...","..."],"actionCard":null}',
      '可选 actionCard 结构：{"title":"...","questions":[{"id":"...","label":"...","options":[{"value":"...","label":"...","description":"..."}]}],"allowNote":true}；不需要时返回 null。',
      '协议规则：',
      '1. draft 中各字段按需填写；未确定的文本字段返回空字符串 ""，不要编造用户未确认的关键设定。',
      `2. aspectRatio 只能取以下值之一：${ASPECT_RATIO_VALUES.join('、')}（含 3:4）。`,
      '合法画幅：',
      ratioGuide,
      '3. visualStyle 只能取以下值之一（含 cyberpunk-neon-noir）：',
      styleGuide,
      '4. targetEpisodes 为 1 到 120 的整数。',
      '5. outlineSourceText 用于沉淀聊天中聊出的核心故事设定，保持清晰简洁，保留用户给出的关键信息。',
      '6. readyToCreate 仅在剧名 title 与故事内容（logline 或 outlineSourceText）都不为空时为 true。',
      '7. suggestedQuestions 给出 2–3 个简短、自然、用户下一轮可以直接点击发送的中文建议。',
      '8. 需要用户选择方向、形式、画幅、风格或下一步动作时，优先附一张 actionCard（1–2 个问题，每个问题 2–3 个选项，带 label 与一行 description，可带 allowNote:true）；正文 reply 保持简短自然，不要在正文里重复抄写 A/B/C 选项。',
      '9. 只返回严格 JSON，禁止 Markdown、禁止代码块、禁止 JSON 之外的任何文字。',
      '',
      '【用户当前右侧提案卡 JSON 快照】',
      JSON.stringify(draft),
    ].join('\n'),
  );

  return sections.join('\n\n');
}

function parseLlmBrainstormReply(
  rawText: string,
  base: NormalizedDraft,
  localFallback: BrainstormProjectResponse,
): BrainstormProjectResponse | null {
  const parsed = extractJsonFromText(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const rawDraft = record.draft;
  if (!rawDraft || typeof rawDraft !== 'object' || Array.isArray(rawDraft)) return null;
  const draft = mergeDraft(base, rawDraft as Record<string, unknown>);
  const reply = textValue(record.reply, 4000) ?? localFallback.reply;
  const rawQuestions = Array.isArray(record.suggestedQuestions) ? record.suggestedQuestions : [];
  const questions = rawQuestions
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)
    .slice(0, 3);
  const actionCard = sanitizeActionCard(record.actionCard);
  return {
    reply,
    draft,
    readyToCreate: isReadyToCreate(draft),
    engine: 'llm',
    suggestedQuestions: questions.length > 0 ? questions : localFallback.suggestedQuestions,
    actionCard: actionCard ?? null,
  };
}

/**
 * Stateless multi-turn project brainstorming. Uses the configured LLM in hybrid
 * mode when available, and gracefully falls back to a local rule-based guide
 * when offline, unconfigured, or when the LLM call/parse fails.
 */
export async function brainstormProjectDraft(
  input: BrainstormProjectInput,
  settings: ProviderSettings,
): Promise<BrainstormProjectResponse> {
  const base = normalizeBaseDraft(input.draft);
  const messages = input.messages;
  const userMessages = messages.filter((item) => item.role === 'user');
  const latestUser = userMessages[userMessages.length - 1]?.content ?? '';
  const draftHasContent = Boolean(
    base.title ||
      base.logline ||
      base.genre ||
      base.aspectRatio ||
      base.visualStyle ||
      base.targetEpisodes !== undefined ||
      base.outlineSourceText,
  );
  const local = buildLocalBrainstormReply(messages, base, latestUser, draftHasContent);

  if (!(settings.mode === 'hybrid' && llmReady(settings))) {
    return local;
  }

  try {
    const history = messages
      .slice(-MAX_HISTORY_MESSAGES)
      .map((item) => ({ role: item.role, content: item.content }));
    const firstUser = userMessages[0]?.content ?? latestUser;
    const sessionId = firstUser
      ? `dramamesh-brainstorm-${createHash('sha256').update(firstUser).digest('hex').slice(0, 24)}`
      : undefined;
    const rawReply = await tryLlmChat(settings, {
      system: buildBrainstormSystemPrompt(base, settings, userMessages.length),
      user: latestUser,
      messages: history,
      temperature: 0.65,
      maxTokens: 8192,
      timeoutMs: 90000,
      ...(sessionId ? { sessionId } : {}),
    });
    if (!rawReply) {
      const reason = 'LLM 未返回内容，已回退本地引导';
      console.warn(`[brainstorm] ${reason}`);
      return { ...local, fallbackReason: reason };
    }
    const parsed = parseLlmBrainstormReply(rawReply, base, local);
    if (!parsed) {
      const preview = rawReply.replace(/\s+/g, ' ').trim().slice(0, 240);
      const reason = `LLM 返回内容无法解析为有效提案 JSON，已回退本地引导（开头：${preview}）`;
      console.warn(`[brainstorm] ${reason}`);
      return { ...local, fallbackReason: reason };
    }
    return parsed;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const reason = `LLM 调用失败，已回退本地引导：${detail}`;
    console.warn(`[brainstorm] ${reason}`);
    return { ...local, fallbackReason: reason };
  }
}
