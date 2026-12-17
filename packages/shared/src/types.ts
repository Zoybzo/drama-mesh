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

/* -------------------------------------------------------------------------- */
/* Domain entities                                                             */
/* -------------------------------------------------------------------------- */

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
}

export interface WardrobeItem {
  id: string;
  name: string;
  description: string;
  imageUrl?: string;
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

export interface ProviderSettings {
  mode: ProviderMode;
  llm: ProviderEndpointConfig;
  image: ProviderEndpointConfig;
  video: VideoProviderConfig;
  tts: TtsProviderConfig;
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
}

export interface HealthInfo {
  ok: true;
  version: string;
  ffmpegAvailable: boolean;
}
