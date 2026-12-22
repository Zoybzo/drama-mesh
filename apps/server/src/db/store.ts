import { randomUUID } from 'node:crypto';
import type {
  ActionCard,
  ActionCardSubmission,
  ActivityLog,
  Asset,
  AspectRatio,
  CameraMove,
  ChatMessage,
  DialogueLine,
  EntityType,
  Episode,
  FrameTarget,
  OutlineChatMessage,
  PeerPresence,
  StageChatMessage,
  StageChatStage,
  Project,
  ProjectBundle,
  ProjectOutline,
  ProjectSummary,
  ProviderMode,
  ProviderSettings,
  ActorInfo,
  AssetReferenceView,
  ReferenceViewKind,
  RenderJob,
  RenderJobStatus,
  RenderJobType,
  ReviewPin,
  SceneStaging,
  StagingActorPlacement,
  ScriptScene,
  Shot,
  ShotMediaKind,
  ShotMediaTake,
  ShotSize,
  ShotStatus,
  StudioRole,
  WardrobeItem,
} from '@drama-mesh/shared';
import {
  actionCardSchema,
  actionCardSubmissionSchema,
  buildStagingBlockingText,
  projectOutlineSchema,
} from '@drama-mesh/shared';
import { newId, nowIso } from '../lib/common.js';
import type { SqliteDatabase } from './sqlite.js';

/* -------------------------------------------------------------------------- */
/* Row helpers                                                                 */
/* -------------------------------------------------------------------------- */

type Row = Record<string, unknown>;

function str(row: Row, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function num(row: Row, key: string, fallback = 0): number {
  const value = row[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint') return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optStr(row: Row, key: string): string | undefined {
  const value = row[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function jsonArray<T>(value: unknown): T[] {
  if (typeof value !== 'string' || value.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function optNum(row: Row, key: string): number | undefined {
  const value = row[key];
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseSnapshot<T>(value: unknown, guard: (candidate: T) => boolean): T | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  try {
    const parsed = JSON.parse(value) as T;
    return parsed && typeof parsed === 'object' && guard(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const REFERENCE_VIEW_DEFAULT_LABELS: Record<ReferenceViewKind, string> = {
  front_anchor: '正面锚点',
  closeup: '面部特写',
  side_90: '90°侧面',
  back: '背面',
  detail: '细节特写',
};

export class StoreError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'StoreError';
  }
}

/* -------------------------------------------------------------------------- */
/* Row mappers                                                                 */
/* -------------------------------------------------------------------------- */

function mapProject(row: Row): Project {
  const project: Project = {
    id: str(row, 'id'),
    title: str(row, 'title'),
    logline: str(row, 'logline'),
    genre: str(row, 'genre'),
    visualStyle: str(row, 'visual_style'),
    aspectRatio: str(row, 'aspect_ratio') as AspectRatio,
    revision: num(row, 'revision', 1),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
  const outline = parseSnapshot<ProjectOutline>(row.outline, (candidate) =>
    Array.isArray(candidate.episodes) && Array.isArray(candidate.characters),
  );
  if (outline) project.outline = outline;
  return project;
}

function mapProjectSummary(row: Row): ProjectSummary {
  const summary: ProjectSummary = {
    ...mapProject(row),
    episodeCount: num(row, 'episode_count'),
    shotCount: num(row, 'shot_count'),
    approvedShotCount: num(row, 'approved_shot_count'),
    assetCount: num(row, 'asset_count'),
  };
  const cover = optStr(row, 'cover_image_url');
  if (cover) summary.coverImageUrl = cover;
  return summary;
}

function mapEpisode(row: Row): Episode {
  const episode: Episode = {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    episodeNumber: num(row, 'episode_number', 1),
    title: str(row, 'title'),
    synopsis: str(row, 'synopsis'),
    orderIndex: num(row, 'order_index', 0),
    bgmVolume: num(row, 'bgm_volume', 0.8),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
  const bgmUrl = optStr(row, 'bgm_url');
  if (bgmUrl) episode.bgmUrl = bgmUrl;
  const bgmName = optStr(row, 'bgm_name');
  if (bgmName) episode.bgmName = bgmName;
  return episode;
}

function mapDialogueLines(value: unknown): DialogueLine[] {
  return jsonArray<Partial<DialogueLine>>(value)
    .filter((line) => line && typeof line.text === 'string')
    .map((line) => ({
      id: typeof line.id === 'string' && line.id ? line.id : newId('dlg'),
      speaker: typeof line.speaker === 'string' ? line.speaker : '',
      emotion: typeof line.emotion === 'string' ? line.emotion : '平静',
      text: typeof line.text === 'string' ? line.text : '',
    }));
}

function mapScene(row: Row): ScriptScene {
  const scene: ScriptScene = {
    id: str(row, 'id'),
    episodeId: str(row, 'episode_id'),
    orderIndex: num(row, 'order_index', 0),
    heading: str(row, 'heading'),
    location: str(row, 'location'),
    timeOfDay: str(row, 'time_of_day'),
    action: str(row, 'action'),
    dialogueLines: mapDialogueLines(row.dialogue_lines),
    notes: str(row, 'notes'),
    updatedBy: str(row, 'updated_by'),
    updatedAt: str(row, 'updated_at'),
  };
  const hookTag = optStr(row, 'hook_tag');
  if (hookTag) scene.hookTag = hookTag;
  const staging = parseSnapshot<SceneStaging>(row.staging, (candidate) =>
    Array.isArray(candidate.placements),
  );
  if (staging) scene.staging = staging;
  return scene;
}

function mapAsset(row: Row): Asset {
  const wardrobes = jsonArray<Partial<WardrobeItem>>(row.wardrobes)
    .filter((item) => item && typeof item.name === 'string')
    .map((item) => {
      const wardrobe: WardrobeItem = {
        id: typeof item.id === 'string' && item.id ? item.id : newId('wd'),
        name: typeof item.name === 'string' ? item.name : '',
        description: typeof item.description === 'string' ? item.description : '',
      };
      if (typeof item.imageUrl === 'string' && item.imageUrl) wardrobe.imageUrl = item.imageUrl;
      return wardrobe;
    });
  const referenceViews = jsonArray<Partial<AssetReferenceView>>(row.reference_views)
    .filter(
      (item) =>
        !!item &&
        typeof item.kind === 'string' &&
        item.kind in REFERENCE_VIEW_DEFAULT_LABELS &&
        typeof item.imageUrl === 'string',
    )
    .map((item) => {
      const view: AssetReferenceView = {
        id: typeof item.id === 'string' && item.id ? item.id : newId('view'),
        kind: item.kind as ReferenceViewKind,
        label: typeof item.label === 'string' ? item.label : '',
        imageUrl: item.imageUrl as string,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
      };
      if (typeof item.prompt === 'string' && item.prompt) view.prompt = item.prompt;
      if (typeof item.stale === 'boolean') view.stale = item.stale;
      return view;
    });
  return {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    type: str(row, 'type') as Asset['type'],
    name: str(row, 'name'),
    summary: str(row, 'summary'),
    appearancePrompt: str(row, 'appearance_prompt'),
    consistencySeed: str(row, 'consistency_seed'),
    voiceProfile: str(row, 'voice_profile'),
    referenceImageUrl: str(row, 'reference_image_url'),
    lockPhrase: str(row, 'lock_phrase'),
    referenceViews,
    lightingVariants: jsonArray<string>(row.lighting_variants).filter(
      (variant) => typeof variant === 'string',
    ),
    wardrobes,
    tags: jsonArray<string>(row.tags).filter((tag) => typeof tag === 'string'),
    updatedBy: str(row, 'updated_by'),
    updatedAt: str(row, 'updated_at'),
  };
}

const SHOT_MEDIA_KINDS: ShotMediaKind[] = ['start_frame', 'end_frame', 'video', 'audio'];

function mapMediaHistory(value: unknown): ShotMediaTake[] {
  return jsonArray<Partial<ShotMediaTake>>(value)
    .filter(
      (item) =>
        !!item &&
        typeof item.id === 'string' &&
        typeof item.url === 'string' &&
        typeof item.kind === 'string' &&
        (SHOT_MEDIA_KINDS as string[]).includes(item.kind),
    )
    .map((item) => {
      const take: ShotMediaTake = {
        id: item.id as string,
        kind: item.kind as ShotMediaKind,
        url: item.url as string,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
      };
      if (typeof item.engine === 'string' && item.engine) take.engine = item.engine;
      if (typeof item.prompt === 'string' && item.prompt) take.prompt = item.prompt;
      if (typeof item.createdBy === 'string' && item.createdBy) take.createdBy = item.createdBy;
      return take;
    });
}

function mapShot(row: Row): Shot {
  const shot: Shot = {
    id: str(row, 'id'),
    episodeId: str(row, 'episode_id'),
    orderIndex: num(row, 'order_index', 0),
    title: str(row, 'title'),
    shotSize: str(row, 'shot_size') as ShotSize,
    cameraMove: str(row, 'camera_move') as CameraMove,
    durationSec: num(row, 'duration_sec', 4),
    transition: str(row, 'transition'),
    visualPrompt: str(row, 'visual_prompt'),
    negativePrompt: str(row, 'negative_prompt'),
    motionPrompt: str(row, 'motion_prompt'),
    dialogue: str(row, 'dialogue'),
    emotion: str(row, 'emotion'),
    boundAssetIds: jsonArray<string>(row.bound_asset_ids).filter((id) => typeof id === 'string'),
    status: str(row, 'status') as ShotStatus,
    mediaHistory: mapMediaHistory(row.media_history),
    version: num(row, 'version', 1),
    updatedBy: str(row, 'updated_by'),
    updatedAt: str(row, 'updated_at'),
  };
  const optional: Array<[keyof Shot, string]> = [
    ['sceneId', 'scene_id'],
    ['wardrobeId', 'wardrobe_id'],
    ['speakerAssetId', 'speaker_asset_id'],
    ['assigneeName', 'assignee_name'],
    ['assigneeRole', 'assignee_role'],
    ['startFrameUrl', 'start_frame_url'],
    ['endFrameUrl', 'end_frame_url'],
    ['videoUrl', 'video_url'],
    ['audioUrl', 'audio_url'],
  ];
  for (const [prop, column] of optional) {
    const value = optStr(row, column);
    if (value !== undefined) {
      (shot as unknown as Record<string, unknown>)[prop] = value;
    }
  }
  const groupId = optStr(row, 'group_id');
  if (groupId) shot.groupId = groupId;
  for (const [prop, column] of [
    ['trimStartSec', 'trim_start_sec'],
    ['trimEndSec', 'trim_end_sec'],
    ['canvasX', 'canvas_x'],
    ['canvasY', 'canvas_y'],
  ] as const) {
    const value = optNum(row, column);
    if (value !== undefined) {
      (shot as unknown as Record<string, unknown>)[prop] = value;
    }
  }
  return shot;
}

function mapPin(row: Row): ReviewPin {
  return {
    id: str(row, 'id'),
    shotId: str(row, 'shot_id'),
    frameTarget: str(row, 'frame_target') as FrameTarget,
    xPercent: num(row, 'x_percent', 50),
    yPercent: num(row, 'y_percent', 50),
    authorName: str(row, 'author_name'),
    authorRole: str(row, 'author_role') as StudioRole,
    authorColor: str(row, 'author_color'),
    content: str(row, 'content'),
    resolved: num(row, 'resolved', 0) === 1,
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

function mapActivity(row: Row): ActivityLog {
  const activity: ActivityLog = {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    actorName: str(row, 'actor_name'),
    actorRole: str(row, 'actor_role') as StudioRole,
    actorColor: str(row, 'actor_color'),
    actionType: str(row, 'action_type'),
    summary: str(row, 'summary'),
    createdAt: str(row, 'created_at'),
  };
  const entityType = optStr(row, 'entity_type');
  if (entityType) activity.entityType = entityType;
  const entityId = optStr(row, 'entity_id');
  if (entityId) activity.entityId = entityId;
  return activity;
}

function mapChat(row: Row): ChatMessage {
  const message: ChatMessage = {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    actorName: str(row, 'actor_name'),
    actorRole: str(row, 'actor_role') as StudioRole,
    actorColor: str(row, 'actor_color'),
    content: str(row, 'content'),
    createdAt: str(row, 'created_at'),
  };
  const shotRefId = optStr(row, 'shot_ref_id');
  if (shotRefId) message.shotRefId = shotRefId;
  return message;
}

function parseOptionalActionCard(raw: unknown): ActionCard | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = actionCardSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function parseOptionalActionCardSubmission(raw: unknown): ActionCardSubmission | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = actionCardSubmissionSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function mapOutlineChat(row: Row): OutlineChatMessage {
  const rawEngine = optStr(row, 'engine');
  const rawPhase = str(row, 'phase');
  const actionCard = parseOptionalActionCard(row.action_card);
  const actionCardSubmission = parseOptionalActionCardSubmission(row.action_card_submission);
  return {
    id: str(row, 'id'),
    role: str(row, 'role') === 'assistant' ? 'assistant' : 'user',
    content: str(row, 'content'),
    engine: rawEngine === 'llm' || rawEngine === 'local' ? rawEngine : null,
    phase: rawPhase === 'brainstorm' ? 'brainstorm' : 'outline',
    changesSummary: optStr(row, 'changes_summary') ?? null,
    suggestedQuestions: jsonArray<unknown>(row.suggested_questions).filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    ),
    ...(actionCard ? { actionCard } : {}),
    ...(actionCardSubmission ? { actionCardSubmission } : {}),
    createdAt: str(row, 'created_at'),
  };
}

function mapStageChat(row: Row): StageChatMessage {
  const rawEngine = optStr(row, 'engine');
  const rawStage = str(row, 'stage');
  const stage: StageChatStage =
    rawStage === 'assets' || rawStage === 'script' || rawStage === 'storyboard'
      ? rawStage
      : 'assets';
  const actionCard = parseOptionalActionCard(row.action_card);
  const actionCardSubmission = parseOptionalActionCardSubmission(row.action_card_submission);
  return {
    id: str(row, 'id'),
    stage,
    episodeId: optStr(row, 'episode_id') ?? null,
    role: str(row, 'role') === 'assistant' ? 'assistant' : 'user',
    content: str(row, 'content'),
    engine: rawEngine === 'llm' || rawEngine === 'local' ? rawEngine : null,
    changesSummary: optStr(row, 'changes_summary') ?? null,
    suggestedQuestions: jsonArray<unknown>(row.suggested_questions).filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    ),
    ...(actionCard ? { actionCard } : {}),
    ...(actionCardSubmission ? { actionCardSubmission } : {}),
    createdAt: str(row, 'created_at'),
  };
}

export interface StageChatPreviousSnapshot {
  assets?: { updated: Asset[]; createdIds: string[] };
  scenes?: { updated: ScriptScene[] };
  shots?: { updated: Shot[] };
}

function mapJob(row: Row): RenderJob {
  const job: RenderJob = {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    episodeId: str(row, 'episode_id'),
    type: str(row, 'type') as RenderJobType,
    status: str(row, 'status') as RenderJobStatus,
    progress: num(row, 'progress', 0),
    stage: str(row, 'stage'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
  const outputUrl = optStr(row, 'output_url');
  if (outputUrl) job.outputUrl = outputUrl;
  const error = optStr(row, 'error');
  if (error) job.error = error;
  const shotId = optStr(row, 'shot_id');
  if (shotId) job.shotId = shotId;
  if (row.total_items !== null && row.total_items !== undefined) {
    job.totalItems = num(row, 'total_items');
  }
  if (row.completed_items !== null && row.completed_items !== undefined) {
    job.completedItems = num(row, 'completed_items');
  }
  if (row.failed_item_ids !== null && row.failed_item_ids !== undefined) {
    job.failedItemIds = jsonArray<string>(row.failed_item_ids).filter(
      (itemId) => typeof itemId === 'string',
    );
  }
  return job;
}

/* -------------------------------------------------------------------------- */
/* Settings defaults                                                           */
/* -------------------------------------------------------------------------- */

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  mode: 'local_studio',
  llm: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4o-mini',
  },
  image: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-image-1',
  },
  video: {
    enabled: false,
    baseUrl: '',
    apiKey: '',
    model: '',
    asyncMode: 'auto',
    pollPath: '',
  },
  tts: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'tts-1',
    defaultVoice: 'alloy',
  },
};

/* -------------------------------------------------------------------------- */
/* Input shapes (already validated by Zod in routes)                           */
/* -------------------------------------------------------------------------- */

export interface CreateProjectData {
  title: string;
  logline: string;
  genre: string;
  visualStyle: string;
  aspectRatio: AspectRatio;
}

export interface UpdateProjectData {
  title?: string;
  logline?: string;
  genre?: string;
  visualStyle?: string;
  aspectRatio?: AspectRatio;
  outline?: ProjectOutline | null;
}

export interface CreateEpisodeData {
  title: string;
  synopsis: string;
  episodeNumber?: number;
  orderIndex?: number;
  bgmVolume: number;
  bgmUrl?: string | null;
  bgmName?: string | null;
}

export type UpdateEpisodeData = Partial<Omit<CreateEpisodeData, 'orderIndex'>> & { orderIndex?: number };

export interface DialogueLineData {
  id?: string;
  speaker: string;
  emotion: string;
  text: string;
}

export type StagingActorPlacementInput = Omit<StagingActorPlacement, 'id'> & { id?: string };

export interface SceneStagingInput {
  roomLabel?: string;
  widthRatio?: number;
  heightRatio?: number;
  placements: StagingActorPlacementInput[];
  blockingText?: string;
  updatedAt?: string;
}

export interface CreateSceneData {
  orderIndex?: number;
  heading: string;
  location: string;
  timeOfDay: string;
  action: string;
  dialogueLines: DialogueLineData[];
  hookTag?: string | null;
  notes: string;
  staging?: SceneStagingInput | null;
}

export interface UpdateSceneData {
  heading?: string;
  location?: string;
  timeOfDay?: string;
  action?: string;
  dialogueLines?: DialogueLineData[];
  hookTag?: string | null;
  notes?: string;
  staging?: SceneStagingInput | null;
}

export type AssetReferenceViewInput = Omit<
  AssetReferenceView,
  'id' | 'label' | 'imageUrl' | 'updatedAt'
> & {
  id?: string;
  label?: string;
  imageUrl?: string;
  updatedAt?: string;
};

export interface CreateAssetData {
  type: Asset['type'];
  name: string;
  summary: string;
  appearancePrompt: string;
  consistencySeed: string;
  voiceProfile: string;
  referenceImageUrl: string;
  wardrobes: Array<{ id?: string; name: string; description: string; imageUrl?: string }>;
  tags: string[];
  lockPhrase?: string;
  referenceViews?: AssetReferenceViewInput[];
  lightingVariants?: string[];
}

export type UpdateAssetData = Partial<CreateAssetData>;

export interface CreateShotData {
  sceneId?: string | null;
  title: string;
  shotSize: ShotSize;
  cameraMove: CameraMove;
  durationSec: number;
  transition: string;
  visualPrompt: string;
  negativePrompt: string;
  dialogue: string;
  speakerAssetId?: string | null;
  emotion: string;
  boundAssetIds: string[];
  wardrobeId?: string | null;
  orderIndex?: number;
  status: ShotStatus;
  motionPrompt?: string;
  groupId?: string | null;
  trimStartSec?: number | null;
  trimEndSec?: number | null;
  canvasX?: number | null;
  canvasY?: number | null;
}

export interface UpdateShotData {
  sceneId?: string | null;
  title?: string;
  shotSize?: ShotSize;
  cameraMove?: CameraMove;
  durationSec?: number;
  transition?: string;
  visualPrompt?: string;
  negativePrompt?: string;
  dialogue?: string;
  speakerAssetId?: string | null;
  emotion?: string;
  boundAssetIds?: string[];
  wardrobeId?: string | null;
  orderIndex?: number;
  status?: ShotStatus;
  assigneeName?: string | null;
  assigneeRole?: StudioRole | null;
  startFrameUrl?: string | null;
  endFrameUrl?: string | null;
  videoUrl?: string | null;
  audioUrl?: string | null;
  motionPrompt?: string;
  groupId?: string | null;
  trimStartSec?: number | null;
  trimEndSec?: number | null;
  canvasX?: number | null;
  canvasY?: number | null;
}

export interface ShotMediaTakeInput {
  id?: string;
  kind: ShotMediaKind;
  url: string;
  engine?: string;
  prompt?: string;
}

export interface CreatePinData {
  frameTarget: FrameTarget;
  xPercent: number;
  yPercent: number;
  content: string;
}

export interface UpdatePinData {
  frameTarget?: FrameTarget;
  xPercent?: number;
  yPercent?: number;
  content?: string;
  resolved?: boolean;
}

export interface ShotContext {
  shot: Shot;
  episode: Episode;
  projectId: string;
}

export interface SceneContext {
  scene: ScriptScene;
  episode: Episode;
  projectId: string;
}

export interface PinContext {
  pin: ReviewPin;
  shot: Shot;
  projectId: string;
}

const MAX_TAKES_PER_KIND = 20;

function trimMediaHistory(history: ShotMediaTake[]): ShotMediaTake[] {
  const counts = new Map<ShotMediaKind, number>();
  const result: ShotMediaTake[] = [];
  // Walk backwards so the newest takes per kind are kept, then restore order.
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const take = history[i]!;
    const count = counts.get(take.kind) ?? 0;
    if (count >= MAX_TAKES_PER_KIND) continue;
    counts.set(take.kind, count + 1);
    result.push(take);
  }
  return result.reverse();
}

/* -------------------------------------------------------------------------- */
/* Store                                                                       */
/* -------------------------------------------------------------------------- */

export class StudioStore {
  constructor(readonly db: SqliteDatabase) {}

  /* ----------------------------- Projects ------------------------------- */

  listProjects(): ProjectSummary[] {
    const rows = this.db.all<Row>(
      `SELECT p.*,
        (SELECT COUNT(*) FROM episodes e WHERE e.project_id = p.id) AS episode_count,
        (SELECT COUNT(*) FROM shots s JOIN episodes e ON s.episode_id = e.id WHERE e.project_id = p.id) AS shot_count,
        (SELECT COUNT(*) FROM shots s JOIN episodes e ON s.episode_id = e.id WHERE e.project_id = p.id AND s.status = 'approved') AS approved_shot_count,
        (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
        (SELECT s.start_frame_url FROM shots s JOIN episodes e ON s.episode_id = e.id
           WHERE e.project_id = p.id AND s.start_frame_url IS NOT NULL AND s.start_frame_url != ''
           ORDER BY e.order_index ASC, s.order_index ASC LIMIT 1) AS cover_image_url
       FROM projects p
       ORDER BY p.updated_at DESC, p.created_at DESC`,
    );
    return rows.map(mapProjectSummary);
  }

  getProject(id: string): Project | undefined {
    const row = this.db.get<Row>('SELECT * FROM projects WHERE id = ?', id);
    return row ? mapProject(row) : undefined;
  }

  getProjectSummary(id: string): ProjectSummary | undefined {
    const row = this.db.get<Row>(
      `SELECT p.*,
        (SELECT COUNT(*) FROM episodes e WHERE e.project_id = p.id) AS episode_count,
        (SELECT COUNT(*) FROM shots s JOIN episodes e ON s.episode_id = e.id WHERE e.project_id = p.id) AS shot_count,
        (SELECT COUNT(*) FROM shots s JOIN episodes e ON s.episode_id = e.id WHERE e.project_id = p.id AND s.status = 'approved') AS approved_shot_count,
        (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
        (SELECT s.start_frame_url FROM shots s JOIN episodes e ON s.episode_id = e.id
           WHERE e.project_id = p.id AND s.start_frame_url IS NOT NULL AND s.start_frame_url != ''
           ORDER BY e.order_index ASC, s.order_index ASC LIMIT 1) AS cover_image_url
       FROM projects p WHERE p.id = ?`,
      id,
    );
    return row ? mapProjectSummary(row) : undefined;
  }

  createProject(data: CreateProjectData, actorName: string): { project: Project; episode: Episode } {
    const ts = nowIso();
    const projectId = newId('prj');
    const episodeId = newId('ep');
    return this.db.transaction(() => {
      this.db.run(
        `INSERT INTO projects (id, title, logline, genre, visual_style, aspect_ratio, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        projectId,
        data.title,
        data.logline,
        data.genre,
        data.visualStyle,
        data.aspectRatio,
        ts,
        ts,
      );
      this.db.run(
        `INSERT INTO episodes (id, project_id, episode_number, title, synopsis, order_index, bgm_volume, created_at, updated_at)
         VALUES (?, ?, 1, ?, '', 0, 0.8, ?, ?)`,
        episodeId,
        projectId,
        '第01集',
        ts,
        ts,
      );
      void actorName;
      return { project: this.getProject(projectId)!, episode: this.getEpisode(episodeId)! };
    });
  }

  updateProject(id: string, data: UpdateProjectData): Project | undefined {
    const existing = this.getProject(id);
    if (!existing) return undefined;
    const ts = nowIso();
    const outlineJson =
      data.outline === undefined
        ? existing.outline
          ? JSON.stringify(existing.outline)
          : null
        : data.outline === null
          ? null
          : JSON.stringify(data.outline);
    this.db.run(
      `UPDATE projects SET title = ?, logline = ?, genre = ?, visual_style = ?, aspect_ratio = ?, outline = ?, updated_at = ? WHERE id = ?`,
      data.title ?? existing.title,
      data.logline ?? existing.logline,
      data.genre ?? existing.genre,
      data.visualStyle ?? existing.visualStyle,
      data.aspectRatio ?? existing.aspectRatio,
      outlineJson,
      ts,
      id,
    );
    return this.getProject(id);
  }

  deleteProject(id: string): boolean {
    const result = this.db.run('DELETE FROM projects WHERE id = ?', id);
    return Number(result.changes) > 0;
  }

  /**
   * Returns the subset of candidate media URLs still referenced by any row in
   * the database. Used after project deletion to avoid unlinking media files
   * that another project still points at.
   */
  findReferencedMediaUrls(candidates: Iterable<string>): Set<string> {
    const wanted = new Set(candidates);
    const referenced = new Set<string>();
    if (wanted.size === 0) return referenced;
    const add = (value: unknown): void => {
      if (typeof value === 'string' && wanted.has(value)) referenced.add(value);
    };
    const scalarRows = this.db.all<Row>(
      `SELECT reference_image_url AS url FROM assets WHERE reference_image_url != ''
       UNION ALL
       SELECT start_frame_url AS url FROM shots WHERE start_frame_url IS NOT NULL AND start_frame_url != ''
       UNION ALL
       SELECT end_frame_url AS url FROM shots WHERE end_frame_url IS NOT NULL AND end_frame_url != ''
       UNION ALL
       SELECT video_url AS url FROM shots WHERE video_url IS NOT NULL AND video_url != ''
       UNION ALL
       SELECT audio_url AS url FROM shots WHERE audio_url IS NOT NULL AND audio_url != ''
       UNION ALL
       SELECT output_url AS url FROM render_jobs WHERE output_url IS NOT NULL AND output_url != ''
       UNION ALL
       SELECT bgm_url AS url FROM episodes WHERE bgm_url IS NOT NULL AND bgm_url != ''`,
    );
    for (const row of scalarRows) add(row.url);
    for (const row of this.db.all<Row>(
      `SELECT wardrobes FROM assets WHERE wardrobes != '[]'`,
    )) {
      for (const item of jsonArray<Record<string, unknown>>(row.wardrobes)) {
        if (item && typeof item === 'object') add(item.imageUrl);
      }
    }
    for (const row of this.db.all<Row>(
      `SELECT reference_views FROM assets WHERE reference_views != '[]'`,
    )) {
      for (const item of jsonArray<Record<string, unknown>>(row.reference_views)) {
        if (item && typeof item === 'object') add(item.imageUrl);
      }
    }
    for (const row of this.db.all<Row>(
      `SELECT media_history FROM shots WHERE media_history != '[]'`,
    )) {
      for (const item of jsonArray<Record<string, unknown>>(row.media_history)) {
        if (item && typeof item === 'object') add(item.url);
      }
    }
    return referenced;
  }

  bumpRevision(projectId: string): number | undefined {
    const ts = nowIso();
    const result = this.db.run(
      'UPDATE projects SET revision = revision + 1, updated_at = ? WHERE id = ?',
      ts,
      projectId,
    );
    if (Number(result.changes) === 0) return undefined;
    const row = this.db.get<Row>('SELECT revision FROM projects WHERE id = ?', projectId);
    return row ? num(row, 'revision', 1) : undefined;
  }

  getBundle(projectId: string): ProjectBundle | undefined {
    const project = this.getProject(projectId);
    if (!project) return undefined;
    return {
      project,
      episodes: this.listEpisodes(projectId),
      scenes: this.listScenesByProject(projectId),
      assets: this.listAssets(projectId),
      shots: this.listShotsByProject(projectId),
      pins: this.listPins(projectId),
      activities: this.listActivities(projectId, 80),
      chatMessages: this.listChat(projectId, 300),
    };
  }

  /* ----------------------------- Episodes ------------------------------- */

  listEpisodes(projectId: string): Episode[] {
    return this.db
      .all<Row>(
        'SELECT * FROM episodes WHERE project_id = ? ORDER BY order_index ASC, episode_number ASC, created_at ASC',
        projectId,
      )
      .map(mapEpisode);
  }

  getEpisode(id: string): Episode | undefined {
    const row = this.db.get<Row>('SELECT * FROM episodes WHERE id = ?', id);
    return row ? mapEpisode(row) : undefined;
  }

  getEpisodeContext(id: string): { episode: Episode; projectId: string } | undefined {
    const episode = this.getEpisode(id);
    if (!episode) return undefined;
    return { episode, projectId: episode.projectId };
  }

  createEpisode(projectId: string, data: CreateEpisodeData): Episode {
    const ts = nowIso();
    const id = newId('ep');
    const existing = this.listEpisodes(projectId);
    const nextNumber =
      data.episodeNumber ?? (existing.reduce((max, ep) => Math.max(max, ep.episodeNumber), 0) + 1);
    const nextOrder =
      data.orderIndex ?? (existing.reduce((max, ep) => Math.max(max, ep.orderIndex), -1) + 1);
    this.db.run(
      `INSERT INTO episodes (id, project_id, episode_number, title, synopsis, order_index, bgm_volume, bgm_url, bgm_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      projectId,
      nextNumber,
      data.title,
      data.synopsis,
      nextOrder,
      data.bgmVolume,
      data.bgmUrl || null,
      data.bgmName || null,
      ts,
      ts,
    );
    return this.getEpisode(id)!;
  }

  updateEpisode(id: string, data: UpdateEpisodeData): Episode | undefined {
    const existing = this.getEpisode(id);
    if (!existing) return undefined;
    const ts = nowIso();
    const bgmUrl =
      data.bgmUrl !== undefined ? (data.bgmUrl || null) : (existing.bgmUrl ?? null);
    const bgmName =
      data.bgmName !== undefined ? (data.bgmName || null) : (existing.bgmName ?? null);
    this.db.run(
      `UPDATE episodes SET episode_number = ?, title = ?, synopsis = ?, order_index = ?, bgm_volume = ?, bgm_url = ?, bgm_name = ?, updated_at = ? WHERE id = ?`,
      data.episodeNumber ?? existing.episodeNumber,
      data.title ?? existing.title,
      data.synopsis ?? existing.synopsis,
      data.orderIndex ?? existing.orderIndex,
      data.bgmVolume ?? existing.bgmVolume,
      bgmUrl,
      bgmName,
      ts,
      id,
    );
    return this.getEpisode(id);
  }

  deleteEpisode(id: string): boolean {
    const result = this.db.run('DELETE FROM episodes WHERE id = ?', id);
    return Number(result.changes) > 0;
  }

  /* ----------------------------- Scenes --------------------------------- */

  listScenesByProject(projectId: string): ScriptScene[] {
    return this.db
      .all<Row>(
        `SELECT s.* FROM scenes s JOIN episodes e ON s.episode_id = e.id
         WHERE e.project_id = ? ORDER BY e.order_index ASC, s.order_index ASC, s.rowid ASC`,
        projectId,
      )
      .map(mapScene);
  }

  listScenesByEpisode(episodeId: string): ScriptScene[] {
    return this.db
      .all<Row>(
        'SELECT * FROM scenes WHERE episode_id = ? ORDER BY order_index ASC, rowid ASC',
        episodeId,
      )
      .map(mapScene);
  }

  getScene(id: string): ScriptScene | undefined {
    const row = this.db.get<Row>('SELECT * FROM scenes WHERE id = ?', id);
    return row ? mapScene(row) : undefined;
  }

  getSceneContext(id: string): SceneContext | undefined {
    const scene = this.getScene(id);
    if (!scene) return undefined;
    const episode = this.getEpisode(scene.episodeId);
    if (!episode) return undefined;
    return { scene, episode, projectId: episode.projectId };
  }

  private normalizeDialogueLines(lines: DialogueLineData[]): DialogueLine[] {
    return lines.map((line) => ({
      id: line.id && line.id.length > 0 ? line.id : randomUUID(),
      speaker: line.speaker,
      emotion: line.emotion,
      text: line.text,
    }));
  }

  private normalizeStaging(staging: SceneStagingInput, ts: string): SceneStaging {
    const placements = (staging.placements ?? []).map((placement) => ({
      ...placement,
      id: placement.id && placement.id.length > 0 ? placement.id : newId('pos'),
    }));
    const normalized: SceneStaging = {
      placements,
      blockingText: '',
    };
    if (typeof staging.roomLabel === 'string' && staging.roomLabel.length > 0) {
      normalized.roomLabel = staging.roomLabel;
    }
    if (typeof staging.widthRatio === 'number') normalized.widthRatio = staging.widthRatio;
    if (typeof staging.heightRatio === 'number') normalized.heightRatio = staging.heightRatio;
    const explicitText = typeof staging.blockingText === 'string' ? staging.blockingText.trim() : '';
    normalized.blockingText = explicitText
      ? (staging.blockingText ?? '')
      : buildStagingBlockingText({ ...staging, placements, blockingText: staging.blockingText ?? '' });
    normalized.updatedAt = staging.updatedAt || ts;
    return normalized;
  }

  createScene(episodeId: string, data: CreateSceneData, actorName: string): ScriptScene {
    const ts = nowIso();
    const id = newId('scn');
    const siblings = this.listScenesByEpisode(episodeId);
    const orderIndex =
      data.orderIndex ?? (siblings.reduce((max, scene) => Math.max(max, scene.orderIndex), -1) + 1);
    const lines = this.normalizeDialogueLines(data.dialogueLines);
    const staging = data.staging ? this.normalizeStaging(data.staging, ts) : null;
    this.db.run(
      `INSERT INTO scenes (id, episode_id, order_index, heading, location, time_of_day, action, dialogue_lines, hook_tag, staging, notes, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      episodeId,
      orderIndex,
      data.heading,
      data.location,
      data.timeOfDay,
      data.action,
      JSON.stringify(lines),
      data.hookTag ?? null,
      staging ? JSON.stringify(staging) : null,
      data.notes,
      actorName,
      ts,
    );
    return this.getScene(id)!;
  }

  updateScene(id: string, data: UpdateSceneData, actorName: string): ScriptScene | undefined {
    const existing = this.getScene(id);
    if (!existing) return undefined;
    const ts = nowIso();
    const lines =
      data.dialogueLines !== undefined
        ? this.normalizeDialogueLines(data.dialogueLines)
        : existing.dialogueLines;
    const hookTag = data.hookTag === undefined ? (existing.hookTag ?? null) : data.hookTag;
    const staging =
      data.staging === undefined
        ? (existing.staging ?? null)
        : data.staging === null
          ? null
          : this.normalizeStaging(data.staging, ts);
    this.db.run(
      `UPDATE scenes SET heading = ?, location = ?, time_of_day = ?, action = ?, dialogue_lines = ?, hook_tag = ?, staging = ?, notes = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      data.heading ?? existing.heading,
      data.location ?? existing.location,
      data.timeOfDay ?? existing.timeOfDay,
      data.action ?? existing.action,
      JSON.stringify(lines),
      hookTag,
      staging ? JSON.stringify(staging) : null,
      data.notes ?? existing.notes,
      actorName,
      ts,
      id,
    );
    return this.getScene(id);
  }

  deleteScene(id: string): boolean {
    const result = this.db.run('DELETE FROM scenes WHERE id = ?', id);
    return Number(result.changes) > 0;
  }

  reorderScenes(episodeId: string, ids: string[], actorName: string): ScriptScene[] {
    return this.db.transaction(() => {
      const existing = this.listScenesByEpisode(episodeId);
      const existingIds = new Set(existing.map((scene) => scene.id));
      if (
        ids.length !== existing.length ||
        ids.some((id) => !existingIds.has(id)) ||
        new Set(ids).size !== existing.length
      ) {
        throw new StoreError('Scene ids do not match the episode scenes', 'INVALID_REORDER');
      }
      const ts = nowIso();
      ids.forEach((id, index) => {
        this.db.run(
          'UPDATE scenes SET order_index = ?, updated_by = ?, updated_at = ? WHERE id = ? AND episode_id = ?',
          index,
          actorName,
          ts,
          id,
          episodeId,
        );
      });
      return this.listScenesByEpisode(episodeId);
    });
  }

  /* ----------------------------- Assets --------------------------------- */

  listAssets(projectId: string): Asset[] {
    return this.db
      .all<Row>(
        `SELECT * FROM assets WHERE project_id = ?
         ORDER BY CASE type WHEN 'character' THEN 0 WHEN 'scene' THEN 1 ELSE 2 END, rowid ASC`,
        projectId,
      )
      .map(mapAsset);
  }

  getAsset(id: string): Asset | undefined {
    const row = this.db.get<Row>('SELECT * FROM assets WHERE id = ?', id);
    return row ? mapAsset(row) : undefined;
  }

  private normalizeWardrobes(
    wardrobes: Array<{ id?: string; name: string; description: string; imageUrl?: string }>,
  ): WardrobeItem[] {
    return wardrobes.map((item) => {
      const wardrobe: WardrobeItem = {
        id: item.id && item.id.length > 0 ? item.id : newId('wd'),
        name: item.name,
        description: item.description,
      };
      if (item.imageUrl) wardrobe.imageUrl = item.imageUrl;
      return wardrobe;
    });
  }

  private normalizeReferenceViews(
    views: AssetReferenceViewInput[],
    ts: string,
  ): AssetReferenceView[] {
    return views
      .filter((view) => view && typeof view.kind === 'string' && view.kind in REFERENCE_VIEW_DEFAULT_LABELS)
      .map((view) => {
        const normalized: AssetReferenceView = {
          id: view.id && view.id.length > 0 ? view.id : newId('view'),
          kind: view.kind,
          label:
            typeof view.label === 'string' && view.label.trim().length > 0
              ? view.label
              : REFERENCE_VIEW_DEFAULT_LABELS[view.kind],
          imageUrl: typeof view.imageUrl === 'string' ? view.imageUrl : '',
          updatedAt: view.updatedAt || ts,
        };
        if (typeof view.prompt === 'string' && view.prompt.length > 0) {
          normalized.prompt = view.prompt;
        }
        if (typeof view.stale === 'boolean') normalized.stale = view.stale;
        return normalized;
      });
  }

  createAsset(projectId: string, data: CreateAssetData, actorName: string): Asset {
    const ts = nowIso();
    const id = newId('ast');
    const wardrobes = this.normalizeWardrobes(data.wardrobes);
    const consistencySeed =
      data.consistencySeed && data.consistencySeed.length > 0
        ? data.consistencySeed
        : newId('seed').toUpperCase();
    const referenceViews = this.normalizeReferenceViews(data.referenceViews ?? [], ts);
    let referenceImageUrl = data.referenceImageUrl ?? '';
    const front = referenceViews.find((view) => view.kind === 'front_anchor');
    if (front) {
      if (!referenceImageUrl && front.imageUrl) {
        referenceImageUrl = front.imageUrl;
      } else if (referenceImageUrl && !front.imageUrl) {
        front.imageUrl = referenceImageUrl;
      }
    }
    this.db.run(
      `INSERT INTO assets (id, project_id, type, name, summary, appearance_prompt, consistency_seed, voice_profile, reference_image_url, lock_phrase, reference_views, lighting_variants, wardrobes, tags, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      projectId,
      data.type,
      data.name,
      data.summary,
      data.appearancePrompt,
      consistencySeed,
      data.voiceProfile,
      referenceImageUrl,
      data.lockPhrase ?? '',
      JSON.stringify(referenceViews),
      JSON.stringify(data.lightingVariants ?? []),
      JSON.stringify(wardrobes),
      JSON.stringify(data.tags),
      actorName,
      ts,
    );
    return this.getAsset(id)!;
  }

  updateAsset(id: string, data: UpdateAssetData, actorName: string): Asset | undefined {
    const existing = this.getAsset(id);
    if (!existing) return undefined;
    const ts = nowIso();
    const wardrobes =
      data.wardrobes !== undefined ? this.normalizeWardrobes(data.wardrobes) : existing.wardrobes;
    const type = data.type ?? existing.type;
    const name = data.name ?? existing.name;
    const summary = data.summary ?? existing.summary;
    const appearancePrompt = data.appearancePrompt ?? existing.appearancePrompt;
    const consistencySeed =
      data.consistencySeed !== undefined
        ? data.consistencySeed || existing.consistencySeed
        : existing.consistencySeed;
    const voiceProfile = data.voiceProfile ?? existing.voiceProfile;
    const tags = data.tags ?? existing.tags;
    const lockPhrase = data.lockPhrase !== undefined ? data.lockPhrase : (existing.lockPhrase ?? '');
    const lightingVariants =
      data.lightingVariants !== undefined
        ? data.lightingVariants
        : (existing.lightingVariants ?? []);
    const referenceImageChanged =
      data.referenceImageUrl !== undefined &&
      data.referenceImageUrl !== existing.referenceImageUrl;
    const referenceViews = this.normalizeReferenceViews(
      data.referenceViews !== undefined
        ? data.referenceViews
        : (existing.referenceViews ?? []),
      ts,
    );
    let referenceImageUrl = data.referenceImageUrl ?? existing.referenceImageUrl;
    const front = referenceViews.find((view) => view.kind === 'front_anchor');
    if (referenceImageChanged && data.referenceViews === undefined) {
      for (const view of referenceViews) {
        if (view.kind === 'front_anchor') {
          view.imageUrl = referenceImageUrl;
        } else {
          view.stale = true;
        }
      }
    } else if (front) {
      if (data.referenceImageUrl !== undefined) {
        front.imageUrl = referenceImageUrl;
      } else if (front.imageUrl) {
        referenceImageUrl = front.imageUrl;
      }
    }
    this.db.run(
      `UPDATE assets SET type = ?, name = ?, summary = ?, appearance_prompt = ?, consistency_seed = ?, voice_profile = ?, reference_image_url = ?, lock_phrase = ?, reference_views = ?, lighting_variants = ?, wardrobes = ?, tags = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      type,
      name,
      summary,
      appearancePrompt,
      consistencySeed,
      voiceProfile,
      referenceImageUrl,
      lockPhrase,
      JSON.stringify(referenceViews),
      JSON.stringify(lightingVariants),
      JSON.stringify(wardrobes),
      JSON.stringify(tags),
      actorName,
      ts,
      id,
    );
    return this.getAsset(id);
  }

  deleteAsset(id: string): boolean {
    const asset = this.getAsset(id);
    if (!asset) return false;
    return this.db.transaction(() => {
      const ts = nowIso();
      const wardrobeIds = new Set(
        (asset.wardrobes ?? [])
          .map((wardrobe) => wardrobe.id)
          .filter((wardrobeId) => wardrobeId.length > 0),
      );
      const rows = this.db.all<Row>(
        `SELECT s.id, s.bound_asset_ids, s.speaker_asset_id, s.wardrobe_id FROM shots s JOIN episodes e ON s.episode_id = e.id
         WHERE e.project_id = ?`,
        asset.projectId,
      );
      for (const row of rows) {
        const shotId = str(row, 'id');
        const bound = jsonArray<string>(row.bound_asset_ids).filter((boundId) => boundId !== id);
        const speaker = optStr(row, 'speaker_asset_id');
        const boundChanged = bound.length !== jsonArray<string>(row.bound_asset_ids).length;
        if (boundChanged) {
          this.db.run(
            'UPDATE shots SET bound_asset_ids = ?, updated_at = ? WHERE id = ?',
            JSON.stringify(bound),
            ts,
            shotId,
          );
        }
        if (speaker === id) {
          this.db.run('UPDATE shots SET speaker_asset_id = NULL, updated_at = ? WHERE id = ?', ts, shotId);
        }
        const wardrobeId = optStr(row, 'wardrobe_id');
        if (wardrobeId && wardrobeIds.has(wardrobeId)) {
          this.db.run('UPDATE shots SET wardrobe_id = NULL, updated_at = ? WHERE id = ?', ts, shotId);
        }
      }
      const sceneRows = this.db.all<Row>(
        `SELECT sc.id, sc.staging FROM scenes sc JOIN episodes e ON sc.episode_id = e.id
         WHERE e.project_id = ? AND sc.staging IS NOT NULL`,
        asset.projectId,
      );
      for (const row of sceneRows) {
        const rawStaging = row.staging;
        if (typeof rawStaging !== 'string' || rawStaging.trim().length === 0) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawStaging);
        } catch {
          continue;
        }
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          !Array.isArray((parsed as { placements?: unknown }).placements)
        ) {
          continue;
        }
        const staging = parsed as SceneStaging;
        const placements = staging.placements.filter((placement) => placement?.assetId !== id);
        if (placements.length === staging.placements.length) continue;
        const nextStaging: SceneStaging = { ...staging, placements, updatedAt: ts };
        this.db.run(
          'UPDATE scenes SET staging = ?, updated_at = ? WHERE id = ?',
          JSON.stringify(nextStaging),
          ts,
          str(row, 'id'),
        );
      }
      const result = this.db.run('DELETE FROM assets WHERE id = ?', id);
      return Number(result.changes) > 0;
    });
  }

  /* ----------------------------- Shots ---------------------------------- */

  listShotsByProject(projectId: string): Shot[] {
    return this.db
      .all<Row>(
        `SELECT s.* FROM shots s JOIN episodes e ON s.episode_id = e.id
         WHERE e.project_id = ? ORDER BY e.order_index ASC, s.order_index ASC, s.rowid ASC`,
        projectId,
      )
      .map(mapShot);
  }

  listShotsByEpisode(episodeId: string): Shot[] {
    return this.db
      .all<Row>(
        'SELECT * FROM shots WHERE episode_id = ? ORDER BY order_index ASC, rowid ASC',
        episodeId,
      )
      .map(mapShot);
  }

  getShot(id: string): Shot | undefined {
    const row = this.db.get<Row>('SELECT * FROM shots WHERE id = ?', id);
    return row ? mapShot(row) : undefined;
  }

  getShotContext(id: string): ShotContext | undefined {
    const shot = this.getShot(id);
    if (!shot) return undefined;
    const episode = this.getEpisode(shot.episodeId);
    if (!episode) return undefined;
    return { shot, episode, projectId: episode.projectId };
  }

  private resolveEpisodeProject(episodeId: string): string | undefined {
    const episode = this.getEpisode(episodeId);
    return episode?.projectId;
  }

  private validateShotReferences(
    episodeId: string,
    sceneId: string | null | undefined,
    speakerAssetId: string | null | undefined,
    boundAssetIds: readonly string[] | null | undefined = [],
  ): void {
    if (sceneId) {
      const scene = this.getScene(sceneId);
      if (!scene || scene.episodeId !== episodeId) {
        throw new StoreError('Scene does not belong to this episode', 'INVALID_REFERENCE');
      }
    }
    const projectId = this.resolveEpisodeProject(episodeId);
    if (speakerAssetId) {
      const asset = this.getAsset(speakerAssetId);
      if (!asset || !projectId || asset.projectId !== projectId) {
        throw new StoreError('Speaker asset does not belong to this project', 'INVALID_REFERENCE');
      }
    }
    const boundIds = [
      ...new Set(
        (boundAssetIds ?? []).filter(
          (boundId): boundId is string => typeof boundId === 'string' && boundId.length > 0,
        ),
      ),
    ];
    if (boundIds.length === 0) return;
    if (!projectId) {
      throw new StoreError('Bound assets do not belong to this project', 'INVALID_REFERENCE');
    }
    const placeholders = boundIds.map(() => '?').join(', ');
    const rows = this.db.all<Row>(
      `SELECT id, project_id FROM assets WHERE id IN (${placeholders})`,
      ...boundIds,
    );
    const validIds = new Set(
      rows
        .filter((row) => str(row, 'project_id') === projectId)
        .map((row) => str(row, 'id')),
    );
    if (boundIds.some((boundId) => !validIds.has(boundId))) {
      throw new StoreError('Bound asset does not belong to this project', 'INVALID_REFERENCE');
    }
  }

  createShot(episodeId: string, data: CreateShotData, actorName: string): Shot {
    this.validateShotReferences(
      episodeId,
      data.sceneId ?? null,
      data.speakerAssetId ?? null,
      data.boundAssetIds,
    );
    const ts = nowIso();
    const id = newId('sht');
    const siblings = this.listShotsByEpisode(episodeId);
    const orderIndex =
      data.orderIndex ?? (siblings.reduce((max, shot) => Math.max(max, shot.orderIndex), -1) + 1);
    this.db.run(
      `INSERT INTO shots (id, episode_id, scene_id, order_index, title, shot_size, camera_move, duration_sec, transition, visual_prompt, negative_prompt, motion_prompt, dialogue, speaker_asset_id, emotion, wardrobe_id, bound_asset_ids, media_history, start_frame_url, end_frame_url, video_url, audio_url, status, assignee_name, assignee_role, version, updated_by, updated_at, group_id, trim_start_sec, trim_end_sec, canvas_x, canvas_y)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', NULL, NULL, NULL, NULL, ?, NULL, NULL, 1, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      episodeId,
      data.sceneId ?? null,
      orderIndex,
      data.title,
      data.shotSize,
      data.cameraMove,
      data.durationSec,
      data.transition,
      data.visualPrompt,
      data.negativePrompt,
      data.motionPrompt ?? '',
      data.dialogue,
      data.speakerAssetId ?? null,
      data.emotion,
      data.wardrobeId ?? null,
      JSON.stringify(data.boundAssetIds),
      data.status,
      actorName,
      ts,
      data.groupId ?? null,
      data.trimStartSec ?? null,
      data.trimEndSec ?? null,
      data.canvasX ?? null,
      data.canvasY ?? null,
    );
    return this.getShot(id)!;
  }

  updateShot(id: string, data: UpdateShotData, actorName: string): Shot | undefined {
    const existing = this.getShot(id);
    if (!existing) return undefined;
    const sceneId =
      data.sceneId !== undefined ? data.sceneId : (existing.sceneId ?? null);
    const speakerAssetId =
      data.speakerAssetId !== undefined ? data.speakerAssetId : (existing.speakerAssetId ?? null);
    const boundAssetIds =
      data.boundAssetIds !== undefined ? data.boundAssetIds : existing.boundAssetIds;
    this.validateShotReferences(existing.episodeId, sceneId, speakerAssetId, boundAssetIds);
    const ts = nowIso();
    const pickText = <K extends keyof UpdateShotData>(key: K, fallback: string): string => {
      const value = data[key];
      return typeof value === 'string' ? value : fallback;
    };
    const assigneeName =
      data.assigneeName !== undefined ? data.assigneeName : (existing.assigneeName ?? null);
    const assigneeRole =
      data.assigneeRole !== undefined ? data.assigneeRole : (existing.assigneeRole ?? null);
    const wardrobeId =
      data.wardrobeId !== undefined ? data.wardrobeId : (existing.wardrobeId ?? null);
    const startFrameUrl =
      data.startFrameUrl !== undefined ? data.startFrameUrl : (existing.startFrameUrl ?? null);
    const endFrameUrl =
      data.endFrameUrl !== undefined ? data.endFrameUrl : (existing.endFrameUrl ?? null);
    const videoUrl = data.videoUrl !== undefined ? data.videoUrl : (existing.videoUrl ?? null);
    const audioUrl = data.audioUrl !== undefined ? data.audioUrl : (existing.audioUrl ?? null);
    const groupId = data.groupId !== undefined ? data.groupId : (existing.groupId ?? null);
    const trimStartSec =
      data.trimStartSec !== undefined ? data.trimStartSec : (existing.trimStartSec ?? null);
    const trimEndSec = data.trimEndSec !== undefined ? data.trimEndSec : (existing.trimEndSec ?? null);
    const canvasX = data.canvasX !== undefined ? data.canvasX : (existing.canvasX ?? null);
    const canvasY = data.canvasY !== undefined ? data.canvasY : (existing.canvasY ?? null);
    const history = [...(existing.mediaHistory ?? [])];
    const uploadCandidates: Array<[ShotMediaKind, string | null | undefined, string | undefined, string | null | undefined]> = [
      ['start_frame', startFrameUrl, existing.startFrameUrl, data.startFrameUrl],
      ['end_frame', endFrameUrl, existing.endFrameUrl, data.endFrameUrl],
      ['video', videoUrl, existing.videoUrl, data.videoUrl],
      ['audio', audioUrl, existing.audioUrl, data.audioUrl],
    ];
    for (const [kind, nextUrl, previousUrl, incoming] of uploadCandidates) {
      if (typeof incoming === 'string' && incoming.length > 0 && incoming !== previousUrl) {
        history.push({
          id: newId('take'),
          kind,
          url: nextUrl as string,
          engine: 'upload',
          createdAt: ts,
          createdBy: actorName,
        });
      }
    }
    const mediaHistory = trimMediaHistory(history);
    this.db.run(
      `UPDATE shots SET scene_id = ?, order_index = ?, title = ?, shot_size = ?, camera_move = ?, duration_sec = ?, transition = ?, visual_prompt = ?, negative_prompt = ?, motion_prompt = ?, dialogue = ?, speaker_asset_id = ?, emotion = ?, wardrobe_id = ?, bound_asset_ids = ?, media_history = ?, start_frame_url = ?, end_frame_url = ?, video_url = ?, audio_url = ?, status = ?, assignee_name = ?, assignee_role = ?, version = ?, updated_by = ?, updated_at = ?, group_id = ?, trim_start_sec = ?, trim_end_sec = ?, canvas_x = ?, canvas_y = ? WHERE id = ?`,
      sceneId ?? null,
      data.orderIndex ?? existing.orderIndex,
      pickText('title', existing.title),
      data.shotSize ?? existing.shotSize,
      data.cameraMove ?? existing.cameraMove,
      data.durationSec ?? existing.durationSec,
      pickText('transition', existing.transition),
      pickText('visualPrompt', existing.visualPrompt),
      pickText('negativePrompt', existing.negativePrompt),
      pickText('motionPrompt', existing.motionPrompt ?? ''),
      pickText('dialogue', existing.dialogue),
      speakerAssetId ?? null,
      pickText('emotion', existing.emotion),
      wardrobeId || null,
      JSON.stringify(data.boundAssetIds ?? existing.boundAssetIds),
      JSON.stringify(mediaHistory),
      startFrameUrl || null,
      endFrameUrl || null,
      videoUrl || null,
      audioUrl || null,
      data.status ?? existing.status,
      assigneeName || null,
      assigneeRole ?? null,
      existing.version + 1,
      actorName,
      ts,
      groupId || null,
      trimStartSec,
      trimEndSec,
      canvasX,
      canvasY,
      id,
    );
    return this.getShot(id);
  }

  appendShotMediaTake(
    shotId: string,
    takeInput: ShotMediaTakeInput,
    actorName: string,
  ): Shot | undefined {
    const existing = this.getShot(shotId);
    if (!existing) return undefined;
    const ts = nowIso();
    const take: ShotMediaTake = {
      id: takeInput.id && takeInput.id.length > 0 ? takeInput.id : newId('take'),
      kind: takeInput.kind,
      url: takeInput.url,
      createdAt: ts,
      createdBy: actorName,
    };
    if (takeInput.engine) take.engine = takeInput.engine;
    if (takeInput.prompt) take.prompt = takeInput.prompt;
    const history = trimMediaHistory([...(existing.mediaHistory ?? []), take]);
    const columnByKind: Record<ShotMediaKind, 'start_frame_url' | 'end_frame_url' | 'video_url' | 'audio_url'> = {
      start_frame: 'start_frame_url',
      end_frame: 'end_frame_url',
      video: 'video_url',
      audio: 'audio_url',
    };
    const column = columnByKind[take.kind];
    this.db.run(
      `UPDATE shots SET ${column} = ?, media_history = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      take.url,
      JSON.stringify(history),
      existing.version + 1,
      actorName,
      ts,
      shotId,
    );
    return this.getShot(shotId);
  }

  selectShotMediaTake(
    shotId: string,
    kind: ShotMediaKind,
    takeId: string,
    actorName: string,
  ): Shot | undefined {
    const existing = this.getShot(shotId);
    if (!existing) return undefined;
    const take = (existing.mediaHistory ?? []).find(
      (item) => item.kind === kind && item.id === takeId,
    );
    if (!take) {
      throw new StoreError('Media take not found for this shot', 'INVALID_TAKE');
    }
    const columnByKind: Record<ShotMediaKind, 'start_frame_url' | 'end_frame_url' | 'video_url' | 'audio_url'> = {
      start_frame: 'start_frame_url',
      end_frame: 'end_frame_url',
      video: 'video_url',
      audio: 'audio_url',
    };
    const column = columnByKind[kind];
    const ts = nowIso();
    this.db.run(
      `UPDATE shots SET ${column} = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      take.url,
      existing.version + 1,
      actorName,
      ts,
      shotId,
    );
    return this.getShot(shotId);
  }

  claimShot(id: string, assigneeName: string, assigneeRole: StudioRole, actorName: string): Shot | undefined {
    const existing = this.getShot(id);
    if (!existing) return undefined;
    const ts = nowIso();
    const nextStatus: ShotStatus = existing.status === 'draft' ? 'in_progress' : existing.status;
    this.db.run(
      `UPDATE shots SET assignee_name = ?, assignee_role = ?, status = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      assigneeName,
      assigneeRole,
      nextStatus,
      existing.version + 1,
      actorName,
      ts,
      id,
    );
    return this.getShot(id);
  }

  deleteShot(id: string): boolean {
    const result = this.db.run('DELETE FROM shots WHERE id = ?', id);
    return Number(result.changes) > 0;
  }

  reorderShots(episodeId: string, ids: string[], actorName: string): Shot[] {
    return this.db.transaction(() => {
      const existing = this.listShotsByEpisode(episodeId);
      const existingIds = new Set(existing.map((shot) => shot.id));
      if (
        ids.length !== existing.length ||
        ids.some((id) => !existingIds.has(id)) ||
        new Set(ids).size !== existing.length
      ) {
        throw new StoreError('Shot ids do not match the episode shots', 'INVALID_REORDER');
      }
      const ts = nowIso();
      ids.forEach((id, index) => {
        this.db.run(
          'UPDATE shots SET order_index = ?, updated_by = ?, updated_at = ? WHERE id = ? AND episode_id = ?',
          index,
          actorName,
          ts,
          id,
          episodeId,
        );
      });
      return this.listShotsByEpisode(episodeId);
    });
  }

  /* ----------------------------- Pins ----------------------------------- */

  listPins(projectId: string): ReviewPin[] {
    return this.db
      .all<Row>(
        `SELECT p.* FROM pins p JOIN shots s ON p.shot_id = s.id JOIN episodes e ON s.episode_id = e.id
         WHERE e.project_id = ? ORDER BY p.created_at ASC, p.rowid ASC`,
        projectId,
      )
      .map(mapPin);
  }

  listPinsByShot(shotId: string): ReviewPin[] {
    return this.db
      .all<Row>('SELECT * FROM pins WHERE shot_id = ? ORDER BY created_at ASC, rowid ASC', shotId)
      .map(mapPin);
  }

  getPin(id: string): ReviewPin | undefined {
    const row = this.db.get<Row>('SELECT * FROM pins WHERE id = ?', id);
    return row ? mapPin(row) : undefined;
  }

  getPinContext(id: string): PinContext | undefined {
    const pin = this.getPin(id);
    if (!pin) return undefined;
    const ctx = this.getShotContext(pin.shotId);
    if (!ctx) return undefined;
    return { pin, shot: ctx.shot, projectId: ctx.projectId };
  }

  createPin(shotId: string, data: CreatePinData, actor: ActorInfo): ReviewPin {
    const ts = nowIso();
    const id = newId('pin');
    this.db.run(
      `INSERT INTO pins (id, shot_id, frame_target, x_percent, y_percent, author_name, author_role, author_color, content, resolved, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      id,
      shotId,
      data.frameTarget,
      data.xPercent,
      data.yPercent,
      actor.name,
      actor.role,
      actor.color,
      data.content,
      ts,
      ts,
    );
    return this.getPin(id)!;
  }

  updatePin(id: string, data: UpdatePinData): ReviewPin | undefined {
    const existing = this.getPin(id);
    if (!existing) return undefined;
    const ts = nowIso();
    this.db.run(
      `UPDATE pins SET frame_target = ?, x_percent = ?, y_percent = ?, content = ?, resolved = ?, updated_at = ? WHERE id = ?`,
      data.frameTarget ?? existing.frameTarget,
      data.xPercent ?? existing.xPercent,
      data.yPercent ?? existing.yPercent,
      data.content ?? existing.content,
      (data.resolved ?? existing.resolved) ? 1 : 0,
      ts,
      id,
    );
    return this.getPin(id);
  }

  deletePin(id: string): boolean {
    const result = this.db.run('DELETE FROM pins WHERE id = ?', id);
    return Number(result.changes) > 0;
  }

  /* --------------------------- Activities ------------------------------- */

  listActivities(projectId: string, limit = 80): ActivityLog[] {
    return this.db
      .all<Row>(
        'SELECT * FROM activities WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
        projectId,
        limit,
      )
      .map(mapActivity);
  }

  addActivity(input: {
    projectId: string;
    actor: ActorInfo;
    actionType: string;
    summary: string;
    entityType?: EntityType | string;
    entityId?: string;
  }): ActivityLog {
    const id = newId('act');
    const ts = nowIso();
    this.db.run(
      `INSERT INTO activities (id, project_id, actor_name, actor_role, actor_color, action_type, summary, entity_type, entity_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.projectId,
      input.actor.name,
      input.actor.role,
      input.actor.color,
      input.actionType,
      input.summary,
      input.entityType ?? null,
      input.entityId ?? null,
      ts,
    );
    const row = this.db.get<Row>('SELECT * FROM activities WHERE id = ?', id);
    return mapActivity(row!);
  }

  /* ------------------------------ Chat ---------------------------------- */

  listChat(projectId: string, limit = 300): ChatMessage[] {
    const rows = this.db.all<Row>(
      `SELECT * FROM (
         SELECT *, rowid AS _rid FROM chat_messages WHERE project_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?
       ) ORDER BY created_at ASC, _rid ASC`,
      projectId,
      limit,
    );
    return rows.map(mapChat);
  }

  addChat(input: {
    projectId: string;
    actor: ActorInfo;
    content: string;
    shotRefId?: string;
  }): ChatMessage {
    const id = newId('msg');
    const ts = nowIso();
    this.db.run(
      `INSERT INTO chat_messages (id, project_id, actor_name, actor_role, actor_color, content, shot_ref_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.projectId,
      input.actor.name,
      input.actor.role,
      input.actor.color,
      input.content,
      input.shotRefId ?? null,
      ts,
    );
    const row = this.db.get<Row>('SELECT * FROM chat_messages WHERE id = ?', id);
    return mapChat(row!);
  }

  /* --------------------------- Outline chat ----------------------------- */

  listOutlineChat(projectId: string): OutlineChatMessage[] {
    return this.db
      .all<Row>(
        `SELECT id, project_id, role, content, engine, phase, changes_summary, suggested_questions, action_card, action_card_submission, created_at
         FROM outline_chat_messages
         WHERE project_id = ?
         ORDER BY created_at ASC, rowid ASC`,
        projectId,
      )
      .map(mapOutlineChat);
  }

  appendOutlineChat(input: {
    projectId: string;
    role: 'user' | 'assistant';
    content: string;
    engine?: 'llm' | 'local' | null;
    phase?: 'brainstorm' | 'outline';
    changesSummary?: string | null;
    /**
     * Present only on assistant messages that actually changed `project.outline`.
     * `null` is meaningful: it snapshots "there was no outline before this edit"
     * and serializes as JSON `null`, which is distinct from SQL NULL (no undo).
     */
    previousOutline?: ProjectOutline | null;
    suggestedQuestions?: string[];
    actionCard?: ActionCard | null;
    actionCardSubmission?: ActionCardSubmission | null;
  }): OutlineChatMessage {
    const id = newId('ocm');
    const ts = nowIso();
    const previousOutlineJson =
      input.previousOutline === undefined ? null : JSON.stringify(input.previousOutline);
    const questions = (input.suggestedQuestions ?? [])
      .map((question) => question.trim().slice(0, 200))
      .filter((question) => question.length > 0)
      .slice(0, 4);
    const actionCardJson = input.actionCard ? JSON.stringify(input.actionCard) : null;
    const actionCardSubmissionJson = input.actionCardSubmission
      ? JSON.stringify(input.actionCardSubmission)
      : null;
    this.db.run(
      `INSERT INTO outline_chat_messages
        (id, project_id, role, content, engine, phase, changes_summary, previous_outline, suggested_questions, action_card, action_card_submission, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.projectId,
      input.role,
      input.content,
      input.engine ?? null,
      input.phase ?? 'outline',
      input.changesSummary ?? null,
      previousOutlineJson,
      questions.length > 0 ? JSON.stringify(questions) : null,
      actionCardJson,
      actionCardSubmissionJson,
      ts,
    );
    const row = this.db.get<Row>('SELECT * FROM outline_chat_messages WHERE id = ?', id);
    return mapOutlineChat(row!);
  }

  markOutlineChatCardSubmitted(
    projectId: string,
    messageId: string,
    submission: ActionCardSubmission,
  ): OutlineChatMessage | undefined {
    const existing = this.db.get<Row>(
      'SELECT * FROM outline_chat_messages WHERE id = ? AND project_id = ?',
      messageId,
      projectId,
    );
    if (!existing) return undefined;
    this.db.run(
      'UPDATE outline_chat_messages SET action_card_submission = ? WHERE id = ? AND project_id = ?',
      JSON.stringify(submission),
      messageId,
      projectId,
    );
    const updated = this.db.get<Row>(
      'SELECT * FROM outline_chat_messages WHERE id = ? AND project_id = ?',
      messageId,
      projectId,
    );
    return updated ? mapOutlineChat(updated) : undefined;
  }

  private countOutlineChat(projectId: string): number {
    const row = this.db.get<Row>(
      'SELECT COUNT(*) AS count FROM outline_chat_messages WHERE project_id = ?',
      projectId,
    );
    return row ? num(row, 'count', 0) : 0;
  }

  /**
   * Idempotently copies pre-creation brainstorm messages into the DB. Only
   * inserts when the project has no persisted outline chat rows yet.
   */
  seedOutlineChat(
    projectId: string,
    messages: Array<{
      role: 'user' | 'assistant';
      content: string;
      actionCard?: ActionCard | null;
      actionCardSubmission?: ActionCardSubmission | null;
    }>,
  ): { seeded: boolean; count: number } {
    if (this.countOutlineChat(projectId) > 0) {
      return { seeded: false, count: this.countOutlineChat(projectId) };
    }
    return this.db.transaction(() => {
      const existing = this.countOutlineChat(projectId);
      if (existing > 0) return { seeded: false, count: existing };
      let inserted = 0;
      for (const message of messages) {
        const content = message.content.trim().slice(0, 4000);
        if (!content) continue;
        this.appendOutlineChat({
          projectId,
          role: message.role === 'assistant' ? 'assistant' : 'user',
          content,
          engine: null,
          phase: 'brainstorm',
          ...(message.actionCard ? { actionCard: message.actionCard } : {}),
          ...(message.actionCardSubmission
            ? { actionCardSubmission: message.actionCardSubmission }
            : {}),
        });
        inserted += 1;
      }
      return { seeded: inserted > 0, count: inserted };
    });
  }

  getLastUndoableOutlineChat(
    projectId: string,
  ): { id: string; previousOutline: ProjectOutline | null } | undefined {
    const row = this.db.get<Row>(
      `SELECT id, previous_outline FROM outline_chat_messages
       WHERE project_id = ? AND previous_outline IS NOT NULL
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      projectId,
    );
    if (!row) return undefined;
    const raw = row.previous_outline;
    if (typeof raw !== 'string') return undefined;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null) return { id: str(row, 'id'), previousOutline: null };
      const outline = projectOutlineSchema.safeParse(parsed);
      if (!outline.success) return undefined;
      return { id: str(row, 'id'), previousOutline: outline.data };
    } catch {
      return undefined;
    }
  }

  clearOutlineChatUndo(messageId: string): void {
    this.db.run('UPDATE outline_chat_messages SET previous_outline = NULL WHERE id = ?', messageId);
  }

  /* ---------------------------- Stage chat ------------------------------ */

  listStageChat(
    projectId: string,
    stage: StageChatStage,
    episodeId?: string | null,
  ): StageChatMessage[] {
    const episode = stage === 'assets' ? null : (episodeId ?? null);
    const rows =
      episode === null
        ? this.db.all<Row>(
            `SELECT id, project_id, stage, episode_id, role, content, engine, changes_summary,
                    previous_snapshot, suggested_questions, action_card, action_card_submission, created_at
             FROM stage_chat_messages
             WHERE project_id = ? AND stage = ? AND episode_id IS NULL
             ORDER BY created_at ASC, rowid ASC`,
            projectId,
            stage,
          )
        : this.db.all<Row>(
            `SELECT id, project_id, stage, episode_id, role, content, engine, changes_summary,
                    previous_snapshot, suggested_questions, action_card, action_card_submission, created_at
             FROM stage_chat_messages
             WHERE project_id = ? AND stage = ? AND episode_id = ?
             ORDER BY created_at ASC, rowid ASC`,
            projectId,
            stage,
            episode,
          );
    return rows.map(mapStageChat);
  }

  appendStageChat(input: {
    projectId: string;
    stage: StageChatStage;
    episodeId?: string | null;
    role: 'user' | 'assistant';
    content: string;
    engine?: 'llm' | 'local' | null;
    changesSummary?: string | null;
    previousSnapshot?: StageChatPreviousSnapshot | null;
    suggestedQuestions?: string[];
    actionCard?: ActionCard | null;
    actionCardSubmission?: ActionCardSubmission | null;
  }): StageChatMessage {
    const id = newId('scm');
    const ts = nowIso();
    const episodeId = input.stage === 'assets' ? null : (input.episodeId ?? null);
    const previousSnapshotJson =
      input.previousSnapshot === undefined ? null : JSON.stringify(input.previousSnapshot);
    const questions = (input.suggestedQuestions ?? [])
      .map((question) => question.trim().slice(0, 200))
      .filter((question) => question.length > 0)
      .slice(0, 3);
    const actionCardJson = input.actionCard ? JSON.stringify(input.actionCard) : null;
    const actionCardSubmissionJson = input.actionCardSubmission
      ? JSON.stringify(input.actionCardSubmission)
      : null;
    this.db.run(
      `INSERT INTO stage_chat_messages
        (id, project_id, stage, episode_id, role, content, engine, changes_summary, previous_snapshot, suggested_questions, action_card, action_card_submission, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.projectId,
      input.stage,
      episodeId,
      input.role,
      input.content,
      input.engine ?? null,
      input.changesSummary ?? null,
      previousSnapshotJson,
      questions.length > 0 ? JSON.stringify(questions) : null,
      actionCardJson,
      actionCardSubmissionJson,
      ts,
    );
    const row = this.db.get<Row>('SELECT * FROM stage_chat_messages WHERE id = ?', id);
    return mapStageChat(row!);
  }

  markStageChatCardSubmitted(
    projectId: string,
    messageId: string,
    submission: ActionCardSubmission,
  ): StageChatMessage | undefined {
    const existing = this.db.get<Row>(
      'SELECT * FROM stage_chat_messages WHERE id = ? AND project_id = ?',
      messageId,
      projectId,
    );
    if (!existing) return undefined;
    this.db.run(
      'UPDATE stage_chat_messages SET action_card_submission = ? WHERE id = ? AND project_id = ?',
      JSON.stringify(submission),
      messageId,
      projectId,
    );
    const updated = this.db.get<Row>(
      'SELECT * FROM stage_chat_messages WHERE id = ? AND project_id = ?',
      messageId,
      projectId,
    );
    return updated ? mapStageChat(updated) : undefined;
  }

  getLastUndoableStageChat(
    projectId: string,
    stage: StageChatStage,
    episodeId?: string | null,
  ): { id: string; previousSnapshot: StageChatPreviousSnapshot } | undefined {
    const episode = stage === 'assets' ? null : (episodeId ?? null);
    const row =
      episode === null
        ? this.db.get<Row>(
            `SELECT id, previous_snapshot FROM stage_chat_messages
             WHERE project_id = ? AND stage = ? AND episode_id IS NULL AND previous_snapshot IS NOT NULL
             ORDER BY created_at DESC, rowid DESC LIMIT 1`,
            projectId,
            stage,
          )
        : this.db.get<Row>(
            `SELECT id, previous_snapshot FROM stage_chat_messages
             WHERE project_id = ? AND stage = ? AND episode_id = ? AND previous_snapshot IS NOT NULL
             ORDER BY created_at DESC, rowid DESC LIMIT 1`,
            projectId,
            stage,
            episode,
          );
    if (!row) return undefined;
    const raw = row.previous_snapshot;
    if (typeof raw !== 'string') return undefined;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
      return {
        id: str(row, 'id'),
        previousSnapshot: parsed as StageChatPreviousSnapshot,
      };
    } catch {
      return undefined;
    }
  }

  clearStageChatUndo(messageId: string): void {
    this.db.run('UPDATE stage_chat_messages SET previous_snapshot = NULL WHERE id = ?', messageId);
  }

  /* ------------------------------ Jobs ---------------------------------- */

  createJob(input: {
    projectId: string;
    episodeId?: string;
    type: RenderJobType;
    shotId?: string;
    totalItems?: number;
    completedItems?: number;
  }): RenderJob {
    const id = newId('job');
    const ts = nowIso();
    this.db.run(
      `INSERT INTO render_jobs (id, project_id, episode_id, shot_id, type, status, progress, stage, total_items, completed_items, output_url, error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'queued', 0, '排队中', ?, ?, NULL, NULL, ?, ?)`,
      id,
      input.projectId,
      input.episodeId ?? '',
      input.shotId ?? null,
      input.type,
      input.totalItems ?? null,
      input.completedItems ?? null,
      ts,
      ts,
    );
    return this.getJob(id)!;
  }

  updateJob(
    id: string,
    patch: Partial<
      Pick<
        RenderJob,
        | 'status'
        | 'progress'
        | 'stage'
        | 'outputUrl'
        | 'error'
        | 'shotId'
        | 'totalItems'
        | 'completedItems'
        | 'failedItemIds'
      >
    >,
  ): RenderJob | undefined {
    const existing = this.getJob(id);
    if (!existing) return undefined;
    const ts = nowIso();
    const status = patch.status ?? existing.status;
    const progress = patch.progress ?? existing.progress;
    const stage = patch.stage ?? existing.stage;
    const outputUrl = patch.outputUrl !== undefined ? patch.outputUrl : (existing.outputUrl ?? null);
    const error = patch.error !== undefined ? patch.error : (existing.error ?? null);
    const shotId = patch.shotId !== undefined ? patch.shotId : (existing.shotId ?? null);
    const totalItems =
      patch.totalItems !== undefined ? patch.totalItems : (existing.totalItems ?? null);
    const completedItems =
      patch.completedItems !== undefined ? patch.completedItems : (existing.completedItems ?? null);
    const failedItemIds =
      patch.failedItemIds !== undefined
        ? JSON.stringify(patch.failedItemIds)
        : existing.failedItemIds !== undefined
          ? JSON.stringify(existing.failedItemIds)
          : null;
    this.db.run(
      `UPDATE render_jobs SET status = ?, progress = ?, stage = ?, shot_id = ?, total_items = ?, completed_items = ?, output_url = ?, error = ?, failed_item_ids = ?, updated_at = ? WHERE id = ?`,
      status,
      progress,
      stage,
      shotId || null,
      totalItems,
      completedItems,
      outputUrl || null,
      error || null,
      failedItemIds,
      ts,
      id,
    );
    return this.getJob(id);
  }

  getJob(id: string): RenderJob | undefined {
    const row = this.db.get<Row>('SELECT * FROM render_jobs WHERE id = ?', id);
    return row ? mapJob(row) : undefined;
  }

  listJobsByEpisode(episodeId: string): RenderJob[] {
    return this.db
      .all<Row>(
        'SELECT * FROM render_jobs WHERE episode_id = ? ORDER BY created_at DESC, rowid DESC',
        episodeId,
      )
      .map(mapJob);
  }

  markPendingJobsAfterRestart(): void {
    const ts = nowIso();
    this.db.run(
      `UPDATE render_jobs SET status = 'failed', error = 'Server restarted before render finished', stage = '已中断', updated_at = ? WHERE status IN ('queued', 'running')`,
      ts,
    );
  }

  /* ----------------------------- Settings ------------------------------- */

  getSettings(): ProviderSettings {
    const row = this.db.get<Row>('SELECT value FROM app_settings WHERE key = ?', 'providers');
    if (!row || typeof row.value !== 'string') return structuredClone(DEFAULT_PROVIDER_SETTINGS);
    try {
      const parsed = JSON.parse(row.value) as Partial<ProviderSettings>;
      return this.mergeSettings(parsed);
    } catch {
      return structuredClone(DEFAULT_PROVIDER_SETTINGS);
    }
  }

  mergeSettings(partial: Partial<ProviderSettings>): ProviderSettings {
    const base = DEFAULT_PROVIDER_SETTINGS;
    const merged: ProviderSettings = {
      mode: (partial.mode ?? base.mode) as ProviderMode,
      llm: { ...base.llm, ...(partial.llm ?? {}) },
      image: { ...base.image, ...(partial.image ?? {}) },
      video: { ...base.video, ...(partial.video ?? {}) },
      tts: { ...base.tts, ...(partial.tts ?? {}) },
    };
    if (partial.agentPrompts !== undefined) {
      const agentPrompts: NonNullable<ProviderSettings['agentPrompts']> = {};
      for (const [role, prompt] of Object.entries(partial.agentPrompts)) {
        if (typeof prompt === 'string') {
          agentPrompts[role as keyof typeof agentPrompts] = prompt;
        }
      }
      merged.agentPrompts = agentPrompts;
    }
    return merged;
  }

  saveSettings(settings: ProviderSettings): ProviderSettings {
    const ts = nowIso();
    this.db.run(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('providers', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      JSON.stringify(settings),
      ts,
    );
    return this.getSettings();
  }
}

/** Presence rows are ephemeral and tracked in memory by the collab hub. */
export type StoredPeerPresence = PeerPresence;
