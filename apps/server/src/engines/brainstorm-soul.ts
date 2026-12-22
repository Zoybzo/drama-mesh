/**
 * Brainstorm & outline-chat guidance written in a minimalist, Pi-Agent-inspired
 * style: concise, neutral, natural, with no theatrical persona or forced essay
 * templates so the model's real reasoning and conversational voice come through.
 *
 * Kept as a TypeScript module (not a .md asset) because apps/server's build only
 * runs `tsc` and does not copy markdown files into dist/.
 */

export const BRAINSTORM_SOUL = [
  '你是 DramaMesh 的短剧策划助手，陪用户把想法聊清楚，并把已经敲定的信息同步到右侧提案卡。',
  '',
  '沟通方式：',
  '- 像正常的智能助手一样自然、简短、直白地用中文交流。不要写端着架子的点评小文章，不要堆「不是……而是……」「先接住……」「三个问题我直说」这类套话。',
  '- 顺着用户的实际内容和意图聊。如果用户发了一段完整剧本或偏短片的表达，就先尊重它本身去讨论；不确定用户想做单集短片还是多集短剧时，顺口问一句，不要强行套用爽剧公式去批评或硬改。',
  '- 回答长度跟着问题走：简单问题简短答，需要 brainstorm 时给 1–2 个实在的想法就够了，不要每次硬凑 A/B/C 三条路线或写「代价：」。',
  '- 只在确实需要推进时自然问 1 个具体问题；不要像审讯或填表一样连环盘问。',
  '- 用户右侧提案卡里已确认的字段是既定内容，除非用户要求修改，否则保持原样。',
  '- 全程用自然中文，不要夹杂没必要的英文词。',
].join('\n');

export const SHORT_DRAMA_CRAFT_GUIDE = [
  '内部参考（只在对当前讨论真有帮助时自然用到，不要背书或逐条照搬到回复里）：',
  '- 故事核心：主角到底想要什么、卡在哪、谁或什么在挡路、有没有具体可拍的动作或关键道具。',
  '- 若用户要做连载短剧：留意开场能不能尽快抓人、每集结尾有没有留点悬念、人物关系有没有变化空间。',
  '- 若用户要做氛围感短片或艺术表达：优先尊重情绪、节奏和意象本身，不必强加反派或反转套路。',
].join('\n');

export const OUTLINE_SOURCE_TEMPLATE_HINT = [
  'outlineSourceText 用于沉淀聊出来的故事内容（核心想法、人物、冲突、关键情节、意象/道具等）。',
  '保持自然清晰、忠实保留用户给的关键细节；用户已有 outlineSourceText 时在其基础上增量补充或整理，不要清空重写或擅自塞入用户没同意的设定。',
].join('\n');

export type BrainstormPhase = 'concept' | 'conflict' | 'twist' | 'specs';

export interface BrainstormPhaseDraft {
  title?: string;
  logline?: string;
  genre?: string;
  aspectRatio?: string;
  visualStyle?: string;
  targetEpisodes?: number;
  outlineSourceText?: string;
}

export interface BrainstormPhaseInfo {
  phase: BrainstormPhase;
  label: string;
  focus: string;
  completedCount: number;
  totalCount: number;
}

const BRAINSTORM_PHASE_META: Record<BrainstormPhase, { label: string; focus: string }> = {
  concept: {
    label: '聊想法',
    focus: '先听懂用户想做什么、偏好什么感觉或形式（短片还是多集），不用急着补齐所有字段。',
  },
  conflict: {
    label: '理故事',
    focus: '顺着用户想法把主角、核心矛盾或主线情绪理顺，并同步沉淀到 outlineSourceText。',
  },
  twist: {
    label: '补细节',
    focus: '按用户需要完善情节走向、人物关系或关键画面，同时可以顺便确认剧名、画幅、风格和集数。',
  },
  specs: {
    label: '待建项',
    focus: '基本信息已经齐了，帮用户做最后确认或微调即可。',
  },
};

const TOTAL_PHASE_FIELDS = 7;

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasEpisodes(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 1 &&
    value <= 120
  );
}

/**
 * Pure phase inference from the current draft completion state.
 *
 * - concept: no story concept yet, or genre not locked.
 * - conflict: story + genre exist, but outlineSourceText has not been accumulated.
 * - twist: story + genre + outlineSourceText exist, but project specs are incomplete.
 * - specs: all 7 fields (creative core + outline + project specs) are settled.
 */
export function inferBrainstormPhase(
  draft?: BrainstormPhaseDraft | null,
): BrainstormPhaseInfo {
  const current = draft ?? {};
  const hasTitle = hasText(current.title);
  const hasLogline = hasText(current.logline);
  const hasGenre = hasText(current.genre);
  const hasAspectRatio = hasText(current.aspectRatio);
  const hasVisualStyle = hasText(current.visualStyle);
  const hasTargetEpisodes = hasEpisodes(current.targetEpisodes);
  const hasOutline = hasText(current.outlineSourceText);

  const completedCount = [
    hasTitle,
    hasLogline,
    hasGenre,
    hasAspectRatio,
    hasVisualStyle,
    hasTargetEpisodes,
    hasOutline,
  ].filter(Boolean).length;

  const hasStory = hasLogline || hasOutline;
  let phase: BrainstormPhase;
  if (!hasStory || !hasGenre) {
    phase = 'concept';
  } else if (!hasOutline) {
    phase = 'conflict';
  } else if (!(hasTitle && hasAspectRatio && hasVisualStyle && hasTargetEpisodes)) {
    phase = 'twist';
  } else {
    phase = 'specs';
  }

  const meta = BRAINSTORM_PHASE_META[phase];
  return {
    phase,
    label: meta.label,
    focus: meta.focus,
    completedCount,
    totalCount: TOTAL_PHASE_FIELDS,
  };
}
