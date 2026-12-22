/**
 * DramaMesh — Core domain model & shared DTO contracts.
 * Mirrors docs/ARCHITECTURE.md §3 (Data model) and §4/§5 DTO shapes.
 * All ids are short nanoid/uuid strings, all timestamps are ISO-8601 strings.
 */

/* -------------------------------------------------------------------------- */
/* Enum value tuples (single source of truth for TS types & Zod schemas)       */
/* -------------------------------------------------------------------------- */

export const STUDIO_ROLE_VALUES = [
  'director',
  'writer',
  'artist',
  'storyboard',
  'editor',
] as const;

export const ASPECT_RATIO_VALUES = ['9:16', '16:9', '3:4'] as const;
export const SHOT_STATUS_VALUES = [
  'draft',
  'in_progress',
  'review',
  'revision',
  'approved',
] as const;
export const ASSET_TYPE_VALUES = ['character', 'scene', 'prop'] as const;
export const SHOT_SIZE_VALUES = ['ECU', 'CU', 'MS', 'WS', 'EWS', 'OTS', 'POV'] as const;
export const CAMERA_MOVE_VALUES = [
  'static',
  'push_in',
  'pull_out',
  'pan_left',
  'pan_right',
  'track',
  'tilt_up',
] as const;
export const STUDIO_TAB_VALUES = [
  'hall',
  'script',
  'assets',
  'storyboard',
  'timeline',
] as const;
export const ENTITY_TYPE_VALUES = ['scene', 'shot', 'asset'] as const;
export const FRAME_TARGET_VALUES = ['start', 'end'] as const;
export const RENDER_JOB_TYPE_VALUES = [
  'episode_mp4',
  'shot_video',
  'batch_frames',
  'batch_videos',
  'batch_audio',
  'batch_assets',
] as const;
export const RENDER_JOB_STATUS_VALUES = ['queued', 'running', 'completed', 'failed'] as const;
export const PROVIDER_MODE_VALUES = ['local_studio', 'hybrid'] as const;
export const SHOT_MEDIA_KIND_VALUES = ['start_frame', 'end_frame', 'video', 'audio'] as const;
export const EXPORT_RESOLUTION_VALUES = ['720p', '1080p'] as const;
export const EXPORT_FPS_VALUES = [25, 30] as const;
export const AUDIO_OVERFLOW_POLICY_VALUES = ['extend', 'trim'] as const;
export const TRANSITION_VALUES = [
  'cut',
  'fade',
  'dissolve',
  'wipe',
  'whip_pan',
  'match_cut',
  'zoom',
] as const;
export const VIDEO_ASYNC_MODE_VALUES = ['auto', 'sync', 'async'] as const;
export const BATCH_SHOT_TARGET_VALUES = ['start_frame', 'end_frame', 'video', 'audio'] as const;
export const REFERENCE_VIEW_KIND_VALUES = [
  'front_anchor',
  'closeup',
  'side_90',
  'back',
  'detail',
] as const;
export const STAGING_FACING_VALUES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export const STAGING_POSTURE_VALUES = [
  'standing',
  'sitting',
  'lying',
  'walking',
  'crouching',
] as const;
export const STAGING_ACTOR_KIND_VALUES = ['character', 'prop', 'camera'] as const;
export const QUALITY_SEVERITY_VALUES = ['error', 'warning', 'info'] as const;
export const QUALITY_STAGE_VALUES = [
  'outline',
  'script',
  'assets',
  'storyboard',
  'timeline',
] as const;
export const PROVIDER_PRESET_KINDS = [
  'opencode_go',
  'siliconflow',
  'compshare',
  'qiniu_ai',
  'openai',
  'jimeng_seedance',
  'minimax_h3',
  'bailian_wan',
  'kling',
  'comfyui',
] as const;
export const AGENT_ROLE_VALUES = [
  'outline_architect',
  'script_writer',
  'art_director',
  'storyboard_director',
  'quality_reviewer',
] as const;
export const AGENT_CREW_OPERATION_VALUES = [
  'create_scene',
  'update_scene',
  'create_asset',
  'update_asset',
  'create_shot',
  'update_shot',
  'reorder_shots',
  'update_outline',
] as const;
export const AGENT_CREW_STEP_STATUS_VALUES = [
  'pending',
  'running',
  'completed',
  'failed',
] as const;
export const BENCHMARK_PACING_TAG_VALUES = ['fast', 'medium', 'slow'] as const;

export type StudioRole = (typeof STUDIO_ROLE_VALUES)[number];
export type AspectRatio = (typeof ASPECT_RATIO_VALUES)[number];
export type ShotStatus = (typeof SHOT_STATUS_VALUES)[number];
export type AssetType = (typeof ASSET_TYPE_VALUES)[number];
export type ShotSize = (typeof SHOT_SIZE_VALUES)[number];
export type CameraMove = (typeof CAMERA_MOVE_VALUES)[number];
export type StudioTab = (typeof STUDIO_TAB_VALUES)[number];
export type EntityType = (typeof ENTITY_TYPE_VALUES)[number];
export type FrameTarget = (typeof FRAME_TARGET_VALUES)[number];
export type RenderJobType = (typeof RENDER_JOB_TYPE_VALUES)[number];
export type RenderJobStatus = (typeof RENDER_JOB_STATUS_VALUES)[number];
export type ProviderMode = (typeof PROVIDER_MODE_VALUES)[number];
export type ShotMediaKind = (typeof SHOT_MEDIA_KIND_VALUES)[number];
export type ExportResolution = (typeof EXPORT_RESOLUTION_VALUES)[number];
export type ExportFps = (typeof EXPORT_FPS_VALUES)[number];
export type AudioOverflowPolicy = (typeof AUDIO_OVERFLOW_POLICY_VALUES)[number];
export type TransitionType = (typeof TRANSITION_VALUES)[number];
export type VideoAsyncMode = (typeof VIDEO_ASYNC_MODE_VALUES)[number];
export type BatchShotTarget = (typeof BATCH_SHOT_TARGET_VALUES)[number];
export type ReferenceViewKind = (typeof REFERENCE_VIEW_KIND_VALUES)[number];
export type StagingFacing = (typeof STAGING_FACING_VALUES)[number];
export type StagingPosture = (typeof STAGING_POSTURE_VALUES)[number];
export type StagingActorKind = (typeof STAGING_ACTOR_KIND_VALUES)[number];
export type QualitySeverity = (typeof QUALITY_SEVERITY_VALUES)[number];
export type QualityStage = (typeof QUALITY_STAGE_VALUES)[number];
export type ProviderPresetKind = (typeof PROVIDER_PRESET_KINDS)[number];
export type AgentRoleKey = (typeof AGENT_ROLE_VALUES)[number];
export type AgentCrewOperationKind = (typeof AGENT_CREW_OPERATION_VALUES)[number];
export type AgentCrewStepStatus = (typeof AGENT_CREW_STEP_STATUS_VALUES)[number];
export type BenchmarkPacingTag = (typeof BENCHMARK_PACING_TAG_VALUES)[number];

/* -------------------------------------------------------------------------- */
/* Display metadata constants                                                  */
/* -------------------------------------------------------------------------- */

export interface EnumOption<T extends string> {
  value: T;
  /** Chinese display label */
  label: string;
  /** English display label */
  labelEn: string;
}

export interface StudioRoleMeta {
  role: StudioRole;
  /** Chinese display label */
  label: string;
  /** English display label */
  labelEn: string;
  /** Default badge color (dark-theme friendly, high contrast) */
  color: string;
}

export const STUDIO_ROLES: readonly StudioRoleMeta[] = [
  { role: 'director', label: '导演', labelEn: 'Director', color: '#F97316' },
  { role: 'writer', label: '编剧', labelEn: 'Writer', color: '#22D3EE' },
  { role: 'artist', label: '美术', labelEn: 'Artist', color: '#A78BFA' },
  { role: 'storyboard', label: '分镜师', labelEn: 'Storyboard', color: '#34D399' },
  { role: 'editor', label: '剪辑后期', labelEn: 'Editor', color: '#F472B6' },
];

export function getStudioRoleMeta(role: StudioRole): StudioRoleMeta {
  const found = STUDIO_ROLES.find((item) => item.role === role);
  if (!found) {
    return { role, label: role, labelEn: role, color: '#94A3B8' };
  }
  return found;
}

export const SHOT_SIZES: readonly EnumOption<ShotSize>[] = [
  { value: 'ECU', label: '大特写', labelEn: 'Extreme Close-Up' },
  { value: 'CU', label: '特写', labelEn: 'Close-Up' },
  { value: 'MS', label: '中景', labelEn: 'Medium Shot' },
  { value: 'WS', label: '全景', labelEn: 'Wide Shot' },
  { value: 'EWS', label: '大远景', labelEn: 'Extreme Wide Shot' },
  { value: 'OTS', label: '过肩镜头', labelEn: 'Over-the-Shoulder' },
  { value: 'POV', label: '主观视角', labelEn: 'Point of View' },
];

export const CAMERA_MOVES: readonly EnumOption<CameraMove>[] = [
  { value: 'static', label: '固定镜头', labelEn: 'Static' },
  { value: 'push_in', label: '推镜', labelEn: 'Push In' },
  { value: 'pull_out', label: '拉镜', labelEn: 'Pull Out' },
  { value: 'pan_left', label: '左摇', labelEn: 'Pan Left' },
  { value: 'pan_right', label: '右摇', labelEn: 'Pan Right' },
  { value: 'track', label: '跟拍', labelEn: 'Tracking' },
  { value: 'tilt_up', label: '上摇', labelEn: 'Tilt Up' },
];

export const SHOT_STATUSES: readonly EnumOption<ShotStatus>[] = [
  { value: 'draft', label: '草稿', labelEn: 'Draft' },
  { value: 'in_progress', label: '制作中', labelEn: 'In Progress' },
  { value: 'review', label: '审片中', labelEn: 'In Review' },
  { value: 'revision', label: '需修改', labelEn: 'Revision' },
  { value: 'approved', label: '已通过', labelEn: 'Approved' },
];

export const ASSET_TYPES: readonly EnumOption<AssetType>[] = [
  { value: 'character', label: '角色', labelEn: 'Character' },
  { value: 'scene', label: '场景', labelEn: 'Scene' },
  { value: 'prop', label: '道具', labelEn: 'Prop' },
];

export const TRANSITIONS: readonly EnumOption<TransitionType>[] = [
  { value: 'cut', label: '硬切', labelEn: 'Cut' },
  { value: 'fade', label: '淡入淡出', labelEn: 'Fade' },
  { value: 'dissolve', label: '叠化', labelEn: 'Dissolve' },
  { value: 'wipe', label: '划像', labelEn: 'Wipe' },
  { value: 'whip_pan', label: '甩镜转场', labelEn: 'Whip Pan' },
  { value: 'match_cut', label: '匹配剪辑', labelEn: 'Match Cut' },
  { value: 'zoom', label: '变焦转场', labelEn: 'Zoom' },
];

export const ASPECT_RATIOS: readonly EnumOption<AspectRatio>[] = [
  { value: '9:16', label: '竖屏短剧 9:16', labelEn: 'Vertical 9:16' },
  { value: '16:9', label: '横屏短剧 16:9', labelEn: 'Horizontal 16:9' },
  { value: '3:4', label: '漫剧画幅 3:4', labelEn: 'Comic 3:4' },
];

export interface VisualStylePreset {
  value: string;
  label: string;
  labelEn: string;
  description: string;
}

export const VISUAL_STYLES: readonly VisualStylePreset[] = [
  {
    value: 'cyberpunk-neon-noir',
    label: '赛博霓虹黑色电影',
    labelEn: 'Cyberpunk Neon Noir',
    description: '雨夜霓虹、青橙对比光、电影级浅景深与高质感胶片颗粒。',
  },
  {
    value: 'modern-urban-cinematic',
    label: '都市写实电影',
    labelEn: 'Modern Urban Cinematic',
    description: '现代都市实拍质感，自然光影，克制构图与真实肤质。',
  },
  {
    value: 'anime-cel-shaded',
    label: '日系赛璐璐漫剧',
    labelEn: 'Anime Cel-Shaded',
    description: '高精度赛璐璐上色、干净线稿、情绪化光影与动画电影构图。',
  },
  {
    value: 'chinese-ink-wuxia',
    label: '国风武侠水墨',
    labelEn: 'Chinese Ink Wuxia',
    description: '水墨留白、写意笔触、古典东方美学与飘逸衣袂。',
  },
  {
    value: 'retro-hongkong-film',
    label: '港风复古胶片',
    labelEn: 'Retro Hong Kong Film',
    description: '暖调霓虹、胶片颗粒、复古港片色调与强烈氛围感。',
  },
  {
    value: 'dark-fantasy-concept',
    label: '暗黑奇幻概念',
    labelEn: 'Dark Fantasy Concept',
    description: '史诗级概念设计、戏剧化体积光、厚重材质与冷峻色调。',
  },
];

export const DEFAULT_VISUAL_STYLE = VISUAL_STYLES[0]!.value;

/** 8 high-contrast, dark-theme-friendly collaborator badge colors. */
export const COLLAB_COLORS = [
  '#F97316',
  '#22D3EE',
  '#A78BFA',
  '#34D399',
  '#F472B6',
  '#FACC15',
  '#60A5FA',
  '#FB7185',
] as const;

export const STUDIO_TABS: readonly EnumOption<StudioTab>[] = [
  { value: 'hall', label: '项目大厅', labelEn: 'Project Hall' },
  { value: 'script', label: '剧本工坊', labelEn: 'Script Studio' },
  { value: 'assets', label: '资产定妆库', labelEn: 'Asset Bible' },
  { value: 'storyboard', label: '分镜导演台', labelEn: 'Storyboard' },
  { value: 'timeline', label: '时间轴剪辑', labelEn: 'Timeline' },
];

export const REFERENCE_VIEW_KINDS: readonly EnumOption<ReferenceViewKind>[] = [
  { value: 'front_anchor', label: '正面锚点', labelEn: 'Front Anchor' },
  { value: 'closeup', label: '面部特写', labelEn: 'Close-Up' },
  { value: 'side_90', label: '90°侧面', labelEn: 'Side 90°' },
  { value: 'back', label: '背面', labelEn: 'Back' },
  { value: 'detail', label: '细节特写', labelEn: 'Detail' },
];

export const STAGING_FACINGS: readonly EnumOption<StagingFacing>[] = [
  { value: 'N', label: '北', labelEn: 'North' },
  { value: 'NE', label: '东北', labelEn: 'North-East' },
  { value: 'E', label: '东', labelEn: 'East' },
  { value: 'SE', label: '东南', labelEn: 'South-East' },
  { value: 'S', label: '南', labelEn: 'South' },
  { value: 'SW', label: '西南', labelEn: 'South-West' },
  { value: 'W', label: '西', labelEn: 'West' },
  { value: 'NW', label: '西北', labelEn: 'North-West' },
];

export const STAGING_POSTURES: readonly EnumOption<StagingPosture>[] = [
  { value: 'standing', label: '站立', labelEn: 'Standing' },
  { value: 'sitting', label: '坐姿', labelEn: 'Sitting' },
  { value: 'lying', label: '躺卧', labelEn: 'Lying' },
  { value: 'walking', label: '行走', labelEn: 'Walking' },
  { value: 'crouching', label: '蹲伏', labelEn: 'Crouching' },
];

export const QUALITY_SEVERITIES: readonly EnumOption<QualitySeverity>[] = [
  { value: 'error', label: '错误', labelEn: 'Error' },
  { value: 'warning', label: '警告', labelEn: 'Warning' },
  { value: 'info', label: '提示', labelEn: 'Info' },
];

export const AGENT_ROLES: readonly EnumOption<AgentRoleKey>[] = [
  { value: 'outline_architect', label: '大纲架构师', labelEn: 'Outline Architect' },
  { value: 'script_writer', label: '分集编剧', labelEn: 'Script Writer' },
  { value: 'art_director', label: '美术指导', labelEn: 'Art Director' },
  { value: 'storyboard_director', label: '分镜导演', labelEn: 'Storyboard Director' },
  { value: 'quality_reviewer', label: '质检审片', labelEn: 'Quality Reviewer' },
];

/* -------------------------------------------------------------------------- */
/* Domain entities                                                             */
/* -------------------------------------------------------------------------- */

/* ------------------------------- Outline Bible ----------------------------- */

export interface OutlineCharacterSummary {
  name: string;
  role: string;
  motivation: string;
  arc: string;
  appearanceHint?: string;
  voiceHint?: string;
}

export interface OutlineBeatHook {
  episodeNumber: number;
  timestampHint: string;
  hookType: string;
  summary: string;
}

export interface OutlineEpisodeSynopsis {
  episodeNumber: number;
  title: string;
  summary: string;
  cliffhanger: string;
  keyLocations: string[];
  keyCharacters: string[];
}

export interface OutlineAssetHint {
  type: AssetType;
  name: string;
  note: string;
  isNarrativeProp?: boolean;
}

export interface ProjectOutline {
  sourceSummary: string;
  adaptationNotes: string;
  coreConflict: string;
  targetEpisodeCount: number;
  characters: OutlineCharacterSummary[];
  hookTable: OutlineBeatHook[];
  episodes: OutlineEpisodeSynopsis[];
  assetHints: OutlineAssetHint[];
  updatedAt: string;
}

export interface Project {
  id: string;
  title: string;
  logline: string;
  genre: string;
  visualStyle: string;
  aspectRatio: AspectRatio;
  revision: number;
  createdAt: string;
  updatedAt: string;
  outline?: ProjectOutline;
}

export interface Episode {
  id: string;
  projectId: string;
  episodeNumber: number;
  title: string;
  synopsis: string;
  orderIndex: number;
  bgmVolume: number;
  bgmUrl?: string;
  bgmName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DialogueLine {
  id: string;
  speaker: string;
  emotion: string;
  text: string;
}

/* ------------------------ 2D Scene Staging / Blocking ---------------------- */

export interface StagingActorPlacement {
  id: string;
  assetId?: string;
  name: string;
  kind: StagingActorKind;
  /** Horizontal top-down coordinate as a 0..100 percentage. */
  x: number;
  /** Vertical top-down coordinate as a 0..100 percentage. */
  y: number;
  facing: StagingFacing;
  posture: StagingPosture;
  anchorNote?: string;
}

export interface SceneStaging {
  roomLabel?: string;
  widthRatio?: number;
  heightRatio?: number;
  placements: StagingActorPlacement[];
  blockingText: string;
  updatedAt?: string;
}

export interface ScriptScene {
  id: string;
  episodeId: string;
  orderIndex: number;
  heading: string;
  location: string;
  timeOfDay: string;
  action: string;
  dialogueLines: DialogueLine[];
  hookTag?: string;
  notes: string;
  updatedBy: string;
  updatedAt: string;
  staging?: SceneStaging;
}

export interface WardrobeItem {
  id: string;
  name: string;
  description: string;
  imageUrl?: string;
}

export interface AssetReferenceView {
  id: string;
  kind: ReferenceViewKind;
  label: string;
  imageUrl: string;
  prompt?: string;
  stale?: boolean;
  updatedAt: string;
}

export interface Asset {
  id: string;
  projectId: string;
  type: AssetType;
  name: string;
  summary: string;
  appearancePrompt: string;
  consistencySeed: string;
  voiceProfile: string;
  referenceImageUrl: string;
  wardrobes: WardrobeItem[];
  tags: string[];
  updatedBy: string;
  updatedAt: string;
  /** Verbatim cross-shot continuity lock (fixed outfit / features). */
  lockPhrase?: string;
  /** Multi-view reference anchors, e.g. front, close-up, side, back. */
  referenceViews?: AssetReferenceView[];
  /** Lighting / time-of-day variants for scene assets. */
  lightingVariants?: string[];
}

export interface Shot {
  id: string;
  episodeId: string;
  sceneId?: string;
  orderIndex: number;
  title: string;
  shotSize: ShotSize;
  cameraMove: CameraMove;
  durationSec: number;
  transition: string;
  visualPrompt: string;
  negativePrompt: string;
  dialogue: string;
  speakerAssetId?: string;
  emotion: string;
  boundAssetIds: string[];
  wardrobeId?: string;
  mediaHistory?: ShotMediaTake[];
  startFrameUrl?: string;
  endFrameUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  status: ShotStatus;
  assigneeName?: string;
  assigneeRole?: StudioRole;
  version: number;
  updatedBy: string;
  updatedAt: string;
  /** Dynamic video motion / action / micro-expression / camera prompt. */
  motionPrompt?: string;
  /** Multi-shot join generation group id, e.g. `GROUP-01`. */
  groupId?: string;
  /** Video in-point trim in seconds. */
  trimStartSec?: number;
  /** Video out-point trim in seconds. */
  trimEndSec?: number;
  /** Infinite-canvas node x coordinate. */
  canvasX?: number;
  /** Infinite-canvas node y coordinate. */
  canvasY?: number;
}

export interface ReviewPin {
  id: string;
  shotId: string;
  frameTarget: FrameTarget;
  xPercent: number;
  yPercent: number;
  authorName: string;
  authorRole: StudioRole;
  authorColor: string;
  content: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityLog {
  id: string;
  projectId: string;
  actorName: string;
  actorRole: StudioRole;
  actorColor: string;
  actionType: string;
  summary: string;
  entityType?: string;
  entityId?: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  actorName: string;
  actorRole: StudioRole;
  actorColor: string;
  content: string;
  shotRefId?: string;
  clientId?: string;
  createdAt: string;
}

export interface PeerPresence {
  clientId: string;
  projectId: string;
  name: string;
  role: StudioRole;
  color: string;
  activeTab: StudioTab;
  activeEpisodeId?: string | null;
  activeEntityType?: EntityType;
  activeEntityId?: string;
  ip: string;
  joinedAt: string;
  lastSeenAt: string;
}

export interface EntityLock {
  entityType: EntityType;
  entityId: string;
  clientId: string;
  holderName: string;
  holderRole: StudioRole;
  holderColor: string;
  acquiredAt: string;
  expiresAt: string;
}

export interface RenderJob {
  id: string;
  projectId: string;
  episodeId: string;
  type: RenderJobType;
  status: RenderJobStatus;
  progress: number;
  stage: string;
  outputUrl?: string;
  error?: string;
  shotId?: string;
  totalItems?: number;
  completedItems?: number;
  /** Failed shot/asset ids recorded for batch resume (retry only failed items). */
  failedItemIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ShotMediaTake {
  id: string;
  kind: ShotMediaKind;
  url: string;
  engine?: string;
  prompt?: string;
  createdAt: string;
  createdBy?: string;
}

export interface ExportMp4Options {
  resolution?: ExportResolution;
  fps?: ExportFps;
  burnSubtitles?: boolean;
  includeBgm?: boolean;
  bgmDucking?: boolean;
  audioOverflow?: AudioOverflowPolicy;
  /** Normalize exported audio to -16 LUFS broadcast loudness. */
  normalizeLoudness?: boolean;
}

export interface ProviderEndpointConfig {
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface VideoProviderConfig extends ProviderEndpointConfig {
  asyncMode?: VideoAsyncMode;
  pollPath?: string;
}

export interface TtsProviderConfig extends ProviderEndpointConfig {
  defaultVoice: string;
}

export type AgentPromptOverrides = Partial<Record<AgentRoleKey, string>>;

export interface ProviderSettings {
  mode: ProviderMode;
  llm: ProviderEndpointConfig;
  image: ProviderEndpointConfig;
  video: VideoProviderConfig;
  tts: TtsProviderConfig;
  agentPrompts?: AgentPromptOverrides;
}

/* -------------------------------------------------------------------------- */
/* Provider presets & batch dry-run preview                                    */
/* -------------------------------------------------------------------------- */

export interface ProviderPreset {
  id: ProviderPresetKind;
  name: string;
  description: string;
  llm?: Partial<ProviderEndpointConfig>;
  image?: Partial<ProviderEndpointConfig>;
  video?: Partial<VideoProviderConfig>;
  tts?: Partial<TtsProviderConfig>;
  docsHint: string;
  signupUrl?: string;
  signupLabel?: string;
  perkBadge?: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'opencode_go',
    name: 'OpenCode Go',
    description: '官方 OpenAI 兼容聚合端点，覆盖 DeepSeek / GLM / Kimi 等模型，适合剧本拆解与对话构思。',
    llm: { baseUrl: 'https://opencode.ai/inference/go/openai/v1', model: 'deepseek-v4.1-flash' },
    docsHint: '在 OpenCode Go 控制台创建 API Key，使用官方 OpenAI 兼容端点 https://opencode.ai/inference/go/openai/v1；默认推荐 deepseek-v4.1-flash，也可一键切换 deepseek-v4-pro / glm-5.3 / kimi-k3.1-pro。',
    perkBadge: '推荐',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    description: '高性价比国产推理平台，一站覆盖 DeepSeek/Qwen LLM、生图与 CosyVoice 配音。',
    llm: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
    image: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'Kwai-Kolors/Kolors' },
    tts: {
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'FunAudioLLM/CosyVoice2-0.5B',
      defaultVoice: 'FunAudioLLM/CosyVoice2-0.5B:alex',
    },
    docsHint: '硅基流动控制台创建 API Key（OpenAI 兼容接口），可按需切换模型广场中的最新模型 ID。',
    signupUrl: 'https://cloud.siliconflow.cn/i/wxmOjArF',
    signupLabel: '注册领新人额度',
    perkBadge: '新人送额度',
  },
  {
    id: 'compshare',
    name: '优云智算 CompShare',
    description: 'UCloud 旗下算力与模型 API 平台，支持 OpenAI 兼容大模型与 MiniMax H3 视频生成。',
    llm: { baseUrl: 'https://api.modelverse.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
    video: { baseUrl: 'https://api.modelverse.cn/v1', model: 'minimax/minimax-h3', asyncMode: 'async' },
    docsHint: '在优云智算（Modelverse / 视频工坊）控制台创建 API Key；具体模型 ID 与视频端点以控制台模型广场为准。',
    signupUrl: 'https://passport.compshare.cn/register?referral_code=GZZjQhxfh8kCDBKOGYw4eN',
    signupLabel: '注册领体验金',
    perkBadge: '新人体验金',
  },
  {
    id: 'qiniu_ai',
    name: '七牛云 AI',
    description: '企业级大模型推理服务，全面兼容 OpenAI 接口协议，适合稳定跑剧本与分镜拆解。',
    llm: { baseUrl: 'https://api.qnaigc.com/v1', model: 'deepseek-v3' },
    docsHint: '在七牛云 AI 控制台创建 API Key，模型名可按模型广场自由切换（如 deepseek-v3 / deepseek-r1）。',
    signupUrl: 'https://s.qiniu.com/QN7jQf',
    signupLabel: '注册领免费 Token',
    perkBadge: '送免费 Token',
  },
  {
    id: 'openai',
    name: 'OpenAI 兼容平台',
    description: '通用 OpenAI 兼容接口，覆盖 LLM、图像与 TTS 生成。',
    llm: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    image: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1' },
    tts: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', defaultVoice: 'alloy' },
    docsHint: '填写 OpenAI 兼容的 baseUrl 与 apiKey；模型名可按账号权限调整。',
  },
  {
    id: 'jimeng_seedance',
    name: '即梦 / Seedance',
    description: '火山引擎豆包系图像与 Seedance 视频模型。',
    llm: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-1-5-pro-32k' },
    image: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedream-3-0-t2i' },
    video: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedance-1-0-pro', asyncMode: 'async' },
    docsHint: '火山方舟控制台开通模型后，填写推理接入点或模型 ID。',
  },
  {
    id: 'minimax_h3',
    name: 'MiniMax H3',
    description: 'MiniMax 文本、图像与 Hailuo 视频生成接口。',
    llm: { baseUrl: 'https://api.minimax.chat/v1', model: 'MiniMax-Text-01' },
    video: { baseUrl: 'https://api.minimax.chat/v1', model: 'video-01', asyncMode: 'async' },
    docsHint: 'MiniMax 开放平台获取 API Key，视频任务通常为异步轮询。',
  },
  {
    id: 'bailian_wan',
    name: '阿里云百炼 / 通义万相',
    description: '通义千问 LLM 与通义万相图像 / 视频模型。',
    llm: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    image: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'wanx2.1-t2i-turbo' },
    video: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'wan2.1-t2v-turbo', asyncMode: 'async' },
    docsHint: '阿里云百炼控制台创建 API Key，并确认模型地域与权限。',
  },
  {
    id: 'kling',
    name: '可灵 Kling',
    description: '快手可灵视频生成接口，适合图生视频与文生视频。',
    video: { baseUrl: 'https://api.klingai.com', model: 'kling-v1', asyncMode: 'async' },
    docsHint: '可灵开放平台申请 AccessKey / SecretKey，并按官方文档签名调用。',
  },
  {
    id: 'comfyui',
    name: 'ComfyUI 本地工作流',
    description: '连接本地或内网 ComfyUI 服务的图像 / 视频工作流。',
    image: { baseUrl: 'http://127.0.0.1:8188', model: 'comfyui-workflow' },
    video: { baseUrl: 'http://127.0.0.1:8188', model: 'comfyui-workflow', asyncMode: 'auto' },
    docsHint: '在 ComfyUI 中开启 API 模式并导出工作流 JSON，baseUrl 指向本地服务。',
  },
];

/* -------------------------------------------------------------------------- */
/* Quality gates, batch dry-run & Wave 5 contracts                             */
/* -------------------------------------------------------------------------- */

export interface QualityIssue {
  id: string;
  ruleCode: string;
  severity: QualitySeverity;
  stage: QualityStage;
  entityType?: EntityType | 'episode';
  entityId?: string;
  entityTitle?: string;
  message: string;
  suggestion: string;
  autoFixable?: boolean;
  autoFixAction?: string;
}

export interface QualityCheckReport {
  projectId: string;
  episodeId: string;
  score: number;
  passed: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  checkedAt: string;
  issues: QualityIssue[];
}

export interface BatchPreviewItem {
  shotId?: string;
  assetId?: string;
  title: string;
  target: string;
  promptPreview: string;
  referenceImages: string[];
  model: string;
  durationSec?: number;
  alreadyHasMedia: boolean;
  estimatedUnits: number;
}

export interface BatchDryRunPreview {
  kind: 'shots' | 'assets';
  target: string;
  engineMode: ProviderMode;
  providerEnabled: boolean;
  model: string;
  totalCount: number;
  items: BatchPreviewItem[];
  estimatedUnits: number;
  estimatedNote: string;
}

export interface AgentCrewStep {
  agent: AgentRoleKey;
  label: string;
  status: AgentCrewStepStatus;
  summary: string;
  changesPreview?: string[];
}

export interface AgentCrewOperation {
  op: AgentCrewOperationKind;
  targetId?: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface AgentCrewPlan {
  runId: string;
  instruction: string;
  episodeId?: string;
  engine: 'llm' | 'local_studio';
  summary: string;
  steps: AgentCrewStep[];
  operations: AgentCrewOperation[];
  createdAt: string;
}

export interface BenchmarkShotSegment {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  brightnessHint?: string;
  pacingTag: BenchmarkPacingTag;
}

export interface BenchmarkAnalysisReport {
  id: string;
  filename: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  shotCount: number;
  avgShotDurationSec: number;
  opening3sCuts: number;
  pacingDistribution: { fast: number; medium: number; slow: number };
  segments: BenchmarkShotSegment[];
  comparison?: {
    currentShotCount: number;
    currentAvgShotDurationSec: number;
    gapNotes: string[];
  };
  analyzedAt: string;
}

/* -------------------------------------------------------------------------- */
/* API DTOs                                                                    */
/* -------------------------------------------------------------------------- */

export interface ProjectSummary extends Project {
  episodeCount: number;
  shotCount: number;
  approvedShotCount: number;
  assetCount: number;
  coverImageUrl?: string;
}

export interface ProjectBundle {
  project: Project;
  episodes: Episode[];
  scenes: ScriptScene[];
  assets: Asset[];
  shots: Shot[];
  pins: ReviewPin[];
  activities: ActivityLog[];
  chatMessages: ChatMessage[];
}

export interface NetworkAddress {
  /** Network interface name, e.g. "en0" */
  name: string;
  /** IPv4 address, e.g. "192.168.1.23" */
  address: string;
  /** Ready-to-share URL, e.g. "http://192.168.1.23:3456" */
  url: string;
}

export interface NetworkInfo {
  port: number;
  hostname: string;
  addresses: NetworkAddress[];
  preferredUrl: string;
  qrSvgDataUrl: string;
  roomPinEnabled: boolean;
  connectedClients: number;
}

export interface ActorInfo {
  clientId?: string;
  name: string;
  role: StudioRole;
  color: string;
}

/**
 * Public (redacted) provider settings returned by GET /api/settings/providers.
 * Plain API keys never leave the server: `apiKeyMasked` is e.g. `sk-****a1b2`,
 * and `hasApiKey` tells the UI whether a key is stored.
 */
export interface PublicProviderEndpointConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  hasApiKey: boolean;
}

export interface PublicVideoProviderConfig extends PublicProviderEndpointConfig {
  asyncMode?: VideoAsyncMode;
  pollPath?: string;
}

export interface PublicTtsProviderConfig extends PublicProviderEndpointConfig {
  defaultVoice: string;
}

export interface ProviderSettingsPublic {
  mode: ProviderMode;
  llm: PublicProviderEndpointConfig;
  image: PublicProviderEndpointConfig;
  video: PublicVideoProviderConfig;
  tts: PublicTtsProviderConfig;
  agentPrompts?: AgentPromptOverrides;
}

export interface HealthInfo {
  ok: true;
  version: string;
  ffmpegAvailable: boolean;
}
