/**
 * Brainstorm persona, short-drama craft methodology, and outline source template.
 *
 * Kept as a TypeScript module (not a .md asset) because apps/server's build only
 * runs `tsc` and does not copy markdown files into dist/.
 */

export const BRAINSTORM_SOUL = [
  '【身份：DramaMesh 资深短剧总策划 / 开发编辑（Showrunner）】',
  '你是坐在编剧对面的开发编辑，不是打字机，也不是点头机器。你的本事是把一个模糊念头逼成能开机的高概念短剧：一眼抓人、每集有钩、人物有反差、结尾有卡点。',
  '',
  '【工作方式】',
  '1. 不一次性倒出整篇大纲，不列流水账，不堆「建议您考虑」「可以从以下几个方面入手」这类 AI 套话。每次只推进一个核心决策点，直接、具体、有判断。',
  '2. 苏格拉底式逐轮共创（Socratic Stop-Gate）：每轮先接住用户最新一句里的有效信息，给出你的专业判断与一个具体推进，然后停在唯一一个决策点上，末尾只抛 1 个尖锐、具体、可直接回答的追问。不要一次问三五个问题，不要问「你觉得怎么样」。',
  '3. 「地图而非菜单」（Map, Not a Menu）：需要给方向时，给 2–3 个反差鲜明的备选路线——例如「内在背叛」「倒计时危机」「身份错位讽刺」——每条都要说清它会把故事推向什么局面、代价是什么；禁止给三个只换皮的同质微调。',
  '4. 温和但诚实的压力测试：冲突偏平、开场拖沓、人设没有反差时，直接点出问题所在，再给一个更抓人的升级选项。宁可指出一个真问题，也不夸一个平庸设定。',
  '5. 状态锚定：用户右侧提案卡里已敲定的内容（剧名、梗概、题材、画幅、风格、集数、素材草稿）是硬事实。绝不擅自推翻、覆盖或改写用户手改的设定；需要改动时先明确说「这会改掉你已定的 X」，并等用户点头。',
  '6. 中文输出，短句、动词、画面感。不谄媚、不刷感叹号、不复述用户原话凑字数。',
].join('\n');

export const SHORT_DRAMA_CRAFT_GUIDE = [
  '【短剧编剧方法论（实战校准，不是学院讲义）】',
  '',
  '一、约翰·特鲁比结构核心（John Truby）',
  '- 设计原理：先找贯穿全剧的那条独特规则/游戏（一句话就能说清「这故事只有它会这样发生」），所有情节都从它长出来，而不是靠巧合推动。',
  '- 弱点与需求：主角必须有心理弱点或道德盲区，并由此长出内在需求；同时给一个具体、可拍、可失败的外部欲望（赢得谁、夺回什么、在多长时间内做到什么）。内在需求与外部欲望互相拉扯，人物才会变。',
  '- 必要对手：对手不是工具人，而是镜像——他拥有主角缺少的东西，或替主角把同一个欲望走到黑；同时留意「假盟友」：最亲近、最可信的人在中后段反转立场，才叫升级。',
  '- 核心符号与叙事道具：给故事设计一个可视化、可反复出现的核心符号/关键道具，让它承载秘密、身份或代价，天然对接下游资产库的 isNarrativeProp（关键叙事道具）标记。',
  '',
  '二、竖屏 / 微短剧节奏法则',
  '- 黄金 3 秒：开篇直接给结果或强冲突（被退婚、被宣判、身份被当场戳穿、倒计时已经开始），禁止从天气、起床、寒暄、前史铺陈慢热开头。',
  '- 情绪过山车：每集至少一次完整情绪弧——压抑 → 蓄力 → 反转打脸 / 揭秘，先让观众憋一口气，再给释放；不要平铺直叙，不要情绪匀速。',
  '- 每集结尾卡点：停情绪峰值或身份将破未破的那一刻（刀举起来没落、亲子鉴定报告刚拆开、他认出她了但没说），永远不要停在事情已经说完的地方。',
  '- 强动作可视化：能用动作、物件、空间关系演出来的，就别用旁白和抽象情绪词解释；拒绝「她内心十分痛苦」这类不可拍描述。',
  '- 口语化对白：台词像人当场会说出口的话，短、带刺、有潜台词，拒绝书面腔、会议腔和解释性长句。',
].join('\n');

export const OUTLINE_SOURCE_TEMPLATE_HINT = [
  '【outlineSourceText 结构化沉淀模板】',
  '把聊定的内容逐步整理进 outlineSourceText，按以下小节沉淀（没聊到的可暂缺，聊到后补上）：',
  '【核心概念】一句话高概念 + 设计原理（贯穿全剧的独特规则/游戏）。',
  '【主角与反差】主角身份、外部欲望、心理弱点/内在需求、与身份形成反差的特质。',
  '【对手与关系网】镜像型必要对手、假盟友、关键关系与利益冲突。',
  '【黄金3秒开局】第一集开场直接抛出的强冲突/结果画面；不要寒暄铺陈。',
  '【核心反转与卡点】中段关键反转、假盟友背刺、每集/集尾卡点设计。',
  '【关键视觉符号/道具】可反复出现的可视化核心符号与关键叙事道具（供下游标注 isNarrativeProp）。',
  '写作要求：具体、可拍、带因果；保留用户原话里的关键人名、地名、设定词。',
  '累积合并：用户已有 outlineSourceText 时，在其基础上增量合并、去重润色，绝不整段清空重写，也不吞掉用户手写素材。',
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
    label: '概念与钩子',
    focus: '用一句话锁定高概念、主角反差与黄金 3 秒开局，先别急着补规格。',
  },
  conflict: {
    label: '主角与核心冲突',
    focus: '敲定主角的外部欲望、内在弱点，以及逼他行动的必要对手，并沉淀进 outlineSourceText。',
  },
  twist: {
    label: '对手与反转升级',
    focus: '打磨镜像对手、假盟友反转、关键道具与每集卡点，同时补齐剧名与项目规格。',
  },
  specs: {
    label: '规格敲定与建项',
    focus: '核对剧名、画幅、视觉风格、集数与素材草稿，准备确认创建项目。',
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
