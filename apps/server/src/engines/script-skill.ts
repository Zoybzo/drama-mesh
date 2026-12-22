import {
  ASPECT_RATIOS,
  VISUAL_STYLES,
  actionCardSchema,
  type ActionCard,
  type BrainstormDraft,
  type ProjectOutline,
} from '@drama-mesh/shared';

/**
 * Progressive, state-machine-driven script guidance.
 *
 * Only one small stage module is disclosed to the model at a time, so the
 * prompt stays lightweight and the model does not try to "perform" a long
 * theatrical persona. Keep every module concise (4–8 lines).
 */
export type ScriptSkillStage = 'intake' | 'outline' | 'refine' | 'handoff';

export interface ScriptSkillContext {
  /** Whether there is already an outline / outline source to work from. */
  hasOutline?: boolean;
  /** Whether the draft/outline already contains a concrete story. */
  hasDraftStory?: boolean;
  /** Missing required project specs (boolean, or list of missing spec names). */
  missingSpecs?: boolean | readonly string[];
  /** Number of conversation turns already spent in this task. */
  turnCount?: number;
}

/**
 * Minimal, Pi-Agent-inspired core. Calm, direct, natural Chinese; no persona
 * theatrics, no forced essay templates, no scripted "A/B/C" interrogation.
 */
export const SCRIPT_SKILL_CORE = [
  '你是 DramaMesh 的短剧策划助手，陪用户把想法聊清楚，并把已经敲定的信息同步到右侧提案卡。',
  '',
  '沟通原则：',
  '- 像正常助手一样用中文沟通：自然、简短、直白。不要写点评小文章，不要演人设。',
  '- 先做方向还原：准确提炼用户想做的类型、情绪、核心意象/故事，以及明确要保留的点，再往下推进；尊重用户的原始形式（单集短片还是连载短剧），不批评原稿，不要强行套用爽剧公式。',
  '- 先落库，再报成果，再问下一步：能从用户消息里确认的设定先更新到 draft / outlineSourceText，用 1–2 句交代这一轮更新了什么，最后只在确实需要时问一个具体问题。',
  '- 禁用 AI 味模板：不要用「不是…而是…」「先接住…」「三个问题我直说」「代价：」这类套话，不要每次硬凑 A/B/C 三种路线或背书式小作文。',
  '- 当需要用户在方向、形式、画幅、风格或下一步动作上拍板时，优先附一张简洁的 actionCard（1–2 个问题，每个 2–3 个带 label 和 description 的选项，必要时 allowNote: true）。正文保持简短自然，不要在正文里重复抄写 A/B/C 选项。',
  '- 右侧提案卡里已确认的字段是既定内容，除非用户明确要求修改，否则保持原样。',
  '- 全程使用自然中文，不要夹杂没必要的英文词。',
].join('\n');

export const SCRIPT_SKILL_MODULES: Record<ScriptSkillStage, string> = {
  intake: [
    '【当前阶段：intake｜方向还原】',
    '- 先用 1–2 句准确复述或提炼用户想做的内容：类型、情绪、核心意象，以及明确要保留的东西；不批评原稿，不急着改。',
    '- 尊重用户原本的形式：用户想做单集短片就按短片聊；只有不确定形式或用户想做连载时，才提出形式选择。',
    '- 用一张 actionCard 让用户拍板形式（单集短片 / 迷你短剧 / 长线连载）或下一步先整理什么；正文保持简短，不重复抄写选项。',
    '- 这一步先不写完整大纲，也不要把还没确认的设定塞进 draft。',
  ].join('\n'),
  outline: [
    '【当前阶段：outline｜故事设定沉淀】',
    '- 先把对话里已经确认的故事内容稳妥同步进 draft / outlineSourceText，忠实保留用户细节，只做增量整理与去重。',
    '- 回复里简短交代「这一轮更新了什么」，不要把整理过程写成小作文。',
    '- 用 actionCard 补齐仍缺的画幅（9:16 / 16:9 / 3:4）、视觉风格、集数或剧名，不要在正文里逐条盘问。',
    '- 关键信息已齐时，用 actionCard 询问下一步；没有确认的字段不要编造。',
  ].join('\n'),
  refine: [
    '【当前阶段：refine｜增量精修】',
    '- 只改用户点名的剧集、人物、钩子或局部内容；未提及的部分原样保留，绝不顺手重写、重排或删除。',
    '- 用 1–2 句具体说清楚改了什么；没有实际改动就直说没有改。',
    '- 按需做轻量自检：开头抓不抓人、动作能不能拍出来、台词像不像人话、人设前后端一不一致；没问题就别硬挑刺。',
    '- 需要用户确认方向或下一步时再附一张简洁 actionCard；不需要时不必强行加卡。',
  ].join('\n'),
  handoff: [
    '【当前阶段：handoff｜收束与交接】',
    '- 当前阶段内容已齐，用 2–3 句总结已经落下的关键信息和现状，不重复整份大纲。',
    '- 给一张清晰的 actionCard，让用户点选下一步：去资产定妆 / 生成第 1 集剧本 / 继续调整大纲。',
    '- 正文保持干净，不要重复抄写卡里的选项，也不要催用户必须马上继续。',
    '- 用户若还想调整，就按调整内容自然处理，并保住已有设定不丢。',
  ].join('\n'),
};

/**
 * Pure, deterministic stage inference from completion state and turn count.
 *
 * - No outline and no story yet: intake on the first turn, outline when the
 *   conversation has gone on without a story.
 * - Story exists but no outline, or outline exists with missing specs: outline.
 * - Outline and specs are complete: refine on the first pass, handoff once the
 *   user has already spent a turn with the completed material.
 */
export function resolveScriptSkillStage(context: ScriptSkillContext = {}): ScriptSkillStage {
  const hasOutline = Boolean(context.hasOutline);
  const hasDraftStory = Boolean(context.hasDraftStory);
  const missingSpecs = Array.isArray(context.missingSpecs)
    ? context.missingSpecs.length > 0
    : Boolean(context.missingSpecs);
  const rawTurns = context.turnCount;
  const turnCount =
    typeof rawTurns === 'number' && Number.isFinite(rawTurns)
      ? Math.max(0, Math.floor(rawTurns))
      : 0;

  if (!hasOutline) {
    if (hasDraftStory) return 'outline';
    return turnCount >= 2 ? 'outline' : 'intake';
  }
  if (missingSpecs) return 'outline';
  return turnCount >= 1 ? 'handoff' : 'refine';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Strictly validates and cleans an untrusted actionCard value. Cleaning is
 * bounded (at most 3 questions, at most 4 options per question, empty options
 * dropped) before delegating final validation to the shared schema. Never
 * throws; any invalid payload returns null.
 */
export function sanitizeActionCard(raw: unknown): ActionCard | null {
  try {
    if (!isRecord(raw)) return null;

    const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
    const questions: Array<Record<string, unknown>> = [];
    for (const rawQuestion of rawQuestions) {
      if (questions.length >= 3) break;
      if (!isRecord(rawQuestion)) continue;

      const id = trimmedString(rawQuestion.id);
      const label = trimmedString(rawQuestion.label);
      if (!id || !label) continue;

      const rawOptions = Array.isArray(rawQuestion.options) ? rawQuestion.options : [];
      const options: Array<Record<string, unknown>> = [];
      for (const rawOption of rawOptions) {
        if (options.length >= 4) break;
        if (!isRecord(rawOption)) continue;

        const value = trimmedString(rawOption.value);
        const optionLabel = trimmedString(rawOption.label);
        if (!value || !optionLabel) continue;

        const description = trimmedString(rawOption.description);
        options.push({
          value,
          label: optionLabel,
          ...(description ? { description } : {}),
        });
      }
      if (options.length === 0) continue;

      questions.push({ id, label, options });
    }
    if (questions.length === 0) return null;

    const candidate: Record<string, unknown> = {
      title: typeof raw.title === 'string' ? raw.title.trim() : raw.title,
      questions,
    };
    if (typeof raw.allowNote === 'boolean') candidate.allowNote = raw.allowNote;

    const parsed = actionCardSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasEpisodes(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 120;
}

const RATIO_DESCRIPTIONS: Record<string, string> = {
  '9:16': '竖屏成片，适合抖音、快手',
  '16:9': '横屏成片，适合 B 站、YouTube',
  '3:4': '漫剧画幅，适合小红书',
};

function aspectRatioQuestion(): ActionCard['questions'][number] {
  return {
    id: 'aspect-ratio',
    label: '成片画幅用哪种？',
    options: ASPECT_RATIOS.slice(0, 3).map((item) => ({
      value: item.value,
      label: item.label,
      description: RATIO_DESCRIPTIONS[item.value] ?? item.labelEn,
    })),
  };
}

function visualStyleQuestion(): ActionCard['questions'][number] {
  const preferred = ['cyberpunk-neon-noir', 'modern-urban-cinematic', 'retro-hongkong-film'];
  const styles = [
    ...preferred
      .map((value) => VISUAL_STYLES.find((style) => style.value === value))
      .filter((style): style is (typeof VISUAL_STYLES)[number] => Boolean(style)),
    ...VISUAL_STYLES.filter((style) => !preferred.includes(style.value)),
  ].slice(0, 3);
  return {
    id: 'visual-style',
    label: '视觉风格偏向哪种？',
    options: styles.map((style) => ({
      value: style.value,
      label: style.label,
      description: style.description.slice(0, 120),
    })),
  };
}

function formatQuestion(): ActionCard['questions'][number] {
  return {
    id: 'format',
    label: '想做哪种形式？',
    options: [
      { value: 'single-short', label: '单集短片', description: '一个完整情绪或反转，几分钟看完' },
      { value: 'mini-series', label: '迷你短剧', description: '3–12 集，每集留一个卡点' },
      { value: 'long-series', label: '长线连载', description: '12 集以上，人物关系持续推进' },
    ],
  };
}

function episodesQuestion(): ActionCard['questions'][number] {
  return {
    id: 'target-episodes',
    label: '先按多少集规划？',
    options: [
      { value: '1', label: '单集短片', description: '先做一集完整的' },
      { value: '12', label: '12 集', description: '标准短剧体量，节奏紧凑' },
      { value: '24', label: '24 集', description: '更长线，适合铺人物关系' },
    ],
  };
}

function titleQuestion(): ActionCard['questions'][number] {
  return {
    id: 'title',
    label: '剧名想先怎么定？',
    options: [
      { value: 'title-later', label: '先不定剧名', description: '先把故事和设定落下来' },
      { value: 'title-suggest', label: '给我几个剧名方向', description: '按故事气质列出备选名字' },
    ],
  };
}

function genreQuestion(): ActionCard['questions'][number] {
  return {
    id: 'genre',
    label: '题材想往哪边走？',
    options: [
      { value: '悬疑罪案', label: '悬疑罪案', description: '线索、反转和紧绷感' },
      { value: '都市情感', label: '都市情感', description: '现实关系与情绪共鸣' },
      { value: '古装权谋', label: '古装权谋', description: '人物博弈与局势翻转' },
    ],
  };
}

function nextStepCard(title: string): ActionCard {
  return {
    title,
    questions: [
      {
        id: 'next-step',
        label: '接下来想先做什么？',
        options: [
          { value: 'create-project', label: '确认创建项目', description: '设定已齐，直接进入项目' },
          { value: 'refine-outline', label: '继续调整设定', description: '再改人物、剧情、画幅或风格' },
        ],
      },
    ],
    allowNote: true,
  };
}

/**
 * Offline / no-LLM action card for brainstorming. Always returns a clickable
 * card: missing setup fields first, or a clear next-step card once ready.
 */
export function buildLocalBrainstormActionCard(
  draft?: Partial<BrainstormDraft> | null,
): ActionCard | null {
  const current = draft ?? {};
  const hasStory = hasText(current.logline) || hasText(current.outlineSourceText);
  const hasTitle = hasText(current.title);
  const hasGenre = hasText(current.genre);
  const hasRatio = hasText(current.aspectRatio);
  const hasStyle = hasText(current.visualStyle);
  const hasEpisodeCount = hasEpisodes(current.targetEpisodes);

  const questions: ActionCard['questions'] = [];
  if (!hasStory) questions.push(formatQuestion());
  if (!hasRatio) questions.push(aspectRatioQuestion());
  if (!hasStyle) questions.push(visualStyleQuestion());
  if (!hasEpisodeCount) questions.push(episodesQuestion());
  if (!hasTitle) questions.push(titleQuestion());
  if (!hasGenre) questions.push(genreQuestion());

  if (questions.length === 0) {
    return nextStepCard('设定已经齐了，下一步做什么？');
  }

  const title = !hasStory
    ? '先定一下方向'
    : questions[0]?.id === 'aspect-ratio' || questions[0]?.id === 'visual-style'
      ? '把成片规格补一下'
      : '还差一点信息，点选就能补上';
  return {
    title,
    questions: questions.slice(0, 2),
    allowNote: true,
  };
}

/**
 * Offline / no-LLM action card for outline chat. Points at generating a first
 * outline when none is ready, otherwise offers the natural next steps.
 */
export function buildLocalOutlineActionCard(outline?: ProjectOutline | null): ActionCard | null {
  const complete = Boolean(
    outline && outline.episodes.length > 0 && outline.characters.length > 0,
  );
  if (!complete) {
    return {
      title: outline ? '把大纲补完整' : '还没有第一版大纲',
      questions: [
        {
          id: 'outline-next',
          label: '接下来先做什么？',
          options: [
            {
              value: 'generate-first-outline',
              label: '生成初版大纲',
              description: '根据当前设定生成第一版完整大纲',
            },
            {
              value: 'discuss-direction',
              label: '先聊故事方向',
              description: '理顺主角、核心冲突和抓人卖点',
            },
          ],
        },
      ],
      allowNote: true,
    };
  }
  return {
    title: '大纲已就绪，下一步做什么？',
    questions: [
      {
        id: 'next-step',
        label: '接下来想先做什么？',
        options: [
          { value: 'go-assets', label: '去资产定妆', description: '整理人物、场景和道具的美术设定' },
          { value: 'generate-episode-1', label: '生成第 1 集剧本', description: '基于大纲开始写第一集剧本' },
          {
            value: 'refine-outline',
            label: '继续调整大纲',
            description: '改某一集、某个人物或某个钩子',
          },
        ],
      },
    ],
    allowNote: true,
  };
}
