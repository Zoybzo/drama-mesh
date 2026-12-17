import {
  projectOutlineSchema,
  type AgentRoleKey,
  type OutlineAssetHint,
  type OutlineBeatHook,
  type OutlineCharacterSummary,
  type OutlineEpisodeSynopsis,
  type Project,
  type ProjectOutline,
  type ProviderSettings,
} from '@drama-mesh/shared';
import { extractJsonFromText, llmReady, tryLlmChat } from './ai-provider.js';

/* -------------------------------------------------------------------------- */
/* Default agent prompts (overridable via settings.agentPrompts)               */
/* -------------------------------------------------------------------------- */

export const DEFAULT_AGENT_PROMPTS: Record<AgentRoleKey, string> = {
  outline_architect: [
    '你是资深竖屏短剧大纲架构师，擅长把小说/脑洞改编成强钩子、强反转、快节奏的短剧大纲。',
    '请输出严格 JSON，字段包含：sourceSummary, adaptationNotes, coreConflict, targetEpisodeCount,',
    'characters[{name, role, motivation, arc, appearanceHint, voiceHint}],',
    'hookTable[{episodeNumber, timestampHint, hookType, summary}],',
    'episodes[{episodeNumber, title, summary, cliffhanger, keyLocations[], keyCharacters[]}],',
    'assetHints[{type: "character"|"scene"|"prop", name, note, isNarrativeProp}]。',
    '要求：每集都有明确冲突推进与集尾卡点，第一集前 3 秒必须有强视觉/强冲突钩子；角色动机清晰。',
  ].join('\n'),
  script_writer: [
    '你是爆款短剧分集编剧，擅长黄金 3 秒开场、强情绪对白与集尾悬念。',
    '请输出标准中文短剧剧本格式：场次头使用「第N场 · 内景/外景 · 地点 · 夜/日」，',
    '动作描写独立成行，对白使用「角色（情绪）：台词」，首场首行体现开场钩子，集尾留下强悬念卡点。',
    '不要输出 Markdown 代码块或多余解释。',
  ].join('\n'),
  art_director: [
    '你是短剧美术指导与角色定妆设计师，擅长保持跨镜角色形象一致。',
    '请输出角色/场景/道具的定妆描述、固定服装与不可变特征（跨镜连戏锁定词），以及多视图参考图提示词。',
  ].join('\n'),
  storyboard_director: [
    '你是短剧分镜导演，擅长把剧本拆解成可生成的镜头表。',
    '请输出严格 JSON：scenes[{heading, location, timeOfDay, action, hookTag, notes, dialogueLines[{speaker, emotion, text}]}],',
    'assets[{type, name, summary, appearancePrompt, consistencySeed, voiceProfile, wardrobes, tags}],',
    'shots[{sceneIndex, title, shotSize, cameraMove, durationSec, transition, visualPrompt, negativePrompt, dialogue, speakerName, emotion, boundAssetNames}]。',
    '镜头时长建议 1.5-8 秒，对白镜头时长需匹配中文语速。',
  ].join('\n'),
  quality_reviewer: [
    '你是短剧制片质检审片人，负责检查剧集完整性、资产一致性、分镜节奏与时间轴可导出性。',
    '请基于确定性质量门结果给出精炼的修改建议，优先修复阻断导出的 ERROR 项。',
  ].join('\n'),
};

export function resolveAgentPrompt(
  role: AgentRoleKey,
  settings: ProviderSettings | undefined,
): string {
  const custom = settings?.agentPrompts?.[role];
  if (typeof custom === 'string' && custom.trim().length > 0) return custom.trim();
  return DEFAULT_AGENT_PROMPTS[role];
}

/* -------------------------------------------------------------------------- */
/* Deterministic local outline parser                                          */
/* -------------------------------------------------------------------------- */

const SURNAMES =
  '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳酆鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣邓郁单杭洪包诸左石崔吉龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍却璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公';

const NON_NAME_WORDS = new Set([
  '为什么',
  '如果',
  '因为',
  '但是',
  '所以',
  '可以',
  '没有',
  '自己',
  '他们',
  '她们',
  '我们',
  '你们',
  '这个',
  '那个',
  '时候',
  '已经',
  '还是',
  '就是',
  '只是',
  '不是',
  '不会',
  '不能',
  '什么',
  '怎么',
  '这样',
  '那样',
  '知道',
  '觉得',
  '开始',
  '突然',
  '终于',
  '然后',
  '于是',
  '现在',
  '今天',
  '明天',
  '昨天',
  '这里',
  '那里',
  '一起',
  '一直',
  '一下',
  '一切',
  '所有',
  '女主',
  '男主',
  '主角',
  '配角',
  '反派',
  '医生',
  '警察',
  '律师',
  '总裁',
  '助理',
  '秘书',
  '导演',
  '编剧',
  '妈妈',
  '爸爸',
  '父亲',
  '母亲',
  '爷爷',
  '奶奶',
  '哥哥',
  '姐姐',
  '弟弟',
  '妹妹',
  '先生',
  '小姐',
  '夫人',
  '太太',
  '大声',
  '低声',
  '冷声',
  '轻声',
  '沉声',
  '开口',
  '手机',
  '合同',
  '照片',
  '公司',
  '集团',
  '医院',
  '酒店',
  '别墅',
  '公寓',
  '现场',
  '门外',
  '身后',
  '面前',
  '这里',
  '那里',
]);

const LOCATION_SUFFIX =
  '(?:公司|集团|别墅|公寓|医院|酒店|学校|大学|咖啡馆|咖啡厅|餐厅|酒吧|大厅|天台|仓库|庄园|法院|警局|办公室|剧组|宫殿|森林|村庄|古宅|老宅|病房|手术室|宴会厅|发布会|机场|车站|山顶|海边|小屋|客厅|卧室|厨房|走廊|电梯|花园|码头|地下室|实验室|礼堂|校园|街头|街道|广场|商场|超市|书店|茶馆|民宿|老屋|新房|婚房|民政局|派出所)';

const NARRATIVE_PROPS = [
  '手机',
  '合同',
  '协议',
  '戒指',
  '照片',
  '录音笔',
  '录音',
  '项链',
  '遗嘱',
  '钥匙',
  'U盘',
  '日记本',
  '日记',
  '信件',
  '手链',
  '玉佩',
  '诊断书',
  '请柬',
  '机票',
  '护照',
  '户口本',
  '银行卡',
  '支票',
  '股权书',
  '剧本',
  '摄像机',
  '怀表',
  '验孕棒',
  '亲子鉴定',
];

const CONFLICT_KEYWORDS =
  /(复仇|背叛|离婚|契约|秘密|真相|杀|夺|争|逃|救|爱|恨|身份|隐藏|报复|威胁|逼|陷害|误会|失踪|真相|反转|回到|重生|穿越|破产|豪门|真假|替身|追妻|火葬场|撕破脸|当众|羞辱|打脸|逆袭|崛起|残废|离婚协议|三年|归来)/;

const EPISODE_TITLE_FRAGMENTS = [
  '意外重逢',
  '契约开局',
  '暗流涌动',
  '当众打脸',
  '身份疑云',
  '步步紧逼',
  '旧伤揭开',
  '致命误会',
  '绝地反击',
  '真相浮出',
  '背水一战',
  '终局对峙',
];

const CLIFFHANGER_TEMPLATES = [
  '就在{lead}以为一切尘埃落定时，门外突然出现{other}的身影，手里握着那份足以翻盘的证据……',
  '电话骤然响起，听筒里传来一句话，让{lead}脸色瞬间惨白——原来三年前的事从未结束。',
  '{other}当众甩出一份文件，冷冷开口：“你以为你赢了？”镜头定格在文件上的签名。',
  '{lead}推开门的瞬间，看见本不该出现在这里的{other}，两人四目相对，空气骤然凝固。',
  '监控画面回放到最后一秒，一个模糊身影缓缓转身，竟然正是{lead}最信任的人。',
  '{other}递给{lead}一枚熟悉的戒指，戒指内侧刻着的名字，让{lead}呼吸一滞。',
  '宴会厅灯光骤暗，屏幕突然亮起一段录音，{lead}的秘密被公之于众……',
  '{lead}刚转身离开，身后传来{other}的声音：“孩子还活着。”画面戛然而止。',
];

function pickEpisodeTitle(index: number, total: number, genre: string): string {
  if (index === total && total > 1) return '终局摊牌';
  const base = EPISODE_TITLE_FRAGMENTS[(index - 1) % EPISODE_TITLE_FRAGMENTS.length]!;
  if (index === 1 && /(悬疑|惊悚|罪案)/.test(genre)) return '雨夜来电';
  return base;
}

function cleanSentence(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/[。！？!?\n]+/)
    .map((item) => cleanSentence(item))
    .filter((item) => item.length > 0);
}

function extractCharacters(sourceText: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const surnameSet = new Set(SURNAMES.split(''));
  const add = (value: string): void => {
    const name = value.replace(/[，。！？；：、\s“”"「」]/g, '').trim();
    if (name.length < 2 || name.length > 4) return;
    if (NON_NAME_WORDS.has(name)) return;
    if (!surnameSet.has(name[0] ?? '')) return;
    if (seen.has(name)) return;
    seen.add(name);
    found.push(name);
  };

  // Explicit role declarations: 女主：林晚 / 男主叫顾砚舟.
  for (const match of sourceText.matchAll(
    /(?:女主|男主|主角|反派|女一|男一|女主名叫|男主名叫|女主叫|男主叫)\s*[：:叫是为]?\s*([\u4e00-\u9fff]{2,4})/g,
  )) {
    add(match[1] ?? '');
  }
  // Dialogue speaker format: 林晚：... / 林晚（低声）：...
  for (const match of sourceText.matchAll(
    /(?:^|[\n。！？；，])\s*([\u4e00-\u9fff]{2,4})(?:（[^）]{0,8}）|\([^)]{0,8}\))?\s*[：:]/g,
  )) {
    add(match[1] ?? '');
  }
  // Action beats: ...，林晚说 / 顾砚舟冷笑...
  for (const match of sourceText.matchAll(
    /([\u4e00-\u9fff]{2,4})(?=说|道|问|喊|冷笑|皱眉|点头|摇头|转身|看向|走进|站在|开口|沉默|握紧|推开|坐下|起身|回头|拉住|盯着|跑|哭|笑)/g,
  )) {
    const raw = match[1] ?? '';
    if (raw.length === 2) add(raw);
    else if (raw.length === 3) {
      add(raw.slice(-3));
      add(raw.slice(-2));
    } else if (raw.length === 4) {
      add(raw.slice(-3));
      add(raw.slice(-2));
    }
  }
  // Fallback: scan surname-led tokens appearing at least twice.
  const counts = new Map<string, number>();
  for (let index = 0; index < sourceText.length; index += 1) {
    const ch = sourceText[index] ?? '';
    if (!surnameSet.has(ch)) continue;
    for (const length of [2, 3]) {
      const candidate = sourceText.slice(index, index + length);
      if (candidate.length !== length) continue;
      if (!/^[\u4e00-\u9fff]+$/.test(candidate)) continue;
      if (NON_NAME_WORDS.has(candidate)) continue;
      counts.set(candidate, (counts.get(candidate) ?? 0) + 1);
    }
  }
  const fallback = [...counts.entries()]
    .filter(([name, count]) => count >= 2 && !NON_NAME_WORDS.has(name))
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  for (const [name] of fallback.slice(0, 4)) add(name);

  return found.slice(0, 6);
}

function normalizeLocationCandidate(raw: string): string {
  return raw
    .replace(
      /^(?:在|到|去|从|走进|来到|回到|离开|位于|是|于|和|与|的|了|他|她|他们|她们|我们|众人|两人|二人|一路|径直|重新|再次)+/g,
      '',
    )
    .replace(/[，。！？；：、\s]/g, '')
    .trim();
}

function extractLocations(sourceText: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const pattern = new RegExp(`([\\u4e00-\\u9fff]{1,10}${LOCATION_SUFFIX})`, 'g');
  for (const match of sourceText.matchAll(pattern)) {
    let candidate = normalizeLocationCandidate(match[1] ?? '');
    if (candidate.length > 10) candidate = candidate.slice(-10);
    // Strip trailing known verb/particle prefixes that leaked into the token.
    candidate = candidate.replace(/^(?:推开|走进|冲进|闯入|来到|站在|坐在|回到|离开)+/, '');
    // If a whole clause leaked in before the location suffix (e.g. "宣布自己才是公司"),
    // keep only the location suffix itself.
    const suffixMatch = candidate.match(new RegExp(LOCATION_SUFFIX));
    if (suffixMatch && suffixMatch.index !== undefined && suffixMatch.index > 0) {
      const prefix = candidate.slice(0, suffixMatch.index);
      if (
        prefix.length > 4 ||
        /(?:自己|才是|不是|成为|宣布|发现|决定|已经|正在|只是|还是|但是|因为|所以|然后|于是|突然)/.test(
          prefix,
        )
      ) {
        candidate = suffixMatch[0];
      }
    }
    if (candidate.length < 2 || seen.has(candidate)) continue;
    if (NON_NAME_WORDS.has(candidate)) continue;
    seen.add(candidate);
    found.push(candidate);
  }
  return found.slice(0, 6);
}

function extractCoreConflict(sourceText: string, characters: string[]): string {
  const sentences = splitSentences(sourceText);
  const scored = sentences
    .map((sentence) => {
      let score = 0;
      if (CONFLICT_KEYWORDS.test(sentence)) score += 2;
      for (const name of characters) if (sentence.includes(name)) score += 1;
      if (/(却|但是|然而|竟|必须|没想到|没想到的是|原来)/.test(sentence)) score += 1;
      return { sentence, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.sentence.length - b.sentence.length);
  const picked = scored.slice(0, 2).map((item) => item.sentence);
  if (picked.length > 0) return truncate(picked.join('；'), 160);
  const fallback = sentences[0] ?? sourceText;
  return truncate(cleanSentence(fallback), 160) || '围绕身份秘密与情感抉择展开的强冲突博弈';
}

function extractProps(sourceText: string): string[] {
  const found: string[] = [];
  for (const prop of NARRATIVE_PROPS) {
    if (sourceText.includes(prop) && !found.includes(prop)) found.push(prop);
  }
  return found.slice(0, 5);
}

function buildCharacterSummaries(
  characters: string[],
  coreConflict: string,
  sourceText: string,
): OutlineCharacterSummary[] {
  const names = characters.length > 0 ? characters : ['沈知夏', '顾砚舟'];
  const roles = ['女主角', '男主角', '核心对手', '关键配角', '关键配角', '关键配角'];
  return names.slice(0, 4).map((name, index) => {
    const role = names.length === 1 ? '主角' : (roles[index] ?? '关键配角');
    const motivation =
      index === 0
        ? `在失去一切后查明真相，夺回属于自己的人生与尊严。`
        : index === 1
          ? `表面冷静克制，暗中守护与调查，试图弥补当年的遗憾。`
          : index === 2
            ? `为掩盖旧日秘密不择手段，不断阻挠主角逼近真相。`
            : `在主角与对手之间摇摆，掌握着扭转局势的关键线索。`;
    const arc =
      index === 0
        ? `从隐忍退让到主动反击，完成自我觉醒与身份逆袭。`
        : index === 1
          ? `从误会与防备到并肩作战，学会坦诚面对感情。`
          : index === 2
            ? `从占尽上风到被真相击溃，最终为贪婪付出代价。`
            : `从旁观到入局，在关键节点做出自己的选择。`;
    const toneHint = /(悬疑|惊悚|罪案)/.test(sourceText) ? '压低语速、克制而锋利' : '情绪饱满、节奏明快';
    return {
      name,
      role,
      motivation: `${motivation}（核心矛盾：${truncate(coreConflict, 46)}）`,
      arc,
      appearanceHint: `${name}：${index === 0 ? '清冷坚韧的眼神，简约却有质感的都市穿搭' : index === 1 ? '剪裁利落的深色西装，克制沉稳的气场' : index === 2 ? '精致张扬的造型，带攻击性的妆容' : '贴合身份的日常造型，细节有记忆点'}。`,
      voiceHint: `${role}声线：${toneHint}。`,
    };
  });
}

function buildEpisodeSynopsis(
  episodeNumber: number,
  total: number,
  characters: string[],
  locations: string[],
  coreConflict: string,
  genre: string,
): OutlineEpisodeSynopsis {
  const lead = characters[0] ?? '主角';
  const other = characters[1] ?? '关键人物';
  const rival = characters[2] ?? other;
  const location = locations[(episodeNumber - 1) % Math.max(1, locations.length)] ?? '主场景';
  const title = pickEpisodeTitle(episodeNumber, total, genre);
  const ratio = total <= 1 ? 0.5 : (episodeNumber - 1) / (total - 1);
  let summary: string;
  if (episodeNumber === 1) {
    summary = `黄金三秒开局：${location}内骤然爆发冲突，${lead}与${other}意外重逢。围绕「${truncate(coreConflict, 50)}」，${lead}被逼入绝境，却意外抓住翻盘的第一条线索。`;
  } else if (ratio < 0.45) {
    summary = `矛盾持续升级：${lead}在${location}主动出击，${rival}暗中设局阻挠。${lead}与${other}从试探走向短暂联手，却发现彼此隐瞒着更关键的秘密。`;
  } else if (ratio < 0.8) {
    summary = `真相逐渐浮出水面：${lead}在${location}当众揭开部分伪装，${other}被迫面对旧日选择，${rival}的布局开始失控，新的反转却悄然逼近。`;
  } else if (episodeNumber === total) {
    summary = `终局对决：所有伏笔在${location}集中收束，${lead}当众亮出决定性证据，${rival}的阴谋彻底败露。${lead}与${other}解开误会，完成属于各自的救赎与选择。`;
  } else {
    summary = `决战前夜：${lead}与${other}在${location}摊开最后底牌，${rival}孤注一掷发动反扑，局势在最后关头再度逆转。`;
  }
  const cliffhanger =
    episodeNumber === total
      ? `尘埃落定之际，${lead}收到一条神秘短信：“故事还没有结束。”镜头定格在发送人备注名上。`
      : CLIFFHANGER_TEMPLATES[(episodeNumber - 1) % CLIFFHANGER_TEMPLATES.length]!
          .replaceAll('{lead}', lead)
          .replaceAll('{other}', rival);
  return {
    episodeNumber,
    title,
    summary,
    cliffhanger,
    keyLocations: [location],
    keyCharacters: [lead, other].filter((name, index, arr) => name && arr.indexOf(name) === index),
  };
}

export function buildLocalOutline(input: GenerateOutlineInput): ProjectOutline {
  const sourceText = input.sourceText.trim();
  const targetEpisodes = Math.max(1, Math.min(120, Math.round(input.targetEpisodes || 10)));
  const genre = input.genre?.trim() || '都市情感';
  const characters = extractCharacters(sourceText);
  const names = characters.length > 0 ? characters : ['沈知夏', '顾砚舟'];
  const locations = extractLocations(sourceText);
  const effectiveLocations = locations.length > 0 ? locations : ['都市街头', '公寓客厅'];
  const coreConflict = extractCoreConflict(sourceText, names);
  const props = extractProps(sourceText);
  const characterSummaries = buildCharacterSummaries(names, coreConflict, sourceText);
  const episodes: OutlineEpisodeSynopsis[] = [];
  for (let episodeNumber = 1; episodeNumber <= targetEpisodes; episodeNumber += 1) {
    episodes.push(
      buildEpisodeSynopsis(
        episodeNumber,
        targetEpisodes,
        names,
        effectiveLocations,
        coreConflict,
        genre,
      ),
    );
  }
  const hookTable: OutlineBeatHook[] = episodes.flatMap((episode) => {
    const lead = episode.keyCharacters[0] ?? names[0] ?? '主角';
    const rival = episode.keyCharacters[1] ?? names[1] ?? '对手';
    return [
      {
        episodeNumber: episode.episodeNumber,
        timestampHint: '00:00-00:03',
        hookType: '黄金3秒',
        summary: `开场即高能：${lead}在${episode.keyLocations[0] ?? '主场景'}遭遇${rival}的正面冲击，用一句狠话/一个反常动作瞬间抓人。`,
      },
      {
        episodeNumber: episode.episodeNumber,
        timestampHint: '结尾15秒',
        hookType: '集尾卡点',
        summary: episode.cliffhanger,
      },
    ];
  });
  const assetHints: OutlineAssetHint[] = [];
  const seenHints = new Set<string>();
  const addHint = (hint: OutlineAssetHint): void => {
    const key = `${hint.type}:${hint.name}`;
    if (seenHints.has(key)) return;
    seenHints.add(key);
    assetHints.push(hint);
  };
  for (const character of characterSummaries) {
    addHint({
      type: 'character',
      name: character.name,
      note: `${character.role}｜${character.appearanceHint ?? ''} ${character.arc}`.trim(),
    });
  }
  for (const location of effectiveLocations.slice(0, 4)) {
    addHint({
      type: 'scene',
      name: location,
      note: `核心场景：${location}，承载主要冲突与情绪转折。`,
    });
  }
  for (const prop of props) {
    addHint({
      type: 'prop',
      name: prop,
      note: `关键叙事道具「${prop}」，用于推动反转或揭示真相。`,
      isNarrativeProp: true,
    });
  }
  const sourceSummary = truncate(
    splitSentences(sourceText).slice(0, 3).join('。') || cleanSentence(sourceText),
    220,
  );
  const adaptationNotes = [
    `改编自用户提供的小说/脑洞素材，目标拆分为 ${targetEpisodes} 集竖屏短剧。`,
    `题材：${genre}${input.visualStyle ? `；视觉风格：${input.visualStyle}` : ''}。`,
    `核心改编策略：强化第一集黄金 3 秒冲突，压缩铺垫，每集结尾保留强悬念卡点；角色关系围绕「${truncate(coreConflict, 60)}」展开。`,
  ].join('');
  return {
    sourceSummary,
    adaptationNotes,
    coreConflict,
    targetEpisodeCount: targetEpisodes,
    characters: characterSummaries,
    hookTable,
    episodes,
    assetHints,
    updatedAt: new Date().toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* LLM outline generation                                                      */
/* -------------------------------------------------------------------------- */

export interface GenerateOutlineInput {
  sourceText: string;
  targetEpisodes: number;
  genre?: string;
  visualStyle?: string;
}

export interface OutlineGenerationResult {
  outline: ProjectOutline;
  engine: 'llm' | 'local_studio';
  fallbackReason?: string;
}

function normalizeLlmOutline(
  raw: unknown,
  input: GenerateOutlineInput,
  local: ProjectOutline,
): ProjectOutline | null {
  const parsed = projectOutlineSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (data.episodes.length === 0 && data.characters.length === 0) return null;
  const targetEpisodes = Math.max(1, Math.min(120, Math.round(input.targetEpisodes || 10)));
  const byNumber = new Map<number, OutlineEpisodeSynopsis>();
  for (const localEpisode of local.episodes) byNumber.set(localEpisode.episodeNumber, localEpisode);
  for (const episode of data.episodes) {
    if (episode.episodeNumber >= 1 && episode.episodeNumber <= targetEpisodes) {
      byNumber.set(episode.episodeNumber, {
        episodeNumber: episode.episodeNumber,
        title: episode.title || byNumber.get(episode.episodeNumber)?.title || `第${episode.episodeNumber}集`,
        summary: episode.summary || byNumber.get(episode.episodeNumber)?.summary || '',
        cliffhanger: episode.cliffhanger || byNumber.get(episode.episodeNumber)?.cliffhanger || '',
        keyLocations:
          episode.keyLocations.length > 0
            ? episode.keyLocations
            : (byNumber.get(episode.episodeNumber)?.keyLocations ?? []),
        keyCharacters:
          episode.keyCharacters.length > 0
            ? episode.keyCharacters
            : (byNumber.get(episode.episodeNumber)?.keyCharacters ?? []),
      });
    }
  }
  const episodes: OutlineEpisodeSynopsis[] = [];
  for (let number = 1; number <= targetEpisodes; number += 1) {
    const episode = byNumber.get(number);
    if (episode) episodes.push(episode);
  }
  const characters =
    data.characters.length > 0
      ? data.characters.map((character) => ({
          name: character.name,
          role: character.role,
          motivation: character.motivation,
          arc: character.arc,
          ...(character.appearanceHint ? { appearanceHint: character.appearanceHint } : {}),
          ...(character.voiceHint ? { voiceHint: character.voiceHint } : {}),
        }))
      : local.characters;
  const hookTable =
    data.hookTable.length > 0
      ? data.hookTable
          .filter((hook) => hook.episodeNumber >= 1 && hook.episodeNumber <= targetEpisodes)
          .map((hook) => ({ ...hook }))
      : local.hookTable;
  return {
    sourceSummary: data.sourceSummary || local.sourceSummary,
    adaptationNotes: data.adaptationNotes || local.adaptationNotes,
    coreConflict: data.coreConflict || local.coreConflict,
    targetEpisodeCount: targetEpisodes,
    characters,
    hookTable: hookTable.length > 0 ? hookTable : local.hookTable,
    episodes,
    assetHints: data.assetHints.length > 0 ? data.assetHints : local.assetHints,
    updatedAt: new Date().toISOString(),
  };
}

export async function generateProjectOutline(
  input: GenerateOutlineInput,
  settings: ProviderSettings,
): Promise<OutlineGenerationResult> {
  const normalizedInput: GenerateOutlineInput = {
    sourceText: input.sourceText.trim(),
    targetEpisodes: Math.max(1, Math.min(120, Math.round(input.targetEpisodes || 10))),
    ...(input.genre ? { genre: input.genre.trim() } : {}),
    ...(input.visualStyle ? { visualStyle: input.visualStyle.trim() } : {}),
  };
  const local = buildLocalOutline(normalizedInput);
  if (settings.mode === 'hybrid' && llmReady(settings)) {
    try {
      const reply = await tryLlmChat(settings, {
        system: resolveAgentPrompt('outline_architect', settings),
        user: [
          `请把以下小说/脑洞素材改编为 ${normalizedInput.targetEpisodes} 集竖屏短剧大纲。`,
          `题材：${normalizedInput.genre || '不限'}；视觉风格：${normalizedInput.visualStyle || '电影感都市'}`,
          '请只返回 JSON，不要代码块或解释。',
          '',
          '【原始素材】',
          normalizedInput.sourceText.slice(0, 12000),
        ].join('\n'),
        temperature: 0.5,
        maxTokens: 6000,
        timeoutMs: 60000,
      });
      if (reply) {
        const raw = extractJsonFromText(reply);
        const outline = normalizeLlmOutline(raw, normalizedInput, local);
        if (outline) {
          return { outline, engine: 'llm' };
        }
        return {
          outline: local,
          engine: 'local_studio',
          fallbackReason: 'LLM 返回的大纲格式无法解析，已回退本地引擎',
        };
      }
      return {
        outline: local,
        engine: 'local_studio',
        fallbackReason: 'LLM 未返回内容，已回退本地引擎',
      };
    } catch (error) {
      return {
        outline: local,
        engine: 'local_studio',
        fallbackReason: `LLM 大纲生成失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  return { outline: local, engine: 'local_studio' };
}

/* -------------------------------------------------------------------------- */
/* Episode script from outline                                                 */
/* -------------------------------------------------------------------------- */

export interface GenerateEpisodeScriptInput {
  episodeNumber: number;
  customNotes?: string;
}

export interface EpisodeScriptResult {
  episodeNumber: number;
  title: string;
  scriptText: string;
  engine: 'llm' | 'local_studio';
  fallbackReason?: string;
}

function pickSceneLocations(
  episode: OutlineEpisodeSynopsis,
  outline: ProjectOutline,
): string[] {
  const locations = [
    ...episode.keyLocations,
    ...outline.episodes
      .filter((item) => item.episodeNumber === episode.episodeNumber - 1)
      .flatMap((item) => item.keyLocations),
    ...outline.assetHints.filter((hint) => hint.type === 'scene').map((hint) => hint.name),
  ].filter((location, index, arr) => location && arr.indexOf(location) === index);
  while (locations.length < 3) {
    locations.push(['主场景', '走廊', '天台'][locations.length] ?? `场景${locations.length + 1}`);
  }
  return locations.slice(0, 3);
}

function pickCharacters(episode: OutlineEpisodeSynopsis, outline: ProjectOutline): string[] {
  const names = [
    ...episode.keyCharacters,
    ...outline.characters.map((character) => character.name),
  ].filter((name, index, arr) => name && arr.indexOf(name) === index);
  if (names.length === 0) names.push('沈知夏', '顾砚舟');
  if (names.length === 1) names.push('顾砚舟');
  return names.slice(0, 4);
}

function buildLocalEpisodeScript(
  project: Project,
  outline: ProjectOutline,
  episode: OutlineEpisodeSynopsis,
  input: GenerateEpisodeScriptInput,
): string {
  const previous = outline.episodes.find((item) => item.episodeNumber === episode.episodeNumber - 1);
  const next = outline.episodes.find((item) => item.episodeNumber === episode.episodeNumber + 1);
  const [lead, other, rival = other] = pickCharacters(episode, outline);
  const [locA, locB, locC] = pickSceneLocations(episode, outline);
  const title = episode.title || `第${episode.episodeNumber}集`;
  const lines: string[] = [];
  lines.push(`《${project.title}》第${episode.episodeNumber}集 ${title}`);
  lines.push('');
  lines.push(`第${episode.episodeNumber}-1场 · 内景 · ${locA} · 夜`);
  lines.push(
    `【开场钩子】暴雨敲打落地窗，${lead}浑身湿透冲进${locA}，手中紧攥着那份改变命运的证据，${other}正背对她站在阴影里。`,
  );
  lines.push(
    `${previous ? `闪回上一集卡点：${truncate(previous.cliffhanger, 80)}。` : `${lead}与${other}的恩怨，从三年前那场意外开始。`}`,
  );
  lines.push(`${other}（冷声）：这么晚来找我，是想通了，还是走投无路了？`);
  lines.push(`${lead}（克制）：我来只为一件事，把属于我的东西还回来。`);
  lines.push(`${other}（逼近一步）：你以为凭你手里那点东西，就能扳倒${rival}？`);
  lines.push(`${lead}（抬眼直视）：试试看。`);
  lines.push('两人之间的空气仿佛凝固，窗外一道闪电照亮彼此眼底的锋芒。');
  lines.push('');
  lines.push(`第${episode.episodeNumber}-2场 · 内景 · ${locB} · 夜`);
  lines.push(`${rival}正在${locB}与神秘人低声交谈，桌上摊着那份关键文件。`);
  lines.push(`${rival}（冷笑）：只要过了今晚，${lead}就再也没有翻身的机会。`);
  lines.push(`神秘人（犹豫）：可万一她真的拿到证据……`);
  lines.push(`${rival}（打断）：那就让她永远开不了口。`);
  lines.push(`门缝外，${other}悄悄收起手机，屏幕上是刚刚录下的完整对话。`);
  lines.push(`${other}（低声）：原来当年的事，真的是你做的。`);
  lines.push('');
  lines.push(`第${episode.episodeNumber}-3场 · 内景 · ${locC} · 夜`);
  lines.push(`${lead}与${other}在${locC}汇合，两人将各自掌握的线索摊开对照。`);
  lines.push(`${lead}（震惊）：你早就知道真相，为什么一直瞒着我？`);
  lines.push(`${other}（沉声）：因为我想亲手把属于你的东西，一样一样拿回来。`);
  lines.push(`${lead}（沉默片刻）：那我们现在的目标一致。`);
  lines.push(`${other}（点头）：明天宴会厅，${rival}会当众宣布那份协议，这是我们唯一的机会。`);
  lines.push(`两人对视，误会冰释，并肩走向夜色深处。`);
  lines.push('');
  lines.push(`${lead}（画外音）：明天，所有欠我的，我都会连本带利讨回来。`);
  lines.push(
    `【集尾卡点】就在此时，${lead}的手机突然亮起，匿名短信只有一行字：${
      episode.cliffhanger ||
      (next ? truncate(next.summary, 60) : `${rival}已经知道你们联手了。`)
    }`,
  );
  if (input.customNotes?.trim()) {
    lines.push('');
    lines.push(`【编剧备注】${input.customNotes.trim()}`);
  }
  return lines.join('\n');
}

export async function generateEpisodeScriptFromOutline(
  project: Project,
  outline: ProjectOutline,
  input: GenerateEpisodeScriptInput,
  settings: ProviderSettings,
): Promise<EpisodeScriptResult> {
  const episodeNumber = Math.max(1, Math.round(input.episodeNumber || 1));
  const episode =
    outline.episodes.find((item) => item.episodeNumber === episodeNumber) ??
    outline.episodes[episodeNumber - 1];
  if (!episode) {
    throw new Error(`大纲中缺少第 ${episodeNumber} 集的梗概`);
  }
  const title = episode.title || `第${episodeNumber}集`;
  const localText = buildLocalEpisodeScript(project, outline, episode, input);
  if (settings.mode === 'hybrid' && llmReady(settings)) {
    try {
      const previous = outline.episodes.find((item) => item.episodeNumber === episodeNumber - 1);
      const next = outline.episodes.find((item) => item.episodeNumber === episodeNumber + 1);
      const characterLines = outline.characters
        .map(
          (character: OutlineCharacterSummary) =>
            `- ${character.name}（${character.role}）：动机 ${character.motivation}；弧光 ${character.arc}；外形 ${character.appearanceHint ?? '按定妆'}`,
        )
        .join('\n');
      const reply = await tryLlmChat(settings, {
        system: resolveAgentPrompt('script_writer', settings),
        user: [
          `请为短剧《${project.title}》撰写第 ${episodeNumber} 集《${title}》的完整分集剧本。`,
          `本集梗概：${episode.summary}`,
          `本集集尾卡点：${episode.cliffhanger}`,
          previous ? `前集悬念：${previous.cliffhanger}` : '',
          next ? `下集走向：${next.summary}` : '',
          `主要场景：${episode.keyLocations.join('、') || '按剧情需要'}`,
          `人物小传：\n${characterLines}`,
          input.customNotes ? `额外要求：${input.customNotes}` : '',
          '格式要求：场次头「第N-M场 · 内景/外景 · 地点 · 夜/日」；动作描写独立成行；对白「角色（情绪）：台词」；第一场体现黄金3秒开场钩子；最后一场以强悬念卡点收尾；至少 3 场戏。',
        ]
          .filter(Boolean)
          .join('\n'),
        temperature: 0.7,
        maxTokens: 4000,
        timeoutMs: 60000,
      });
      if (reply && reply.trim().length > 20) {
        return {
          episodeNumber,
          title,
          scriptText: reply.trim(),
          engine: 'llm',
        };
      }
      return {
        episodeNumber,
        title,
        scriptText: localText,
        engine: 'local_studio',
        fallbackReason: 'LLM 未返回有效剧本文本，已回退本地引擎',
      };
    } catch (error) {
      return {
        episodeNumber,
        title,
        scriptText: localText,
        engine: 'local_studio',
        fallbackReason: `LLM 剧本生成失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  return {
    episodeNumber,
    title,
    scriptText: localText,
    engine: 'local_studio',
  };
}
