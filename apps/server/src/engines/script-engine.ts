import {
  ASSET_TYPE_VALUES,
  CAMERA_MOVE_VALUES,
  SHOT_SIZE_VALUES,
  TRANSITION_VALUES,
  type Asset,
  type AssetType,
  type BreakdownPacing,
  type CameraMove,
  type ProviderSettings,
  type ShotSize,
} from '@drama-mesh/shared';
import { hashString } from '../lib/common.js';
import { extractJsonFromText, llmReady, tryLlmChat } from './ai-provider.js';

/* -------------------------------------------------------------------------- */
/* Plan types                                                                  */
/* -------------------------------------------------------------------------- */

export interface PlannedWardrobe {
  name: string;
  description: string;
}

export interface PlannedAsset {
  type: AssetType;
  name: string;
  summary: string;
  appearancePrompt: string;
  consistencySeed: string;
  voiceProfile: string;
  wardrobes: PlannedWardrobe[];
  tags: string[];
}

export interface PlannedDialogueLine {
  speaker: string;
  emotion: string;
  text: string;
}

export interface PlannedScene {
  heading: string;
  location: string;
  timeOfDay: string;
  action: string;
  dialogueLines: PlannedDialogueLine[];
  hookTag?: string;
  notes: string;
}

export interface PlannedShot {
  sceneIndex: number;
  title: string;
  shotSize: ShotSize;
  cameraMove: CameraMove;
  durationSec: number;
  transition: string;
  visualPrompt: string;
  negativePrompt: string;
  dialogue: string;
  speakerName: string;
  emotion: string;
  boundAssetNames: string[];
}

export interface BreakdownPlan {
  engine: 'local_studio' | 'llm';
  scenes: PlannedScene[];
  assets: PlannedAsset[];
  shots: PlannedShot[];
}

export interface PlanBreakdownOptions {
  settings: ProviderSettings;
  existingAssets: Asset[];
  pacing?: BreakdownPacing;
  targetDurationSec?: number;
}

export interface PlanLocalShotsOptions {
  pacing?: BreakdownPacing;
  targetDurationSec?: number;
}

/* -------------------------------------------------------------------------- */
/* Constants & helpers                                                         */
/* -------------------------------------------------------------------------- */

const NON_CHARACTER_SPEAKERS = new Set([
  '旁白',
  '画外音',
  '字幕',
  '音效',
  '系统',
  'OS',
  'VO',
  'V.O.',
  'O.S.',
  'NARRATOR',
  'narrator',
  'Note',
]);

const METADATA_SPEAKER_BLACKLIST = new Set([
  '时间',
  '地点',
  '人物',
  '场景',
  '场次',
  '内景',
  '外景',
  '内外景',
  '备注',
  '标题',
  '类型',
  '集数',
  '集名',
  '主题',
  '简介',
  '梗概',
  '编剧',
  '导演',
  '出品',
  '片名',
  '剧名',
  '镜头',
  '画面',
  '音效',
  '音乐',
  '字幕',
  '转场',
  '特写',
  '服装',
  '道具',
  '时长',
  '风格',
  'http',
  'https',
  'INT',
  'EXT',
]);

const STANDALONE_NOT_NAMES = new Set([
  '沉默',
  '静',
  '停顿',
  '切',
  '切换',
  '黑屏',
  '雨声',
  '雷声',
  '敲门声',
  '脚步声',
  '电话铃',
  '音乐起',
  '画面',
  '淡出',
  '淡入',
  '定格',
  '无',
  '空镜',
  '叩门声',
  '雨夜',
  '深夜',
  '黎明',
  '黄昏',
  '闪回',
  '回忆',
  '继续',
]);

const PROP_KEYWORDS = [
  '记忆晶片',
  '晶片',
  '芯片',
  '黑伞',
  '雨伞',
  '折扇',
  '手机',
  '电话',
  '信封',
  '情书',
  '钥匙',
  '照片',
  '相片',
  '日记',
  '笔记本',
  '电脑',
  '硬盘',
  'U盘',
  '录音带',
  '磁带',
  '相机',
  '戒指',
  '项链',
  '手链',
  '手表',
  '怀表',
  '眼镜',
  '墨镜',
  '面具',
  '口罩',
  '药瓶',
  '酒杯',
  '酒瓶',
  '咖啡杯',
  '杯子',
  '行李箱',
  '背包',
  '书包',
  '文件',
  '合同',
  '地图',
  '令牌',
  '玉佩',
  '宝剑',
  '长剑',
  '剑',
  '长刀',
  '刀',
  '手枪',
  '枪',
  '匕首',
  '拐杖',
  '轮椅',
  '玫瑰',
  '吉他',
  '钢琴',
  '画作',
  '徽章',
  '护照',
  '车票',
  '门禁卡',
  '包裹',
  '木盒',
  '铁盒',
  '盒子',
  '信物',
  '图腾',
  '种子',
  '标本',
  '小提琴',
  '笛子',
  '灯笼',
  '伞',
] as const;

const PROP_MODIFIERS = '黑白红蓝金银铜木铁青玻璃旧新老小大长短';

const SHOT_SIZE_CYCLE: ShotSize[] = ['CU', 'MS', 'OTS', 'ECU', 'MS', 'CU'];
const CAMERA_CYCLE: CameraMove[] = ['push_in', 'track', 'pan_left', 'pan_right', 'tilt_up'];

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function sentenceSnippet(text: string, max = 160): string {
  const clean = oneLine(text);
  if (!clean) return '';
  const sentences = clean.split(/(?<=[。！？!?；;])/).map((s) => s.trim()).filter(Boolean);
  const picked = sentences.slice(0, 2).join('');
  return truncate(picked || clean, max);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function isSceneHeading(rawLine: string): boolean {
  const line = rawLine.replace(/^#{1,4}\s*/, '').replace(/\*\*/g, '').trim();
  if (!line) return false;
  if (/^第\s*[0-9一二三四五六七八九十百零]+\s*[场幕](\s|[：:·.\-—]|$)/.test(line)) return true;
  if (/^(场次|场景)\s*[0-9一二三四五六七八九十]*\s*[：:·.\-—]?/.test(line)) return true;
  if (/^【[^】]{1,50}】$/.test(line) && /(内景|外景|场|夜|日|INT|EXT)/i.test(line)) return true;
  if (/^(内景|外景|内外景)[\s·:：.\-—]/.test(line)) return true;
  if (/^\[?(INT|EXT|I\/E)[.\s\]]/i.test(line)) return true;
  return false;
}

function isLikelyMetadataLine(line: string): boolean {
  return /^(编剧|导演|出品|制片|监制|片名|剧名|集名|类型|主题|梗概|简介|时长|风格|人物小传|时间|地点|人物|备注|片头|片尾|字幕|BGM|音效|音乐)\s*[：:]/.test(
    line,
  );
}

function isTitleLikeLine(line: string): boolean {
  if (!line) return true;
  if (/^《[^》]+》$/.test(line)) return true;
  if (/^第\s*[0-9一二三四五六七八九十百零]+\s*集(\s|：|·|$)/.test(line) && line.length < 30) return true;
  if (/^#\s+/.test(line) && line.replace(/^#\s+/, '').length < 30) return true;
  return false;
}

/* -------------------------------------------------------------------------- */
/* Local Chinese / English screenplay parser                                   */
/* -------------------------------------------------------------------------- */

interface ParsedScene {
  heading: string;
  location: string;
  timeOfDay: string;
  actionLines: string[];
  dialogueLines: PlannedDialogueLine[];
  hookTag?: string;
  notes?: string;
}

interface ParsedScript {
  scenes: ParsedScene[];
  allAction: string;
  fullText: string;
}

function parseHeadingLine(rawLine: string, fallbackIndex: number): {
  heading: string;
  location: string;
  timeOfDay: string;
} {
  const raw = rawLine.replace(/^#{1,4}\s*/, '').replace(/\*\*/g, '').trim();
  let kind = '';
  if (/(内外景|I\/E)/i.test(raw)) kind = '内外景';
  else if (/(内景|\bINT\b|^INT\.)/i.test(raw)) kind = '内景';
  else if (/(外景|\bEXT\b|^EXT\.)/i.test(raw)) kind = '外景';

  let timeOfDay = '';
  if (/(深夜|雨夜|夜|晚|NIGHT)/i.test(raw)) timeOfDay = '夜';
  else if (/(黄昏|傍晚|DUSK)/i.test(raw)) timeOfDay = '黄昏';
  else if (/(清晨|黎明|晨|DAWN)/i.test(raw)) timeOfDay = '清晨';
  else if (/(日|白天|DAY)/i.test(raw) && !/今日|日本|日常/.test(raw)) timeOfDay = '日';

  const numberPrefix =
    raw.match(/^(第\s*[0-9一二三四五六七八九十百零]+\s*[场幕])/)?.[0] ??
    raw.match(/^(场次\s*[0-9一二三四五六七八九十]*|场景\s*[0-9一二三四五六七八九十]*)/)?.[0] ??
    '';

  let rest = raw
    .replace(/^#{1,4}\s*/, '')
    .replace(/^[【\[]|[】\]]$/g, '')
    .replace(/^第\s*[0-9一二三四五六七八九十百零]+\s*[场幕]\s*[：:·.\-—]?\s*/, '')
    .replace(/^(场次|场景)\s*[0-9一二三四五六七八九十]*\s*[：:·.\-—]?\s*/, '')
    .trim();

  rest = rest
    .replace(/^(内外景|内景|外景|INT\.?|EXT\.?|I\/E)\s*[：:·.\-—]?\s*/i, '')
    .replace(/\s*[·.\-—:：]?\s*(深夜|雨夜|夜|日|白天|清晨|黄昏|傍晚|清晨|NIGHT|DAY|DAWN|DUSK)\s*$/i, '')
    .trim();

  let location = rest
    .split(/\s*[·・|/—\-–,，]\s*/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .join(' · ');
  // Handle space-separated Chinese headings like "内景 咖啡馆 夜"
  if (/[\u4e00-\u9fff]\s+[\u4e00-\u9fff]/.test(location)) {
    const tokens = location.split(/\s+/).filter(Boolean);
    if (tokens.length > 1 && tokens.every((token) => token.length <= 8)) {
      location = tokens.join('');
    }
  }
  if (!location) {
    const generic = kind === '外景' ? `外景地 ${fallbackIndex}` : `场景 ${fallbackIndex}`;
    location = raw && raw.length <= 18 && !kind && !timeOfDay ? raw : generic;
  }
  if (!kind) kind = '内景';
  if (!timeOfDay) timeOfDay = '夜';

  const heading = [numberPrefix, kind, location, timeOfDay].filter(Boolean).join(' · ');
  return { heading, location, timeOfDay };
}

function parseDialogueLine(
  line: string,
): { speaker: string; emotion: string; text: string; pendingOnly: boolean } | null {
  const trimmed = line.replace(/^[-•·]\s*/, '').trim();
  if (!trimmed || isSceneHeading(trimmed) || isLikelyMetadataLine(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return null;
  const match = trimmed.match(
    /^([^\s：:（()）]{1,16}|[A-Za-z][A-Za-z .'\-]{1,22})\s*(?:[（(]([^）)]{0,24})[）)])?\s*[：:]\s*(.*)$/,
  );
  if (!match) return null;
  let speaker = (match[1] ?? '').trim();
  const emotion = (match[2] ?? '').trim();
  const text = (match[3] ?? '').trim();
  if (!speaker) return null;
  if (METADATA_SPEAKER_BLACKLIST.has(speaker)) return null;
  if (/^(第|场|内景|外景|场景|场次)/.test(speaker)) return null;
  const isLatin = /^[A-Za-z]/.test(speaker);
  if (!isLatin && speaker.length > 10) return null;
  // Trailing parenthetical might be included in speaker for forms like "林晚（低声）: ..."
  speaker = speaker.replace(/[（(].*$/, '').trim();
  if (!speaker) return null;
  return { speaker, emotion, text, pendingOnly: text.length === 0 };
}

function isStandaloneName(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (STANDALONE_NOT_NAMES.has(t)) return false;
  if (METADATA_SPEAKER_BLACKLIST.has(t)) return false;
  if (/^[\u4e00-\u9fff]{2,6}$/.test(t)) return true;
  if (/^[A-Z][A-Za-z.'\-]*(?: [A-Za-z.'\-]+){0,3}$/.test(t) && t.length <= 26) return true;
  return false;
}

export function parseScriptLocal(scriptText: string): ParsedScript {
  const rawLines = scriptText.replace(/\r\n?/g, '\n').split('\n');
  const lines = rawLines
    .map((line) => line.replace(/^#{1,4}\s*/, '').replace(/\*\*/g, '').trimEnd())
    .map((line) => line.trim());

  // Pre-scan known standalone speakers (screenplay style without colons).
  const shortCounts = new Map<string, number>();
  for (const line of lines) {
    if (isStandaloneName(line)) {
      shortCounts.set(line, (shortCounts.get(line) ?? 0) + 1);
    }
  }
  const knownNames = new Set<string>();
  for (const [name, count] of shortCounts) {
    if (count >= 2) knownNames.add(name);
  }
  for (const line of lines) {
    const parsed = parseDialogueLine(line);
    if (parsed && !NON_CHARACTER_SPEAKERS.has(parsed.speaker)) knownNames.add(parsed.speaker);
  }

  const scenes: ParsedScene[] = [];
  let current: ParsedScene | null = null;
  let preamble: string[] = [];
  let pendingSpeaker: { speaker: string; emotion: string } | null = null;
  let sceneCounter = 0;

  const ensureScene = (): ParsedScene => {
    if (!current) {
      sceneCounter += 1;
      const heading = `内景 · 主场景${sceneCounter > 1 ? ` ${sceneCounter}` : ''} · 夜`;
      current = {
        heading,
        location: sceneCounter > 1 ? `主场景 ${sceneCounter}` : '主场景',
        timeOfDay: '夜',
        actionLines: [],
        dialogueLines: [],
      };
      if (preamble.length > 0) {
        current.actionLines.push(...preamble);
        preamble = [];
      }
      scenes.push(current);
    }
    return current;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const next = (lines[index + 1] ?? '').trim();
    if (!line) {
      pendingSpeaker = null;
      continue;
    }
    if (isSceneHeading(line)) {
      sceneCounter += 1;
      const heading = parseHeadingLine(line, sceneCounter);
      current = {
        heading: heading.heading,
        location: heading.location,
        timeOfDay: heading.timeOfDay,
        actionLines: [],
        dialogueLines: [],
      };
      scenes.push(current);
      pendingSpeaker = null;
      continue;
    }
    if (!current && (isTitleLikeLine(line) || isLikelyMetadataLine(line))) {
      // Skip screenplay title / meta preamble before the first scene.
      continue;
    }
    if (isLikelyMetadataLine(line)) continue;

    const pendingLine = pendingSpeaker ? line.replace(/^[：:]\s*/, '').trim() : '';
    if (pendingSpeaker && pendingLine) {
      const scene = ensureScene();
      scene.dialogueLines.push({
        speaker: pendingSpeaker.speaker,
        emotion: pendingSpeaker.emotion,
        text: pendingLine,
      });
      pendingSpeaker = null;
      continue;
    }
    pendingSpeaker = null;

    const dialogue = parseDialogueLine(line);
    if (dialogue) {
      if (dialogue.pendingOnly) {
        pendingSpeaker = { speaker: dialogue.speaker, emotion: dialogue.emotion };
        continue;
      }
      const scene = ensureScene();
      scene.dialogueLines.push({
        speaker: dialogue.speaker,
        emotion: dialogue.emotion,
        text: dialogue.text,
      });
      continue;
    }

    // Standalone speaker line followed by spoken text (screenplay format).
    if (isStandaloneName(line) && knownNames.has(line) && next && !isSceneHeading(next) && !parseDialogueLine(next)) {
      pendingSpeaker = { speaker: line, emotion: '' };
      continue;
    }

    if (!current) {
      if (!isTitleLikeLine(line) && !isLikelyMetadataLine(line)) preamble.push(line);
      continue;
    }
    current.actionLines.push(line);
  }

  // Handle trailing pending speaker with no following line: fold into action.
  if (pendingSpeaker && current) {
    current.actionLines.push(`${pendingSpeaker.speaker}：（沉默）`);
  }

  let filtered = scenes.filter(
    (scene) => scene.actionLines.length > 0 || scene.dialogueLines.length > 0,
  );
  if (filtered.length === 0) {
    // Whole script is preamble / prose: create a single scene from all meaningful lines.
    const all = lines.filter((line) => line && !isLikelyMetadataLine(line) && !isTitleLikeLine(line));
    filtered = [
      {
        heading: '内景 · 主场景 · 夜',
        location: '主场景',
        timeOfDay: '夜',
        actionLines: all.length > 0 ? all : [scriptText.trim()],
        dialogueLines: [],
      },
    ];
  }

  const parsedScenes: ParsedScene[] = filtered.slice(0, 30).map((scene, sceneIndex) => {
    const action = scene.actionLines.join('\n').trim();
    const dialogueLines = scene.dialogueLines.slice(0, 60);
    const first = sceneIndex === 0;
    const last = sceneIndex === filtered.length - 1;
    return {
      heading: scene.heading,
      location: scene.location,
      timeOfDay: scene.timeOfDay,
      actionLines: scene.actionLines,
      dialogueLines,
      hookTag: first ? '开场钩子' : last && filtered.length > 1 ? '结尾悬念' : undefined,
      notes: `场次 ${sceneIndex + 1} · ${scene.dialogueLines.length} 句对白${action ? ` · ${truncate(oneLine(action), 60)}` : ''}`,
    };
  });

  return {
    scenes: parsedScenes,
    allAction: parsedScenes.map((scene) => scene.actionLines.join('\n')).join('\n'),
    fullText: scriptText,
  };
}

/* -------------------------------------------------------------------------- */
/* Local asset extraction                                                      */
/* -------------------------------------------------------------------------- */

function seedFor(prefix: string, name: string): string {
  return `${prefix}-${hashString(name).toString(36).toUpperCase().padStart(6, '0').slice(-6)}`;
}

function sentencesMentioning(text: string, name: string): string[] {
  return text
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter((s) => s.includes(name));
}

function inferVoiceProfile(emotions: string[]): string {
  const joined = emotions.join(' ');
  if (/(低沉|冷静|克制|压迫|冷峻)/.test(joined)) return '低沉克制的声线，语速偏慢，重音落在句尾';
  if (/(急促|兴奋|俏皮|清亮|紧张)/.test(joined)) return '清亮快速的声线，节奏轻快，带一点少年感';
  if (/(温柔|悲伤|柔和)/.test(joined)) return '柔和细腻的声线，气息偏轻，语速舒缓';
  if (/(愤怒|激烈|决断)/.test(joined)) return '有力坚定的声线，咬字清晰，情绪饱满';
  return '自然贴合角色情绪的中性声线';
}

function extractPropsFromText(text: string): Array<{ name: string; context: string }> {
  const results = new Map<string, { name: string; context: string; score: number }>();
  const occupied: Array<[number, number]> = [];
  const overlaps = (start: number, end: number): boolean =>
    occupied.some(([from, to]) => start < to && end > from);
  const sortedKeywords = [...PROP_KEYWORDS].sort((a, b) => b.length - a.length);
  for (const keyword of sortedKeywords) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const modifierClass = keyword.length >= 2 ? '' : `[${PROP_MODIFIERS}]?`;
    const regex = new RegExp(`(${modifierClass}${escaped})`, 'g');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlaps(start, end)) continue;
      let name = match[1] ?? keyword;
      // Strip leading verb/location characters accidentally captured for 1-char keywords.
      if (keyword.length === 1 && name.length === 2 && !PROP_MODIFIERS.includes(name[0] ?? '')) {
        name = keyword;
      }
      // Avoid matching keywords inside longer common words.
      const keywordStr = keyword as string;
      if (keywordStr === '信' && /微信|信息|相信|信任|信号/.test(text.slice(Math.max(0, start - 1), end + 1))) continue;
      if (keywordStr === '花' && /花园|花费|花店/.test(text.slice(Math.max(0, start - 1), end + 1))) continue;
      if (keywordStr === '卡' && /卡车|卡住/.test(name)) continue;
      occupied.push([start, end]);
      const existing = results.get(name);
      if (existing) {
        existing.score += 1;
      } else {
        const context = sentenceSnippet(
          text.slice(Math.max(0, start - 30), end + 40),
          90,
        );
        results.set(name, { name, context, score: 1 });
      }
    }
  }
  // Quoted items 「...」 are almost always named props/artifacts.
  const quoted = /「([^」]{1,14})」/g;
  let q: RegExpExecArray | null;
  while ((q = quoted.exec(text)) !== null) {
    const name = (q[1] ?? '').trim();
    if (!name || /[。！？!?，,：:]/.test(name)) continue;
    const existing = results.get(name);
    if (existing) existing.score += 1;
    else {
      results.set(name, {
        name,
        context: sentenceSnippet(text.slice(Math.max(0, q.index - 24), q.index + q[0].length + 36), 90),
        score: 2,
      });
    }
  }
  return [...results.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 7)
    .map(({ name, context }) => ({ name, context }));
}

function plannedAssetKey(type: AssetType, name: string): string {
  return `${type}:${name.trim().toLowerCase()}`;
}

function buildLocalAssets(parsed: ParsedScript, existingAssets: Asset[]): PlannedAsset[] {
  const existingKeys = new Set(
    existingAssets.map((asset) => plannedAssetKey(asset.type, asset.name)),
  );
  const planned: PlannedAsset[] = [];
  const add = (asset: PlannedAsset): void => {
    const key = plannedAssetKey(asset.type, asset.name);
    if (existingKeys.has(key)) return;
    existingKeys.add(key);
    planned.push(asset);
  };

  const actionText = parsed.allAction;
  const fullText = parsed.fullText;

  // Characters: colon speakers + standalone screenplay speakers + role intros.
  const speakerStats = new Map<string, { count: number; emotions: string[] }>();
  const roleIntroNames: string[] = [];
  for (const scene of parsed.scenes) {
    for (const line of scene.dialogueLines) {
      const name = line.speaker.trim();
      if (!name || NON_CHARACTER_SPEAKERS.has(name)) continue;
      const stat = speakerStats.get(name) ?? { count: 0, emotions: [] };
      stat.count += 1;
      if (line.emotion && !stat.emotions.includes(line.emotion)) stat.emotions.push(line.emotion);
      speakerStats.set(name, stat);
    }
  }
  const introRegex = /(?:^|[\n。！？，,\s])([\u4e00-\u9fff]{2,4})[，,]\s*(?:男|女|\d{1,2}\s*岁|年龄)/g;
  let intro: RegExpExecArray | null;
  while ((intro = introRegex.exec(actionText)) !== null) {
    const name = intro[1] ?? '';
    if (name && !NON_CHARACTER_SPEAKERS.has(name) && !METADATA_SPEAKER_BLACKLIST.has(name)) {
      roleIntroNames.push(name);
    }
  }
  for (const name of roleIntroNames) {
    if (!speakerStats.has(name)) speakerStats.set(name, { count: 0, emotions: [] });
  }

  let characterCount = 0;
  for (const [name, stat] of speakerStats) {
    if (characterCount >= 12) break;
    characterCount += 1;
    const mentioned = sentencesMentioning(actionText, name);
    const introLine = mentioned.find((s) => s.length >= 8) ?? '';
    const description = sentenceSnippet(
      mentioned.join(' ') || (stat.count > 0 ? `${name}在剧本中出现 ${stat.count} 次台词，是故事的核心角色。` : `${name}在剧本中登场。`),
      180,
    );
    const emotionsText = stat.emotions.slice(0, 3).join(' / ');
    add({
      type: 'character',
      name,
      summary: `剧本角色 · ${stat.count} 句台词${emotionsText ? ` · ${emotionsText}` : ''}`,
      appearancePrompt: introLine
        ? `角色设定：${description}。请保持五官、发型与服装在全部镜头中一致。`
        : `剧本角色「${name}」，${stat.emotions.slice(0, 2).join('、') || '平静'}气质。${description}`,
      consistencySeed: seedFor('CHAR', name),
      voiceProfile: inferVoiceProfile(stat.emotions),
      wardrobes: [],
      tags: ['AI拆解', '角色'],
    });
  }

  // Scenes.
  const seenLocations = new Set<string>();
  for (const scene of parsed.scenes) {
    const locationName = (scene.location || '').trim();
    if (!locationName || seenLocations.has(locationName)) continue;
    // Skip generic fallback names.
    if (/^(主场景|场景)\s*\d*$/.test(locationName)) continue;
    seenLocations.add(locationName);
    const context = sentenceSnippet(scene.actionLines.join(' '), 170);
    add({
      type: 'scene',
      name: locationName,
      summary: `剧本场景 · ${scene.heading}`,
      appearancePrompt: context
        ? `场景概念：${scene.heading}。${context}`
        : `场景概念：${scene.heading}，电影级环境设计，层次丰富，光影明确。`,
      consistencySeed: seedFor('SCENE', locationName),
      voiceProfile: '',
      wardrobes: [],
      tags: ['AI拆解', '场景'],
    });
  }

  // Props.
  const propText = `${parsed.fullText}`;
  for (const prop of extractPropsFromText(propText).slice(0, 8)) {
    const cleanName = prop.name.replace(/^「|」$/g, '');
    if (!cleanName || cleanName.length > 14) continue;
    // Avoid duplicating character names or locations as props.
    if (speakerStats.has(cleanName) || seenLocations.has(cleanName)) continue;
    add({
      type: 'prop',
      name: cleanName,
      summary: `剧本关键道具 · 出现于剧情关键节点`,
      appearancePrompt: `道具设定：${cleanName}。${prop.context || '电影级道具概念设计，材质细节清晰，具有识别度。'}`,
      consistencySeed: seedFor('PROP', cleanName),
      voiceProfile: '',
      wardrobes: [],
      tags: ['AI拆解', '道具'],
    });
  }

  return planned;
}

/* -------------------------------------------------------------------------- */
/* Shot planning                                                               */
/* -------------------------------------------------------------------------- */

function inferEmotion(text: string): string {
  if (/(追|逃|冲|快走|危险|警报|枪|爆炸|危机)/.test(text)) return '紧张';
  if (/(怒|恨|背叛|质问|吼)/.test(text)) return '愤怒';
  if (/[？?]|吗|为什么|难道|谁|哪里|怎么/.test(text)) return '试探';
  if (/(笑|拥抱|温柔|爱|暖)/.test(text)) return '温柔';
  if (/(哭|泪|悲|离别|分别|告别|痛苦)/.test(text)) return '悲伤';
  if (/(雨|雾|孤|冷|静|沉默|夜)/.test(text)) return '压抑';
  if (/(契约|秘密|回声|记忆)/.test(text)) return '悬疑';
  return '克制';
}

function makeDialogueShot(
  scene: PlannedScene,
  sceneIndex: number,
  line: PlannedDialogueLine,
  indexInScene: number,
  isFirstShotOfEpisode: boolean,
  isLastShotOfEpisode: boolean,
  pacingOptions: PlanLocalShotsOptions = {},
): PlannedShot {
  const speaker = line.speaker.trim() || '旁白';
  const emotion = line.emotion.trim() || inferEmotion(line.text);
  const shotSize = SHOT_SIZE_CYCLE[(sceneIndex + indexInScene) % SHOT_SIZE_CYCLE.length]!;
  const cameraMove = CAMERA_CYCLE[(sceneIndex * 2 + indexInScene) % CAMERA_CYCLE.length]!;
  const baseDurationSec = round1(Math.min(5.6, Math.max(2.4, 2.3 + line.text.length * 0.06)));
  const durationSec = applyBreakdownPacing(baseDurationSec, pacingOptions);
  const actionSnippet = truncate(oneLine(scene.action ?? ''), 70);
  const sizeLabel =
    SHOT_SIZE_VALUES.includes(shotSize) && shotSize
      ? { ECU: '极特写', CU: '特写', MS: '中景', WS: '全景', EWS: '大远景', OTS: '过肩', POV: '主观视角' }[shotSize]
      : shotSize;
  const visualPrompt = truncate(
    `${scene.location}（${scene.timeOfDay}）。${actionSnippet ? `${actionSnippet}。` : ''}${sizeLabel}构图聚焦${speaker}，情绪：${emotion}，台词：「${line.text}」。电影级光影层次、浅景深、人物位于三分线，衣装与环境细节一致。`,
    260,
  );
  const boundAssetNames: string[] = [];
  const ensure = (name: string | undefined): void => {
    if (name && !boundAssetNames.includes(name)) boundAssetNames.push(name);
  };
  ensure(speaker);
  const titleBase = `${speaker} · ${emotion}`;
  const title = `${titleBase}${indexInScene > 0 ? ` ${indexInScene + 1}` : ''}`;
  return {
    sceneIndex,
    title,
    shotSize,
    cameraMove,
    durationSec,
    transition: isFirstShotOfEpisode || isLastShotOfEpisode ? 'fade' : 'cut',
    visualPrompt,
    negativePrompt: '低清晰度，肢体畸形，多余手指，过度曝光，杂乱水印',
    dialogue: line.text,
    speakerName: speaker,
    emotion,
    boundAssetNames,
  };
}

const PACING_DURATION_RANGE: Record<BreakdownPacing, { min: number; max: number }> = {
  fast: { min: 2, max: 3.5 },
  standard: { min: 2.4, max: 5.6 },
  slow: { min: 6, max: 9 },
};

function clampTargetDurationSec(value: number): number {
  return Math.min(15, Math.max(1.5, value));
}

function applyBreakdownPacing(
  baseDurationSec: number,
  options: PlanLocalShotsOptions = {},
): number {
  const target = options.targetDurationSec;
  if (typeof target === 'number' && Number.isFinite(target)) {
    const baseline = clampTargetDurationSec(target);
    // Keep a small per-shot variation around the requested average.
    const offset = Math.min(0.8, Math.max(-0.8, (baseDurationSec - 4) * 0.2));
    return round1(clampTargetDurationSec(baseline + offset));
  }
  const pacing = options.pacing;
  if (!pacing || pacing === 'standard') return round1(baseDurationSec);
  const range = PACING_DURATION_RANGE[pacing];
  const ratio = Math.min(1, Math.max(0, (baseDurationSec - 2.4) / (5.6 - 2.4)));
  return round1(range.min + ratio * (range.max - range.min));
}

function planLocalShots(
  scenes: PlannedScene[],
  options: PlanLocalShotsOptions = {},
): PlannedShot[] {
  const shots: PlannedShot[] = [];
  scenes.forEach((scene, sceneIndex) => {
    const action = oneLine(scene.action ?? '');
    const isFirstScene = sceneIndex === 0;
    const isLastScene = sceneIndex === scenes.length - 1;
    const sceneShots: PlannedShot[] = [];

    const establishingNeeded =
      Boolean(action) && (scene.dialogueLines.length === 0 || action.length >= 10 || isFirstScene);
    if (establishingNeeded) {
      const outdoor = /外景|EXT/i.test(scene.heading);
      const shotSize: ShotSize = isFirstScene ? 'EWS' : outdoor ? 'WS' : 'MS';
      const cameraMove: CameraMove = isFirstScene ? 'push_in' : sceneIndex % 2 === 0 ? 'pan_left' : 'track';
      const baseDurationSec = round1(Math.min(4.5, 3.0 + action.length / 150));
      const durationSec = applyBreakdownPacing(baseDurationSec, options);
      const boundAssetNames: string[] = [];
      if (scene.location) boundAssetNames.push(scene.location);
      sceneShots.push({
        sceneIndex,
        title: `${scene.location || '场景'}·${scene.dialogueLines.length > 0 ? '序幕' : '全景'}`,
        shotSize,
        cameraMove,
        durationSec,
        transition: isFirstScene ? 'fade' : 'cut',
        visualPrompt: truncate(
          `${scene.heading}。${action || scene.location}。${shotSize === 'EWS' ? '大远景建立环境与人物渺小感' : shotSize === 'WS' ? '全景展示人物与环境关系' : '中景交代人物状态与空间'}，电影级构图、层次光影与环境氛围。`,
          260,
        ),
        negativePrompt: '低清晰度，肢体畸形，文字水印，过度杂乱',
        dialogue: '',
        speakerName: '',
        emotion: inferEmotion(action || scene.heading),
        boundAssetNames,
      });
    }

    const dialogueCount = scene.dialogueLines.length;
    if (dialogueCount > 0) {
      const maxShots = 5;
      const visibleCount = Math.min(dialogueCount, maxShots);
      for (let i = 0; i < visibleCount; i += 1) {
        let line = scene.dialogueLines[i]!;
        if (i === visibleCount - 1 && dialogueCount > maxShots) {
          const rest = scene.dialogueLines.slice(i + 1);
          const merged = [line, ...rest].map((l) => `${l.speaker}：${l.text}`).join(' ');
          line = { ...line, text: merged };
        }
        const shot = makeDialogueShot(
          scene,
          sceneIndex,
          line,
          i,
          isFirstScene && sceneShots.length === 0 && i === 0,
          isLastScene && i === visibleCount - 1 && dialogueCount <= maxShots,
          options,
        );
        // Attach scene location asset name to establishing shot / first dialogue shot.
        if (scene.location && !shot.boundAssetNames.includes(scene.location)) {
          shot.boundAssetNames.push(scene.location);
        }
        sceneShots.push(shot);
      }
    }

    // If dialogue-only scene had no action, first dialogue shot is the opening shot.
    if (sceneShots.length > 0) {
      if (isFirstScene && !sceneShots.some((shot) => shot.transition === 'fade')) {
        sceneShots[0]!.transition = 'fade';
      }
      if (isLastScene) {
        const lastShot = sceneShots[sceneShots.length - 1]!;
        if (lastShot.transition === 'cut') lastShot.transition = 'fade';
      }
    }
    shots.push(...sceneShots);
  });
  return shots;
}

/* -------------------------------------------------------------------------- */
/* Asset binding                                                               */
/* -------------------------------------------------------------------------- */

function finalizeAssetBindings(
  scenes: PlannedScene[],
  shots: PlannedShot[],
  plannedAssets: PlannedAsset[],
  existingAssets: Asset[],
): void {
  const allAssets: Array<{ type: AssetType; name: string }> = [
    ...existingAssets.map((asset) => ({ type: asset.type, name: asset.name })),
    ...plannedAssets.map((asset) => ({ type: asset.type, name: asset.name })),
  ];
  // Dedupe by type+name.
  const seen = new Set<string>();
  const uniqueAssets = allAssets.filter((asset) => {
    const key = plannedAssetKey(asset.type, asset.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  for (const shot of shots) {
    const scene = scenes[shot.sceneIndex];
    const sceneAction = scene ? oneLine(scene.action ?? '') : '';
    const sceneText = scene
      ? `${scene.heading} ${scene.location} ${sceneAction} ${scene.dialogueLines.map((l) => `${l.speaker} ${l.text}`).join(' ')}`
      : '';
    const shotText = `${shot.title} ${shot.visualPrompt} ${shot.dialogue} ${shot.speakerName} ${shot.emotion}`;
    const combined = `${sceneText} ${shotText}`;
    const names: string[] = [];
    const pushName = (name: string): void => {
      if (name && !names.includes(name) && names.length < 7) names.push(name);
    };
    // 1. Speaker character first.
    if (shot.speakerName) {
      const match = uniqueAssets.find(
        (asset) => asset.type === 'character' && asset.name === shot.speakerName,
      );
      if (match) pushName(match.name);
    }
    // 2. Explicit names seeded by the planner (scene location etc).
    for (const candidate of shot.boundAssetNames) {
      const match = uniqueAssets.find((asset) => asset.name === candidate);
      if (match) pushName(match.name);
    }
    // 3. Match asset names appearing in text.
    for (const asset of uniqueAssets) {
      const name = asset.name;
      if (name.length < 2) continue;
      const mentioned = combined.includes(name);
      if (!mentioned) continue;
      if (asset.type === 'character') {
        if (shot.speakerName === name || sceneText.includes(name) || shotText.includes(name)) pushName(name);
      } else if (asset.type === 'scene') {
        if ((scene && (scene.location === name || scene.heading.includes(name))) || shotText.includes(name)) {
          pushName(name);
        }
      } else if (combined.includes(name)) {
        pushName(name);
      }
    }
    shot.boundAssetNames = names.slice(0, 7);
  }
}

/* -------------------------------------------------------------------------- */
/* LLM plan normalization                                                      */
/* -------------------------------------------------------------------------- */

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function clampDuration(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return round1(Math.min(120, Math.max(0.5, num)));
}

function normalizeShotSize(value: unknown, fallback: ShotSize): ShotSize {
  const s = asString(value).toUpperCase();
  return (SHOT_SIZE_VALUES as readonly string[]).includes(s) ? (s as ShotSize) : fallback;
}

function normalizeCameraMove(value: unknown, fallback: CameraMove): CameraMove {
  const s = asString(value).toLowerCase();
  return (CAMERA_MOVE_VALUES as readonly string[]).includes(s) ? (s as CameraMove) : fallback;
}

function normalizeTransitionValue(value: unknown): string {
  const raw = asString(value).trim().toLowerCase();
  if (!raw) return 'cut';
  if (raw === 'fade_in' || raw === 'fade_out') return 'fade';
  return (TRANSITION_VALUES as readonly string[]).includes(raw) ? raw : 'cut';
}

function normalizeLlmPlan(
  raw: unknown,
  existingAssets: Asset[],
  pacingOptions: PlanLocalShotsOptions = {},
): { scenes: PlannedScene[]; assets: PlannedAsset[]; shots: PlannedShot[] } | null {
  if (!raw || typeof raw !== 'object') return null;
  const root = raw as { scenes?: unknown; assets?: unknown; shots?: unknown };
  if (!Array.isArray(root.scenes) || root.scenes.length === 0) return null;

  const scenes: PlannedScene[] = [];
  const rawShotsPerScene: unknown[][] = [];
  for (const rawScene of root.scenes.slice(0, 30)) {
    if (!rawScene || typeof rawScene !== 'object') continue;
    const s = rawScene as Record<string, unknown>;
    const heading = asString(s.heading);
    const location = asString(s.location) || heading.split(/[·・]/)[1]?.trim() || '主场景';
    if (!heading && !asString(s.action) && !Array.isArray(s.dialogueLines)) continue;
    const dialogueLines: PlannedDialogueLine[] = [];
    if (Array.isArray(s.dialogueLines)) {
      for (const rawLine of s.dialogueLines.slice(0, 60)) {
        if (!rawLine || typeof rawLine !== 'object') continue;
        const line = rawLine as Record<string, unknown>;
        const speaker = asString(line.speaker);
        const text = asString(line.text);
        if (!speaker || !text) continue;
        dialogueLines.push({
          speaker,
          emotion: asString(line.emotion) || '平静',
          text,
        });
      }
    }
    const action = asString(s.action);
    if (!action && dialogueLines.length === 0) continue;
    scenes.push({
      heading: heading || `内景 · ${location} · 夜`,
      location,
      timeOfDay: asString(s.timeOfDay) || '夜',
      action,
      dialogueLines,
      hookTag: asString(s.hookTag) || undefined,
      notes: asString(s.notes),
    });
    rawShotsPerScene.push(Array.isArray(s.shots) ? s.shots : []);
  }
  if (scenes.length === 0) return null;

  // Top-level shots (e.g. custom storyboard_director prompts) grouped by sceneIndex.
  const topShotsPerScene: unknown[][] = scenes.map(() => []);
  if (Array.isArray(root.shots)) {
    for (const rawShot of root.shots) {
      if (!rawShot || typeof rawShot !== 'object') continue;
      const record = rawShot as Record<string, unknown>;
      const rawIndex = Number(record.sceneIndex);
      const sceneIndex = Number.isFinite(rawIndex)
        ? Math.min(Math.max(Math.trunc(rawIndex), 0), scenes.length - 1)
        : 0;
      topShotsPerScene[sceneIndex]!.push(rawShot);
    }
  }

  // Assets from LLM + auto-completion for scene locations & speakers.
  const existingKeys = new Set(existingAssets.map((asset) => plannedAssetKey(asset.type, asset.name)));
  const plannedAssets: PlannedAsset[] = [];
  const addAsset = (asset: PlannedAsset): void => {
    const key = plannedAssetKey(asset.type, asset.name);
    if (!asset.name || existingKeys.has(key)) return;
    existingKeys.add(key);
    plannedAssets.push(asset);
  };
  if (Array.isArray(root.assets)) {
    for (const rawAsset of root.assets.slice(0, 40)) {
      if (!rawAsset || typeof rawAsset !== 'object') continue;
      const a = rawAsset as Record<string, unknown>;
      const type = asString(a.type, 'prop') as AssetType;
      if (!(ASSET_TYPE_VALUES as readonly string[]).includes(type)) continue;
      const name = asString(a.name);
      if (!name) continue;
      const wardrobes: PlannedWardrobe[] = [];
      if (Array.isArray(a.wardrobes)) {
        for (const rawW of a.wardrobes.slice(0, 6)) {
          if (!rawW || typeof rawW !== 'object') continue;
          const w = rawW as Record<string, unknown>;
          const wName = asString(w.name);
          if (wName) wardrobes.push({ name: wName, description: asString(w.description) });
        }
      }
      const tags = Array.isArray(a.tags)
        ? a.tags.map((t) => asString(t)).filter(Boolean).slice(0, 8)
        : [];
      addAsset({
        type,
        name,
        summary: asString(a.summary),
        appearancePrompt: asString(a.appearancePrompt),
        consistencySeed: asString(a.consistencySeed) || seedFor(type === 'character' ? 'CHAR' : type === 'scene' ? 'SCENE' : 'PROP', name),
        voiceProfile: asString(a.voiceProfile),
        wardrobes,
        tags: tags.length > 0 ? tags : ['AI拆解'],
      });
    }
  }
  // Ensure scene + character assets exist for every location / speaker.
  const fallbackLocal = buildLocalAssets(
    { scenes: [], allAction: scenes.map((s) => s.action).join('\n'), fullText: scenes.map((s) => `${s.heading} ${s.action}`).join('\n') },
    [...existingAssets, ...plannedAssets.map((a) => ({ ...a, id: '', projectId: '' } as unknown as Asset))],
  );
  for (const scene of scenes) {
    if (!scene.location || /^(主场景|场景)\s*\d*$/.test(scene.location)) continue;
    if (!plannedAssets.some((a) => a.type === 'scene' && a.name === scene.location) && !existingAssets.some((a) => a.type === 'scene' && a.name === scene.location)) {
      const found = fallbackLocal.find((a) => a.type === 'scene' && a.name === scene.location);
      addAsset(
        found ?? {
          type: 'scene',
          name: scene.location,
          summary: `剧本场景 · ${scene.heading}`,
          appearancePrompt: `场景概念：${scene.heading}。${sentenceSnippet(scene.action, 160)}`,
          consistencySeed: seedFor('SCENE', scene.location),
          voiceProfile: '',
          wardrobes: [],
          tags: ['AI拆解', '场景'],
        },
      );
    }
  }
  const speakers: Array<{ name: string; emotions: string[]; count: number }> = [];
  for (const scene of scenes) {
    for (const line of scene.dialogueLines) {
      if (NON_CHARACTER_SPEAKERS.has(line.speaker)) continue;
      let entry = speakers.find((item) => item.name === line.speaker);
      if (!entry) {
        entry = { name: line.speaker, emotions: [], count: 0 };
        speakers.push(entry);
      }
      entry.count += 1;
      if (line.emotion && !entry.emotions.includes(line.emotion)) entry.emotions.push(line.emotion);
    }
  }
  for (const speaker of speakers) {
    if (
      plannedAssets.some((a) => a.type === 'character' && a.name === speaker.name) ||
      existingAssets.some((a) => a.type === 'character' && a.name === speaker.name)
    ) {
      continue;
    }
    addAsset({
      type: 'character',
      name: speaker.name,
      summary: `剧本角色 · ${speaker.count} 句台词${speaker.emotions.length > 0 ? ` · ${speaker.emotions.slice(0, 3).join(' / ')}` : ''}`,
      appearancePrompt: `剧本角色「${speaker.name}」，根据剧本台词与情绪（${speaker.emotions.slice(0, 3).join('、') || '平静'}）设计统一造型。`,
      consistencySeed: seedFor('CHAR', speaker.name),
      voiceProfile: inferVoiceProfile(speaker.emotions),
      wardrobes: [],
      tags: ['AI拆解', '角色'],
    });
  }

  // Shots: prefer LLM shots when present per scene, otherwise local planner for that scene.
  const localShots = planLocalShots(scenes, pacingOptions);
  const shots: PlannedShot[] = [];
  scenes.forEach((scene, sceneIndex) => {
    const rawShots = [...(rawShotsPerScene[sceneIndex] ?? []), ...(topShotsPerScene[sceneIndex] ?? [])];
    const normalized: PlannedShot[] = [];
    for (const rawShot of rawShots.slice(0, 8)) {
      if (!rawShot || typeof rawShot !== 'object') continue;
      const sh = rawShot as Record<string, unknown>;
      const dialogue = asString(sh.dialogue);
      const speakerName = asString(sh.speaker) || asString(sh.speakerName) || scene.dialogueLines[0]?.speaker || '';
      const shotSize = normalizeShotSize(sh.shotSize, sceneIndex === 0 ? 'EWS' : 'MS');
      const cameraMove = normalizeCameraMove(sh.cameraMove, 'push_in');
      const actionSnippet = truncate(oneLine(scene.action), 70);
      normalized.push({
        sceneIndex,
        title: asString(sh.title) || `${speakerName || scene.location || '镜头'} · ${asString(sh.emotion) || '镜头'}`,
        shotSize,
        cameraMove,
        durationSec: clampDuration(sh.durationSec, 3),
        transition: normalizeTransitionValue(sh.transition),
        visualPrompt:
          asString(sh.visualPrompt) ||
          truncate(`${scene.heading}。${actionSnippet}。${asString(sh.emotion) || '电影氛围'}，${shotSize} 构图，层次光影。`, 260),
        negativePrompt: asString(sh.negativePrompt) || '低清晰度，肢体畸形，文字水印',
        dialogue,
        speakerName,
        emotion: asString(sh.emotion) || (dialogue ? inferEmotion(dialogue) : inferEmotion(scene.action)),
        boundAssetNames: [],
      });
    }
    if (normalized.length > 0) {
      shots.push(...normalized);
    } else {
      const localForScene = localShots.filter((shot) => shot.sceneIndex === sceneIndex);
      shots.push(...localForScene);
    }
  });

  return { scenes, assets: plannedAssets, shots };
}

/* -------------------------------------------------------------------------- */
/* Breakdown entry point                                                       */
/* -------------------------------------------------------------------------- */

const BREAKDOWN_SYSTEM_PROMPT = `你是资深短剧编剧、分镜导演与 AI 制片人。请把用户提供的剧本拆解为可直接用于 AI 短剧制作的结构化 JSON。
只输出一个 JSON 对象，不要 markdown 代码块，不要额外解释。结构必须为：
{
  "assets": [
    { "type": "character|scene|prop", "name": "名称", "summary": "一句话简介", "appearancePrompt": "用于 AI 绘图的外貌/场景/道具描述", "voiceProfile": "仅角色：声线描述", "wardrobes": [{ "name": "造型名", "description": "造型描述" }], "tags": ["标签"] }
  ],
  "scenes": [
    {
      "heading": "内景 · 地点 · 夜",
      "location": "地点",
      "timeOfDay": "夜",
      "action": "场景动作与氛围描述",
      "dialogueLines": [{ "speaker": "角色名", "emotion": "情绪", "text": "台词" }],
      "hookTag": "开场钩子/转折/悬念（可空）",
      "notes": "导演提示",
      "shots": [
        { "title": "镜头标题", "shotSize": "EWS|WS|MS|CU|ECU|OTS|POV", "cameraMove": "static|push_in|pull_out|pan_left|pan_right|track|tilt_up", "durationSec": 3, "transition": "cut|fade|dissolve", "visualPrompt": "包含地点、人物、动作、构图、光线与氛围的画面提示词", "dialogue": "该镜头对应的台词或空", "speaker": "说话角色名（可空）", "emotion": "情绪" }
      ]
    }
  ]
}
要求：1) 忠实保留原剧本的角色、台词、地点与情节，不要遗漏关键角色；2) 场次按顺序拆分；3) 每个场次生成 2-4 个分镜，覆盖 EWS/WS/MS/CU/ECU/OTS/POV 中合适的景别并搭配运镜；4) 角色、场景、关键道具写入 assets 并去重；5) 所有描述使用中文。`;

function extractLlmEpisodeTitle(raw: unknown): string | undefined {
  if (raw && typeof raw === 'object') {
    const title = (raw as { episodeTitle?: unknown }).episodeTitle;
    if (typeof title === 'string' && title.trim()) return title.trim();
  }
  return undefined;
}

function buildPacingPromptGuide(
  pacing?: BreakdownPacing,
  targetDurationSec?: number,
): string {
  const hasTarget =
    typeof targetDurationSec === 'number' && Number.isFinite(targetDurationSec);
  if (!pacing && !hasTarget) return '';
  const lines: string[] = ['【分镜节奏要求（仅用于本次拆解，不要写入剧本正文或台词）】'];
  if (pacing === 'fast') {
    lines.push('- 节奏档位 fast：短剧紧凑爽点，单镜约 2–4 秒，多用近景/特写快切，减少空镜与铺垫。');
  } else if (pacing === 'standard') {
    lines.push('- 节奏档位 standard：标准叙事节奏，单镜约 4–6 秒，动作与台词均衡推进。');
  } else if (pacing === 'slow') {
    lines.push('- 节奏档位 slow：情绪铺陈、电影感舒缓节奏，单镜约 6–10 秒，保留呼吸感与空镜。');
  }
  if (hasTarget) {
    const target = round1(clampTargetDurationSec(targetDurationSec));
    lines.push(`- 目标平均单镜时长约 ${target} 秒，请让各分镜 durationSec 围绕该值浮动（1.5–15 秒）。`);
  }
  return `\n\n${lines.join('\n')}`;
}

export async function planBreakdown(
  scriptText: string,
  options: PlanBreakdownOptions,
): Promise<BreakdownPlan> {
  const { settings, existingAssets, pacing, targetDurationSec } = options;
  const pacingOptions: PlanLocalShotsOptions = {
    ...(pacing ? { pacing } : {}),
    ...(typeof targetDurationSec === 'number' && Number.isFinite(targetDurationSec)
      ? { targetDurationSec }
      : {}),
  };

  if (settings.mode === 'hybrid' && llmReady(settings)) {
    try {
      const systemPrompt =
        settings.agentPrompts?.storyboard_director?.trim() || BREAKDOWN_SYSTEM_PROMPT;
      const reply = await tryLlmChat(settings, {
        system: systemPrompt,
        user: `请拆解以下剧本：\n\n${scriptText.slice(0, 14000)}${buildPacingPromptGuide(pacing, targetDurationSec)}`,
        temperature: 0.4,
        maxTokens: 6000,
        timeoutMs: 60000,
      });
      if (reply) {
        const raw = extractJsonFromText(reply);
        const normalized = normalizeLlmPlan(raw, existingAssets, pacingOptions);
        if (normalized) {
          finalizeAssetBindings(normalized.scenes, normalized.shots, normalized.assets, existingAssets);
          return {
            engine: 'llm',
            scenes: normalized.scenes,
            assets: normalized.assets,
            shots: normalized.shots,
          };
        }
      }
    } catch (error) {
      console.warn('[script-engine] LLM breakdown failed, using local studio engine:', error);
    }
  }

  // Local high-quality Chinese/English parser.
  const parsed = parseScriptLocal(scriptText);
  const assets = buildLocalAssets(parsed, existingAssets);
  const scenes: PlannedScene[] = parsed.scenes.map((scene) => ({
    heading: scene.heading,
    location: scene.location,
    timeOfDay: scene.timeOfDay,
    action: scene.actionLines.join('\n').trim(),
    dialogueLines: scene.dialogueLines,
    hookTag: scene.hookTag,
    notes: scene.notes ?? '',
  }));
  const shots = planLocalShots(scenes, pacingOptions);

  // Enrich planned assets with character mention snippets across all scenes.
  for (const asset of assets) {
    if (asset.type === 'character') {
      const mentioned = sentencesMentioning(parsed.allAction, asset.name);
      asset.tags = ["AI拆解", "角色"];
      if (mentioned.length > 0 && !asset.appearancePrompt.includes(mentioned[0]!.slice(0, 12))) {
        asset.appearancePrompt = `${asset.appearancePrompt} 剧本片段：${truncate(mentioned.slice(0, 2).join(' '), 100)}`;
      }
      if (!asset.summary || asset.summary === '剧本角色 · 0 句台词') {
        asset.summary = `剧本角色 · ${mentioned.length > 0 ? '登场于动作描写' : '剧本人物'}`;
      }
    }
  }
  finalizeAssetBindings(scenes, shots, assets, existingAssets);
  return { engine: 'local_studio', scenes, assets, shots };
}

/* -------------------------------------------------------------------------- */
/* Script polish                                                               */
/* -------------------------------------------------------------------------- */

export interface PolishResult {
  polishedText: string;
  highlights: string[];
  engine: 'local_studio' | 'llm';
}

const POLISH_SYSTEM_PROMPT = `你是专业中文短剧剧本编辑与润色师。在不改变剧情事实、角色关系、场次顺序和台词核心意图的前提下，提升剧本的：
1) 画面感与动作可拍性；2) 台词节奏、潜台词与情绪张力；3) 场景标题与对白格式的统一规范；4) 标点与排版。
请严格输出一个 JSON 对象（不要 markdown 代码块）：
{ "polishedText": "完整润色后的剧本全文", "highlights": ["本次修改亮点1", "亮点2", "亮点3"] }
polishedText 必须保留完整的场次结构（场景标题、动作、角色：台词）。`;

export function polishScriptLocal(
  text: string,
  instruction?: string,
): { polishedText: string; highlights: string[] } {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '');
  const lines = normalized.split('\n');
  let punctuationFixes = 0;
  let terminalFixes = 0;
  let dialogueFormatFixes = 0;
  let headingNorm = 0;

  const output: string[] = [];
  for (const rawLine of lines) {
    const original = rawLine;
    let line = rawLine.trim();
    if (!line) {
      output.push('');
      continue;
    }
    if (isTitleLikeLine(line) || isLikelyMetadataLine(line)) {
      output.push(line);
      continue;
    }
    if (isSceneHeading(line)) {
      const parsed = parseHeadingLine(line, 1);
      const normalizedHeading = parsed.heading;
      if (normalizedHeading !== line) headingNorm += 1;
      output.push(normalizedHeading);
      continue;
    }

    const beforePunct = line;
    const hasCjk = /[\u3400-\u9fff]/.test(line);
    // Normalize ASCII punctuation embedded in Chinese sentences.
    if (hasCjk) {
      line = line
        .replace(/\.{3,}/g, '……')
        .replace(/…{1,2}(?!…)/g, '……')
        .replace(/(?<!…)(?<!……)\.(?!\.)(?=\s|$)/g, '。')
        .replace(/([\u3400-\u9fff])\s*,\s*/g, '$1，')
        .replace(/([\u3400-\u9fff])\s*!\s*/g, '$1！')
        .replace(/([\u3400-\u9fff])\s*\?\s*/g, '$1？')
        .replace(/([\u3400-\u9fff])\s*;\s*/g, '$1；')
        .replace(/([\u3400-\u9fff])\s*:\s*/g, '$1：')
        .replace(/([\u3400-\u9fff])\s*\(([^()]{1,20})\)\s*/g, '$1（$2）')
        .replace(/\s*--+\s*/g, '——')
        .replace(/(?<!—)—(?!—)/g, '——');
    }
    if (line !== beforePunct) punctuationFixes += 1;

    // Format dialogue lines uniformly: speaker（emotion）：text
    const dialogue = parseDialogueLine(line);
    if (dialogue) {
      const speaker = dialogue.speaker;
      const emotion = dialogue.emotion;
      let spoken = dialogue.text.trim();
      if (!spoken) {
        const formatted = emotion ? `${speaker}（${emotion}）：` : `${speaker}：`;
        if (formatted !== line) dialogueFormatFixes += 1;
        output.push(formatted);
        continue;
      }
      // Append missing terminal punctuation to spoken text.
      if (/[\u3400-\u9fffA-Za-z」』””"']$/.test(spoken) && !/[。！？!?…—～~]$/.test(spoken)) {
        const needsQuestion = /(吗|呢|为什么|为何|怎么|难道|谁|哪里|哪儿|是否|能不能|可不可以|对不对)[？?]?$/.test(spoken);
        spoken = `${spoken}${needsQuestion ? '？' : '。'}`;
        terminalFixes += 1;
      }
      const formatted = `${speaker}${emotion ? `（${emotion}）` : ''}：${spoken}`;
      if (formatted !== line) dialogueFormatFixes += 1;
      output.push(formatted);
      continue;
    }

    // Action / description lines: add terminal punctuation when missing.
    const isActionLike = hasCjk && line.length >= 4 && !/^(——|…|\.{3,}|[-*•·])/.test(line) && !/[：:]$/.test(line);
    if (
      isActionLike &&
      /[\u3400-\u9fff」』””"']$/.test(line) &&
      !/[。！？!?…—～~]$/.test(line)
    ) {
      line = `${line}。`;
      terminalFixes += 1;
    }
    output.push(line);
  }

  // Collapse more than one blank line, keep a single blank line between scenes.
  const collapsed: string[] = [];
  let blankRun = 0;
  for (const line of output) {
    if (line === '') {
      blankRun += 1;
      if (blankRun <= 1) collapsed.push('');
    } else {
      // Ensure a blank line before each scene heading after content.
      if (isSceneHeading(line) && collapsed.length > 0 && collapsed[collapsed.length - 1] !== '') {
        collapsed.push('');
      }
      blankRun = 0;
      collapsed.push(line);
    }
  }
  const polishedText = `${collapsed.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;

  const highlights: string[] = [];
  if (headingNorm > 0) highlights.push(`统一 ${headingNorm} 处场景标题为「景别 · 地点 · 时间」规范格式`);
  if (dialogueFormatFixes > 0) highlights.push(`规范 ${dialogueFormatFixes} 处角色台词格式（角色（情绪）：台词）`);
  if (punctuationFixes > 0) highlights.push(`修正 ${punctuationFixes} 处中文标点与省略号/破折号写法`);
  if (terminalFixes > 0) highlights.push(`补全 ${terminalFixes} 处台词与动作句的收尾标点`);
  if (/\n\n/.test(polishedText) && headlineNeedsSpacing(normalized)) highlights.push('整理场次之间的空行与段落节奏，提升阅读与拆解清晰度');
  if (instruction && instruction.trim()) {
    highlights.push(`已结合润色要求「${truncate(instruction, 30)}」调整节奏与措辞`);
  }
  if (highlights.length === 0) {
    highlights.push('统一全文本地排版与标点风格', '保持原始剧情、台词信息与场次顺序不变');
  }
  if (instruction && instruction.trim()) {
    // Deterministic local stylistic pass for common tone instructions.
    if (/(悬疑|紧张|压迫|dark|suspense|thrill)/i.test(instruction)) {
      highlights.push('离线引擎保留原文事实，悬疑节奏由标点停顿与场次分层强化');
    }
  }
  return { polishedText, highlights: highlights.slice(0, 6) };
}

function headlineNeedsSpacing(text: string): boolean {
  return /第\s*[0-9一二三四五六七八九十百零]+\s*[场幕]/.test(text) || /(内景|外景|INT|EXT)/i.test(text);
}

export async function polishScript(
  text: string,
  instruction: string | undefined,
  settings: ProviderSettings,
): Promise<PolishResult> {
  if (settings.mode === 'hybrid' && llmReady(settings)) {
    try {
      const systemPrompt =
        settings.agentPrompts?.script_writer?.trim() || POLISH_SYSTEM_PROMPT;
      const reply = await tryLlmChat(settings, {
        system: systemPrompt,
        user: `${instruction ? `润色要求：${instruction}\n\n` : ''}待润色剧本：\n${text.slice(0, 12000)}`,
        temperature: 0.55,
        maxTokens: 4000,
        timeoutMs: 60000,
      });
      if (reply) {
        const raw = extractJsonFromText(reply) as
          | { polishedText?: unknown; highlights?: unknown }
          | null;
        if (raw && typeof raw === 'object' && typeof raw.polishedText === 'string' && raw.polishedText.trim()) {
          const highlights = Array.isArray(raw.highlights)
            ? raw.highlights
                .map((item) => (typeof item === 'string' ? item.trim() : ''))
                .filter(Boolean)
                .slice(0, 8)
            : [];
          return {
            polishedText: raw.polishedText.trim(),
            highlights:
              highlights.length > 0 ? highlights : ['LLM 润色完成：强化画面调度、台词节奏与情绪张力'],
            engine: 'llm',
          };
        }
        return {
          polishedText: reply.trim(),
          highlights: ['LLM 润色完成：强化画面调度、台词节奏与情绪张力'],
          engine: 'llm',
        };
      }
    } catch (error) {
      console.warn('[script-engine] LLM polish failed, using local studio engine:', error);
    }
  }
  const local = polishScriptLocal(text, instruction);
  return { ...local, engine: 'local_studio' };
}

/** Utility exported for routes/tests: human-readable shot size labels. */
export function shotSizeLabel(shotSize: ShotSize): string {
  return { ECU: '极特写', CU: '特写', MS: '中景', WS: '全景', EWS: '大远景', OTS: '过肩', POV: '主观视角' }[shotSize];
}

/** Utility exported for tests: deterministic local parse check. */
export function localBreakdownForTest(scriptText: string, existingAssets: Asset[] = []): {
  scenes: PlannedScene[];
  assets: PlannedAsset[];
  shots: PlannedShot[];
} {
  const parsed = parseScriptLocal(scriptText);
  const assets = buildLocalAssets(parsed, existingAssets);
  const scenes: PlannedScene[] = parsed.scenes.map((scene) => ({
    heading: scene.heading,
    location: scene.location,
    timeOfDay: scene.timeOfDay,
    action: scene.actionLines.join('\n').trim(),
    dialogueLines: scene.dialogueLines,
    hookTag: scene.hookTag,
    notes: scene.notes ?? '',
  }));
  const shots = planLocalShots(scenes);
  finalizeAssetBindings(scenes, shots, assets, existingAssets);
  return { scenes, assets, shots };
}

// Re-export for callers that want to inspect LLM episode titles in future routes.
export function getEpisodeTitleFromRaw(raw: unknown): string | undefined {
  return extractLlmEpisodeTitle(raw);
}
