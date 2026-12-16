import type {
  ActorInfo,
  AspectRatio,
  Asset,
  CameraMove,
  CreateAssetInput,
  DialogueLine,
  Project,
  ShotSize,
  ShotStatus,
  StudioRole,
} from '@drama-mesh/shared';
import type { MediaStore } from '../lib/media.js';
import { nowIso } from '../lib/common.js';
import type { CreateSceneData, CreateShotData, StudioStore } from './store.js';
import { renderAssetCard, renderShotFrame } from '../engines/visual-renderer.js';

export interface SeedResult {
  seeded: boolean;
  projectId?: string;
}

const SEED_ACTOR: ActorInfo = {
  name: '系统种子',
  role: 'director',
  color: '#F59E0B',
};

const SEED_STYLE = 'cyberpunk-neon-noir';
const SEED_ASPECT: AspectRatio = '9:16';

function dialogue(speaker: string, emotion: string, text: string): Omit<DialogueLine, 'id'> {
  return { speaker, emotion, text };
}

/** Full showcase seed used on a fresh data directory. */
export async function seedIfEmpty(store: StudioStore, media: MediaStore): Promise<SeedResult> {
  if (store.listProjects().length > 0) return { seeded: false };

  const { project } = store.createProject(
    {
      title: '霓虹回响：第01集·雨夜契约',
      logline:
        '暴雨夜，记忆修复师林晚在自家当铺收到一枚不该存在的记忆晶片「回声」。神秘委托人陆沉踏雨而来，开出的条件是——用她封存十年的那场雨夜记忆来换。',
      genre: '赛博悬疑 · 都市情感',
      visualStyle: SEED_STYLE,
      aspectRatio: SEED_ASPECT,
    },
    SEED_ACTOR.name,
  );

  const episodes = store.listEpisodes(project.id);
  const episode = episodes[0]!;
  store.updateEpisode(episode.id, {
    title: '雨夜契约',
    synopsis:
      '一场暴雨把两个各怀秘密的人困在记忆当铺。晶片「回声」开始自动回放，而追踪它的夜巡信号正逼近旧城。',
    bgmVolume: 0.72,
  });
  const updatedEpisode = store.getEpisode(episode.id)!;

  /* ------------------------------ Scenes ------------------------------- */
  const sceneSeeds: CreateSceneData[] = [
    {
      heading: '内景 · 林晚的记忆当铺 · 夜',
      location: '林晚的记忆当铺',
      timeOfDay: '夜',
      action:
        '暴雨敲打落地玻璃。旧城街角的记忆当铺里，暖黄灯牌与青色全息烟雾交错。林晚站在修复台前，指尖悬在一枚虹彩晶片上方。晶片突然自行亮起，投射出一段不属于任何客户的雨夜画面——天桥、黑伞、一个模糊的背影。',
      dialogueLines: [
        dialogue('林晚', '疑惑', '这段记忆……不是你的。'),
        dialogue('林晚', '警觉', '谁把它放进来的？'),
      ],
      hookTag: '开局钩子',
      notes: '开场 30 秒内完成世界设定、主角身份和「回声」晶片的悬念铺垫。',
    },
    {
      heading: '外景 · 霓虹天桥 · 雨夜',
      location: '霓虹天桥',
      timeOfDay: '夜',
      action:
        '林晚撑起黑伞冲进雨幕，在连接旧城与新城的人行天桥上被陆沉拦下。霓虹招牌倒映在积水里，陆沉的大衣下摆滴着水。他认得林晚手中的「回声」，也认得她。',
      dialogueLines: [
        dialogue('陆沉', '低沉', '把「回声」交出来，林小姐。它不属于你，也不属于我。'),
        dialogue('林晚', '戒备', '先告诉我，那晚雨里到底藏着谁的记忆。'),
        dialogue('陆沉', '克制', '……藏着你亲手删掉的那一段。'),
      ],
      hookTag: '人物关系转折',
      notes: '双人对峙核心场，伞与晶片是构图视觉锚点。',
    },
    {
      heading: '内景 · 数据黑市 · 夜',
      location: '数据黑市',
      timeOfDay: '夜',
      action:
        '废弃地铁站改造的地下黑市，摊位挂满闪烁的神经接口与二手记忆芯片。阿澈从人群里挤过来，把便携终端举到林晚面前：夜巡信号正在锁定「回声」。三人穿过蒸汽与霓虹交织的通道，身后追兵逼近。',
      dialogueLines: [
        dialogue('阿澈', '急促', '有人在追踪晶片的信号！快走！'),
        dialogue('林晚', '决断', '阿澈，把回放权限打开——我要现在就看。'),
        dialogue('陆沉', '压迫', '你确定？看过之后，就再也删不掉了。'),
      ],
      hookTag: '危机升级 · 结尾悬念',
      notes: '用推轨与手持感镜头制造追逐紧迫感，结尾停在 ECU 晶片回放启动。',
    },
  ];
  const scenes = sceneSeeds.map((scene) => store.createScene(updatedEpisode.id, scene, SEED_ACTOR.name));

  /* ------------------------------ Assets ------------------------------- */
  const assetSeeds: CreateAssetInput[] = [
    {
      type: 'character',
      name: '林晚',
      summary: '记忆当铺主理人 · 冷静敏锐的记忆修复师',
      appearancePrompt:
        '27 岁东亚女性，利落及肩黑发，浅灰虹膜，黑色立领机能风衣，颈间银色记忆接口，随身携带黑色长柄伞',
      consistencySeed: 'LINWAN-7F3A',
      voiceProfile: '冷静克制的年轻女声，语速偏慢，句尾略微压低',
      referenceImageUrl: '',
      wardrobes: [
        {
          name: '雨夜霓虹风衣',
          description: '黑色防水长风衣 + 青色发光内衬 + 银色记忆接口',
        },
        {
          name: '记忆修复师工装',
          description: '米灰衬衫 + 皮质工具腰包 + 护目镜',
        },
        {
          name: '天台便装',
          description: '宽松针织外套 + 霓虹反光条 + 耳骨夹',
        },
      ],
      tags: ['主角', '记忆修复师', '冷感'],
    },
    {
      type: 'character',
      name: '陆沉',
      summary: '神秘委托人 · 前夜巡执行官',
      appearancePrompt:
        '32 岁东亚男性，冷峻轮廓，短黑发，深蓝双排扣长风衣，机械义眼泛着微弱蓝光，黑色高领',
      consistencySeed: 'LUCHEN-2B9C',
      voiceProfile: '低沉磁性男声，语速平稳，压迫感强',
      referenceImageUrl: '',
      wardrobes: [
        {
          name: '雨夜契约大衣',
          description: '深蓝双排扣长风衣 + 黑色高领 + 金属义眼',
        },
        {
          name: '夜巡旧制服',
          description: '暗灰战术风衣 + 旧徽章 + 皮质手套',
        },
      ],
      tags: ['男主', '委托人', '危险'],
    },
    {
      type: 'character',
      name: '阿澈',
      summary: '地下黑客 · 记忆当铺的常驻技术支援',
      appearancePrompt:
        '19 岁少年，蓬松银灰短发，圆框护目镜，亮橙色机能短夹克，手指缠着数据贴片',
      consistencySeed: 'ACHE-9D21',
      voiceProfile: '清亮快速的少年音，略带电流感的俏皮尾音',
      referenceImageUrl: '',
      wardrobes: [
        {
          name: '黑客机能夹克',
          description: '亮橙短夹克 + 数据线耳机 + 荧光手套',
        },
        {
          name: '黑市伪装',
          description: '灰色连帽卫衣 + 半脸面罩 + 便携终端',
        },
      ],
      tags: ['助手', '黑客', '少年感'],
    },
    {
      type: 'scene',
      name: '记忆当铺·内景',
      summary: '雨夜里的老式当铺，陈列发光的记忆晶片，暖黄灯与青色全息烟雾交错',
      appearancePrompt:
        '复古木质柜台，玻璃罐中漂浮着记忆光片，全息广告悬浮在半空，雨滴沿玻璃窗滑落，青橙对比光',
      consistencySeed: 'SHOP-001',
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['主场景', '室内', '暖黄与青光'],
    },
    {
      type: 'scene',
      name: '霓虹天桥·雨夜',
      summary: '连接旧城与新城的人行天桥，霓虹招牌倒映在积水路面，交接晶片的秘密地点',
      appearancePrompt:
        '高架人行天桥横跨雨夜街道，两侧是密集霓虹招牌与全息广告，积水倒影，雨丝斜落，冷青与洋红光',
      consistencySeed: 'BRIDGE-002',
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['主场景', '外景', '霓虹雨夜'],
    },
    {
      type: 'scene',
      name: '数据黑市·地下',
      summary: '废弃地铁站改造的地下黑市，摊位挂满闪烁的神经接口和二手记忆芯片，蒸汽与霓虹交织',
      appearancePrompt:
        '废弃地铁站台，密密麻麻的摊位上悬挂神经接口与芯片，蒸汽从地缝涌出，霓虹灯牌与电缆垂落，人群剪影',
      consistencySeed: 'MARKET-003',
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['主场景', '地下', '高压迫感'],
    },
    {
      type: 'prop',
      name: '黑伞·记忆接口',
      summary: '黑色长柄伞，伞骨内嵌微型记忆读取器，雨滴落在伞面会泛出青色微光',
      appearancePrompt: '黑色长柄伞，伞骨有青色电路微光，伞尖挂着雨珠，赛博朋克产品概念设计',
      consistencySeed: 'UMBRELLA-01',
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['关键道具', '雨夜'],
    },
    {
      type: 'prop',
      name: '记忆晶片·「回声」',
      summary: '拇指大小的虹彩晶片，内部封存着一段无法删除的雨夜记忆',
      appearancePrompt: '拇指大小的六边形虹彩晶片，内部有流动的青色与洋红记忆光丝，强对比微距产品图',
      consistencySeed: 'CHIP-ECHO-7',
      voiceProfile: '',
      referenceImageUrl: '',
      wardrobes: [],
      tags: ['核心道具', '麦高芬'],
    },
  ];
  const assets = assetSeeds.map((asset) => store.createAsset(project.id, asset, SEED_ACTOR.name));
  const assetByName = new Map(assets.map((asset) => [asset.name, asset]));
  const ids = (...names: string[]): string[] =>
    names.map((name) => assetByName.get(name)?.id).filter((id): id is string => Boolean(id));

  /* ------------------------------- Shots ------------------------------- */
  interface ShotSeed extends Omit<CreateShotData, 'orderIndex' | 'status'> {
    status: ShotStatus;
    assigneeName?: string;
    assigneeRole?: StudioRole;
  }
  const shotSeeds: ShotSeed[] = [
    {
      sceneId: scenes[0]!.id,
      title: '雨夜当铺·不安的预兆',
      shotSize: 'EWS' as ShotSize,
      cameraMove: 'push_in' as CameraMove,
      durationSec: 3.5,
      transition: 'fade_in',
      visualPrompt:
        '暴雨中的旧城街角，记忆当铺暖黄灯牌在霓虹雨幕中闪烁，镜头缓缓推近玻璃橱窗，雨丝倾斜落下',
      negativePrompt: '过曝，低清晰度，杂乱文字水印',
      dialogue: '',
      emotion: '压抑 · 悬念',
      boundAssetIds: ids('记忆当铺·内景', '黑伞·记忆接口'),
      status: 'approved',
      assigneeName: '分镜师·阿树',
      assigneeRole: 'storyboard',
    },
    {
      sceneId: scenes[0]!.id,
      title: '林晚的修复台',
      shotSize: 'CU' as ShotSize,
      cameraMove: 'track' as CameraMove,
      durationSec: 3.0,
      transition: 'cut',
      visualPrompt:
        '林晚站在记忆当铺修复台前，青色晶片微光映在她冷峻的侧脸，眼神从疑惑转为警觉，背景暖黄灯光虚化',
      negativePrompt: '表情夸张，肢体畸形，现代手机',
      dialogue: '这段记忆……不是你的。',
      speakerAssetId: assetByName.get('林晚')!.id,
      emotion: '疑惑 → 警觉',
      boundAssetIds: ids('林晚', '记忆晶片·「回声」', '记忆当铺·内景'),
      status: 'approved',
      assigneeName: '分镜师·阿树',
      assigneeRole: 'storyboard',
    },
    {
      sceneId: scenes[1]!.id,
      title: '天桥交接',
      shotSize: 'MS' as ShotSize,
      cameraMove: 'pan_left' as CameraMove,
      durationSec: 3.2,
      transition: 'cut',
      visualPrompt:
        '雨夜霓虹天桥中央，林晚撑黑伞与陆沉对峙，霓虹倒影在积水里碎裂，两人之间递出虹彩记忆晶片',
      negativePrompt: '晴天，干燥地面，人物过度靠近',
      dialogue: '把「回声」交出来，陆先生。',
      speakerAssetId: assetByName.get('林晚')!.id,
      emotion: '戒备 · 对峙',
      boundAssetIds: ids('林晚', '陆沉', '霓虹天桥·雨夜', '黑伞·记忆接口', '记忆晶片·「回声」'),
      status: 'review',
      assigneeName: '导演·老陈',
      assigneeRole: 'director',
    },
    {
      sceneId: scenes[1]!.id,
      title: '陆沉的条件',
      shotSize: 'OTS' as ShotSize,
      cameraMove: 'track' as CameraMove,
      durationSec: 3.4,
      transition: 'cut',
      visualPrompt:
        '越过林晚肩头看陆沉，雨滴顺着他的深蓝大衣滴落，义眼微光闪烁，身后霓虹招牌在雨幕中晕开',
      negativePrompt: '扁平光线，无景深，表情呆板',
      dialogue: '先告诉我，那晚雨里到底藏着谁的记忆。',
      speakerAssetId: assetByName.get('陆沉')!.id,
      emotion: '克制 · 试探',
      boundAssetIds: ids('陆沉', '林晚', '霓虹天桥·雨夜'),
      status: 'in_progress',
      assigneeName: '分镜师·阿树',
      assigneeRole: 'storyboard',
    },
    {
      sceneId: scenes[2]!.id,
      title: '黑市追踪',
      shotSize: 'WS' as ShotSize,
      cameraMove: 'pan_right' as CameraMove,
      durationSec: 3.0,
      transition: 'cut',
      visualPrompt:
        '数据黑市狭窄通道，阿澈举着便携终端冲到林晚身边，摊位霓虹与蒸汽在身后翻涌，远处夜巡红光逼近',
      negativePrompt: '空旷无人，白天，秩序整洁',
      dialogue: '有人在追踪晶片的信号！快走！',
      speakerAssetId: assetByName.get('阿澈')!.id,
      emotion: '急促 · 危机',
      boundAssetIds: ids('阿澈', '林晚', '数据黑市·地下', '记忆晶片·「回声」'),
      status: 'revision',
      assigneeName: '导演·老陈',
      assigneeRole: 'director',
    },
    {
      sceneId: scenes[2]!.id,
      title: '回声启动',
      shotSize: 'ECU' as ShotSize,
      cameraMove: 'tilt_up' as CameraMove,
      durationSec: 2.8,
      transition: 'fade_out',
      visualPrompt:
        '极特写：林晚的瞳孔中倒映出虹彩晶片的回放画面——雨夜天桥与一把黑伞，虹膜被青色数据光丝环绕',
      negativePrompt: '模糊眼睛，卡通化，无高光',
      dialogue: '……记忆，正在回放。',
      speakerAssetId: assetByName.get('林晚')!.id,
      emotion: '震惊 · 宿命',
      boundAssetIds: ids('林晚', '记忆晶片·「回声」', '霓虹天桥·雨夜'),
      status: 'draft',
    },
  ];
  let shots = shotSeeds.map((seed) => {
    const { assigneeName, assigneeRole, ...createData } = seed;
    const shot = store.createShot(updatedEpisode.id, createData, SEED_ACTOR.name);
    if (assigneeName && assigneeRole) {
      return store.updateShot(shot.id, { assigneeName, assigneeRole }, SEED_ACTOR.name)!;
    }
    return shot;
  });

  /* -------------------- Real generated seed media (PNG) ----------------- */
  const projectNow = store.getProject(project.id)!;
  // Asset reference cards (characters / scenes / props) rendered as real PNG.
  for (const asset of store.listAssets(project.id)) {
    try {
      const rendered = renderAssetCard({ project: projectNow, asset });
      const saved = media.saveBuffer(rendered.buffer, '.png', 'seed_asset_');
      store.updateAsset(asset.id, { referenceImageUrl: saved.url }, SEED_ACTOR.name);
    } catch (error) {
      console.warn(`[seed] failed to render asset card ${asset.name}:`, error);
    }
  }

  // First frame PNG for every seeded shot.
  const updatedAssets = store.listAssets(project.id);
  const assetMap = new Map(updatedAssets.map((asset) => [asset.id, asset]));
  for (const shot of store.listShotsByEpisode(updatedEpisode.id)) {
    try {
      const bound = shot.boundAssetIds
        .map((id) => assetMap.get(id))
        .filter((asset): asset is Asset => Boolean(asset));
      const scene = shot.sceneId ? store.getScene(shot.sceneId) : null;
      const rendered = renderShotFrame({
        project: projectNow,
        shot,
        boundAssets: bound,
        frame: 'start',
        scene,
      });
      const saved = media.saveBuffer(rendered.buffer, '.png', 'seed_frame_');
      store.updateShot(shot.id, { startFrameUrl: saved.url }, SEED_ACTOR.name);
    } catch (error) {
      console.warn(`[seed] failed to render first frame for shot ${shot.title}:`, error);
    }
  }
  shots = store.listShotsByEpisode(updatedEpisode.id);

  /* --------------------------- Review pins ----------------------------- */
  const pinSeeds: Array<{
    shotIndex: number;
    frameTarget: 'start' | 'end';
    xPercent: number;
    yPercent: number;
    content: string;
    authorName: string;
    authorRole: StudioRole;
    authorColor: string;
    resolved: boolean;
  }> = [
    {
      shotIndex: 1,
      frameTarget: 'start',
      xPercent: 61,
      yPercent: 36,
      content: '林晚的眼神再坚定一点，虹膜里的青光加强，保留冷感。',
      authorName: '导演·老陈',
      authorRole: 'director',
      authorColor: '#F59E0B',
      resolved: false,
    },
    {
      shotIndex: 1,
      frameTarget: 'end',
      xPercent: 34,
      yPercent: 68,
      content: '尾帧要让观众看清晶片在发光，可以给一点洋红边缘光。',
      authorName: '美术·Momo',
      authorRole: 'artist',
      authorColor: '#EC4899',
      resolved: false,
    },
    {
      shotIndex: 2,
      frameTarget: 'start',
      xPercent: 48,
      yPercent: 46,
      content: '天桥霓虹倒影压暗 10%，把人物剪影从背景里提出来。',
      authorName: '剪辑·Zoe',
      authorRole: 'editor',
      authorColor: '#8B5CF6',
      resolved: true,
    },
    {
      shotIndex: 4,
      frameTarget: 'start',
      xPercent: 72,
      yPercent: 58,
      content: '阿澈冲进来的动势很好，下一版在终端屏幕加一条红色警报线。',
      authorName: '导演·老陈',
      authorRole: 'director',
      authorColor: '#F59E0B',
      resolved: false,
    },
  ];
  for (const seed of pinSeeds) {
    const shot = shots[seed.shotIndex];
    if (!shot) continue;
    const pin = store.createPin(
      shot.id,
      {
        frameTarget: seed.frameTarget,
        xPercent: seed.xPercent,
        yPercent: seed.yPercent,
        content: seed.content,
      },
      { name: seed.authorName, role: seed.authorRole, color: seed.authorColor },
    );
    if (seed.resolved) {
      store.updatePin(pin.id, { resolved: true });
    }
  }

  /* -------------------------- Activity & chat -------------------------- */
  const activitySeeds: Array<{ actionType: string; summary: string; role: StudioRole; name: string; color: string }> = [
    {
      actionType: 'project_created',
      summary: '创建示例项目《霓虹回响：第01集·雨夜契约》',
      role: 'director',
      name: '系统种子',
      color: '#F59E0B',
    },
    {
      actionType: 'ai_breakdown',
      summary: '拆解出 3 场戏、3 个角色、3 个场景、2 件关键道具与 6 个分镜',
      role: 'writer',
      name: '编剧·苏苏',
      color: '#3B82F6',
    },
    {
      actionType: 'frame_generated',
      summary: '为 6 个分镜批量生成首帧，统一「赛博霓虹黑色电影」风格与 9:16 画幅',
      role: 'artist',
      name: '美术·Momo',
      color: '#EC4899',
    },
    {
      actionType: 'pin_created',
      summary: '导演·老陈 在第 3 镜首帧留下审片批注：眼神再坚定一点',
      role: 'director',
      name: '导演·老陈',
      color: '#F59E0B',
    },
    {
      actionType: 'shot_claimed',
      summary: '分镜师·阿树 认领了第 4 镜「陆沉的条件」并开始绘制',
      role: 'storyboard',
      name: '分镜师·阿树',
      color: '#10B981',
    },
  ];
  for (const seed of activitySeeds) {
    store.addActivity({
      projectId: project.id,
      actor: { name: seed.name, role: seed.role, color: seed.color },
      actionType: seed.actionType,
      summary: seed.summary,
      entityType: seed.actionType.includes('project') ? 'project' : undefined,
    });
  }
  store.addChat({
    projectId: project.id,
    actor: { name: '导演·老陈', role: 'director', color: '#F59E0B' },
    content: '大家先看第 3 镜「天桥交接」的首帧，霓虹倒影的氛围很好，但人物剪影还可以再狠一点。批注已经打在对应帧上了。',
  });
  store.addChat({
    projectId: project.id,
    actor: { name: '分镜师·阿树', role: 'storyboard', color: '#10B981' },
    content: '收到！第 4 镜我认领了，今晚把陆沉的 OTS 构图调整完就提交审片。',
  });

  void nowIso;
  void project;
  return { seeded: true, projectId: (await Promise.resolve(store.getProject(project.id)))!.id };
}
