import { z } from 'zod';
import {
  AGENT_CREW_OPERATION_VALUES,
  AGENT_CREW_STEP_STATUS_VALUES,
  AGENT_ROLE_VALUES,
  ASSET_TYPE_VALUES,
  ASPECT_RATIO_VALUES,
  AUDIO_OVERFLOW_POLICY_VALUES,
  BATCH_SHOT_TARGET_VALUES,
  BENCHMARK_PACING_TAG_VALUES,
  CAMERA_MOVE_VALUES,
  DEFAULT_VISUAL_STYLE,
  ENTITY_TYPE_VALUES,
  EXPORT_FPS_VALUES,
  EXPORT_RESOLUTION_VALUES,
  FRAME_TARGET_VALUES,
  PROVIDER_MODE_VALUES,
  PROVIDER_PRESET_KINDS,
  QUALITY_SEVERITY_VALUES,
  QUALITY_STAGE_VALUES,
  REFERENCE_VIEW_KIND_VALUES,
  SHOT_MEDIA_KIND_VALUES,
  SHOT_SIZE_VALUES,
  SHOT_STATUS_VALUES,
  STAGING_ACTOR_KIND_VALUES,
  STAGING_FACING_VALUES,
  STAGING_POSTURE_VALUES,
  STUDIO_ROLE_VALUES,
  STUDIO_TAB_VALUES,
  TRANSITION_VALUES,
  VIDEO_ASYNC_MODE_VALUES,
} from './types.js';
import type { Project } from './types.js';

/* -------------------------------------------------------------------------- */
/* Primitive enum schemas                                                      */
/* -------------------------------------------------------------------------- */

export const studioRoleSchema = z.enum(STUDIO_ROLE_VALUES);
export const aspectRatioSchema = z.enum(ASPECT_RATIO_VALUES);
export const shotStatusSchema = z.enum(SHOT_STATUS_VALUES);
export const assetTypeSchema = z.enum(ASSET_TYPE_VALUES);
export const shotSizeSchema = z.enum(SHOT_SIZE_VALUES);
export const cameraMoveSchema = z.enum(CAMERA_MOVE_VALUES);
export const frameTargetSchema = z.enum(FRAME_TARGET_VALUES);
export const providerModeSchema = z.enum(PROVIDER_MODE_VALUES);
export const studioTabSchema = z.enum(STUDIO_TAB_VALUES);
export const entityTypeSchema = z.enum(ENTITY_TYPE_VALUES);
export const shotMediaKindSchema = z.enum(SHOT_MEDIA_KIND_VALUES);
export const exportResolutionSchema = z.enum(EXPORT_RESOLUTION_VALUES);
export const exportFpsSchema = z.union([z.literal(25), z.literal(30)]);
export const audioOverflowPolicySchema = z.enum(AUDIO_OVERFLOW_POLICY_VALUES);
export const transitionSchema = z.enum(TRANSITION_VALUES);
export const videoAsyncModeSchema = z.enum(VIDEO_ASYNC_MODE_VALUES);
export const batchShotTargetSchema = z.enum(BATCH_SHOT_TARGET_VALUES);
export const referenceViewKindSchema = z.enum(REFERENCE_VIEW_KIND_VALUES);
export const stagingFacingSchema = z.enum(STAGING_FACING_VALUES);
export const stagingPostureSchema = z.enum(STAGING_POSTURE_VALUES);
export const stagingActorKindSchema = z.enum(STAGING_ACTOR_KIND_VALUES);
export const qualitySeveritySchema = z.enum(QUALITY_SEVERITY_VALUES);
export const qualityStageSchema = z.enum(QUALITY_STAGE_VALUES);
export const providerPresetKindSchema = z.enum(PROVIDER_PRESET_KINDS);
export const agentRoleSchema = z.enum(AGENT_ROLE_VALUES);
export const agentCrewOperationKindSchema = z.enum(AGENT_CREW_OPERATION_VALUES);
export const agentCrewStepStatusSchema = z.enum(AGENT_CREW_STEP_STATUS_VALUES);
export const benchmarkPacingTagSchema = z.enum(BENCHMARK_PACING_TAG_VALUES);

const nonEmptyText = z.string().trim().min(1);
const optionalText = z.string().trim();
const nullableId = z.string().min(1).nullable().optional();

function requireAtLeastOneField<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field must be provided',
  });
}

function hasValidTrimRange(value: { trimStartSec?: number | null; trimEndSec?: number | null }): boolean {
  if (typeof value.trimStartSec === 'number' && typeof value.trimEndSec === 'number') {
    return value.trimEndSec > value.trimStartSec;
  }
  return true;
}

const trimRangeIssue = {
  message: 'trimEndSec must be greater than trimStartSec',
  path: ['trimEndSec'],
};

/* -------------------------------------------------------------------------- */
/* Outline Bible                                                               */
/* -------------------------------------------------------------------------- */

export const outlineCharacterSummarySchema = z.object({
  name: nonEmptyText,
  role: optionalText.default(''),
  motivation: optionalText.default(''),
  arc: optionalText.default(''),
  appearanceHint: optionalText.optional(),
  voiceHint: optionalText.optional(),
});

export const outlineBeatHookSchema = z.object({
  episodeNumber: z.number().int().min(1),
  timestampHint: optionalText.default(''),
  hookType: optionalText.default(''),
  summary: optionalText.default(''),
});

export const outlineEpisodeSynopsisSchema = z.object({
  episodeNumber: z.number().int().min(1),
  title: optionalText.default(''),
  summary: optionalText.default(''),
  cliffhanger: optionalText.default(''),
  keyLocations: z.array(z.string().trim().min(1)).default([]),
  keyCharacters: z.array(z.string().trim().min(1)).default([]),
});

export const outlineAssetHintSchema = z.object({
  type: assetTypeSchema,
  name: nonEmptyText,
  note: optionalText.default(''),
  isNarrativeProp: z.boolean().optional(),
});

export const projectOutlineSchema = z.object({
  sourceSummary: optionalText.default(''),
  adaptationNotes: optionalText.default(''),
  coreConflict: optionalText.default(''),
  targetEpisodeCount: z.number().int().min(1).max(120).default(10),
  characters: z.array(outlineCharacterSummarySchema).default([]),
  hookTable: z.array(outlineBeatHookSchema).default([]),
  episodes: z.array(outlineEpisodeSynopsisSchema).default([]),
  assetHints: z.array(outlineAssetHintSchema).default([]),
  updatedAt: z.string().default(''),
});

/* -------------------------------------------------------------------------- */
/* Projects                                                                    */
/* -------------------------------------------------------------------------- */

export const createProjectSchema = z.object({
  title: nonEmptyText,
  logline: optionalText.default(''),
  genre: optionalText.default('短剧'),
  visualStyle: optionalText.default(DEFAULT_VISUAL_STYLE),
  aspectRatio: aspectRatioSchema.default('9:16'),
});

export const updateProjectSchema = requireAtLeastOneField(
  z.object({
    title: nonEmptyText.optional(),
    logline: optionalText.optional(),
    genre: optionalText.optional(),
    visualStyle: optionalText.optional(),
    aspectRatio: aspectRatioSchema.optional(),
    outline: projectOutlineSchema.nullable().optional(),
  }),
);

/* -------------------------------------------------------------------------- */
/* Episodes                                                                    */
/* -------------------------------------------------------------------------- */

export const createEpisodeSchema = z.object({
  title: nonEmptyText,
  synopsis: optionalText.default(''),
  episodeNumber: z.number().int().min(1).optional(),
  orderIndex: z.number().int().min(0).optional(),
  bgmVolume: z.number().min(0).max(1).default(0.8),
  bgmUrl: optionalText.nullable().optional(),
  bgmName: optionalText.nullable().optional(),
});

export const updateEpisodeSchema = requireAtLeastOneField(
  z.object({
    title: nonEmptyText.optional(),
    synopsis: optionalText.optional(),
    episodeNumber: z.number().int().min(1).optional(),
    orderIndex: z.number().int().min(0).optional(),
    bgmVolume: z.number().min(0).max(1).optional(),
    bgmUrl: optionalText.nullable().optional(),
    bgmName: optionalText.nullable().optional(),
  }),
);

/* -------------------------------------------------------------------------- */
/* Script scenes                                                               */
/* -------------------------------------------------------------------------- */

export const dialogueLineSchema = z.object({
  id: z.string().min(1).optional(),
  speaker: nonEmptyText,
  emotion: optionalText.default('平静'),
  text: nonEmptyText,
});

export const stagingActorPlacementSchema = z.object({
  id: z.string().min(1).optional(),
  assetId: z.string().min(1).optional(),
  name: nonEmptyText,
  kind: stagingActorKindSchema,
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  facing: stagingFacingSchema.default('S'),
  posture: stagingPostureSchema.default('standing'),
  anchorNote: optionalText.optional(),
});

export const sceneStagingSchema = z.object({
  roomLabel: optionalText.optional(),
  widthRatio: z.number().positive().max(20).optional(),
  heightRatio: z.number().positive().max(20).optional(),
  placements: z.array(stagingActorPlacementSchema).default([]),
  blockingText: optionalText.default(''),
  updatedAt: z.string().optional(),
});

export const createSceneSchema = z.object({
  orderIndex: z.number().int().min(0).optional(),
  heading: nonEmptyText,
  location: optionalText.default(''),
  timeOfDay: optionalText.default('夜'),
  action: optionalText.default(''),
  dialogueLines: z.array(dialogueLineSchema).default([]),
  hookTag: optionalText.nullable().optional(),
  notes: optionalText.default(''),
  staging: sceneStagingSchema.nullable().optional(),
});

export const updateSceneSchema = requireAtLeastOneField(
  z.object({
    heading: nonEmptyText.optional(),
    location: optionalText.optional(),
    timeOfDay: optionalText.optional(),
    action: optionalText.optional(),
    dialogueLines: z.array(dialogueLineSchema).optional(),
    hookTag: optionalText.nullable().optional(),
    notes: optionalText.optional(),
    staging: sceneStagingSchema.nullable().optional(),
  }),
);

/** Used by both scene & shot drag-reorder endpoints. */
export const reorderIdsSchema = z.object({
  ids: z
    .array(z.string().min(1))
    .min(1)
    .max(1000)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: 'ids must be unique',
    }),
});

/* -------------------------------------------------------------------------- */
/* Assets & wardrobe                                                           */
/* -------------------------------------------------------------------------- */

export const wardrobeItemSchema = z.object({
  id: z.string().min(1).optional(),
  name: nonEmptyText,
  description: optionalText.default(''),
  imageUrl: z.string().optional(),
});

export const assetReferenceViewSchema = z.object({
  id: z.string().min(1).optional(),
  kind: referenceViewKindSchema,
  label: optionalText.default(''),
  imageUrl: z.string().default(''),
  prompt: optionalText.optional(),
  stale: z.boolean().optional(),
  updatedAt: z.string().optional(),
});

export const createAssetSchema = z.object({
  type: assetTypeSchema,
  name: nonEmptyText,
  summary: optionalText.default(''),
  appearancePrompt: optionalText.default(''),
  consistencySeed: optionalText.default(''),
  voiceProfile: optionalText.default(''),
  referenceImageUrl: z.string().default(''),
  wardrobes: z.array(wardrobeItemSchema).default([]),
  tags: z.array(z.string().trim().min(1)).default([]),
  lockPhrase: optionalText.optional(),
  referenceViews: z.array(assetReferenceViewSchema).optional(),
  lightingVariants: z.array(z.string().trim().min(1)).optional(),
});

export const updateAssetSchema = requireAtLeastOneField(
  z.object({
    type: assetTypeSchema.optional(),
    name: nonEmptyText.optional(),
    summary: optionalText.optional(),
    appearancePrompt: optionalText.optional(),
    consistencySeed: optionalText.optional(),
    voiceProfile: optionalText.optional(),
    referenceImageUrl: z.string().optional(),
    wardrobes: z.array(wardrobeItemSchema).optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    lockPhrase: optionalText.optional(),
    referenceViews: z.array(assetReferenceViewSchema).optional(),
    lightingVariants: z.array(z.string().trim().min(1)).optional(),
  }),
);

/* -------------------------------------------------------------------------- */
/* Shots                                                                       */
/* -------------------------------------------------------------------------- */

export const createShotSchema = z
  .object({
    sceneId: nullableId,
  title: nonEmptyText,
  shotSize: shotSizeSchema.default('MS'),
  cameraMove: cameraMoveSchema.default('static'),
  durationSec: z.number().min(0.5).max(120).default(4),
  transition: optionalText.default('cut'),
  visualPrompt: optionalText.default(''),
  negativePrompt: optionalText.default(''),
  dialogue: optionalText.default(''),
  speakerAssetId: nullableId,
  emotion: optionalText.default(''),
  boundAssetIds: z.array(z.string().min(1)).default([]),
  wardrobeId: nullableId,
  orderIndex: z.number().int().min(0).optional(),
  status: shotStatusSchema.default('draft'),
  motionPrompt: optionalText.optional(),
  groupId: optionalText.nullable().optional(),
  trimStartSec: z.number().min(0).max(120).nullable().optional(),
  trimEndSec: z.number().min(0).max(120).nullable().optional(),
  canvasX: z.number().finite().nullable().optional(),
  canvasY: z.number().finite().nullable().optional(),
  })
  .refine(hasValidTrimRange, trimRangeIssue);

export const updateShotSchema = requireAtLeastOneField(
  z
    .object({
    sceneId: nullableId,
    title: nonEmptyText.optional(),
    shotSize: shotSizeSchema.optional(),
    cameraMove: cameraMoveSchema.optional(),
    durationSec: z.number().min(0.5).max(120).optional(),
    transition: optionalText.optional(),
    visualPrompt: optionalText.optional(),
    negativePrompt: optionalText.optional(),
    dialogue: optionalText.optional(),
    speakerAssetId: nullableId,
    emotion: optionalText.optional(),
    boundAssetIds: z.array(z.string().min(1)).optional(),
    wardrobeId: nullableId,
    orderIndex: z.number().int().min(0).optional(),
    status: shotStatusSchema.optional(),
    assigneeName: optionalText.nullable().optional(),
    assigneeRole: studioRoleSchema.nullable().optional(),
    startFrameUrl: optionalText.nullable().optional(),
    endFrameUrl: optionalText.nullable().optional(),
    videoUrl: optionalText.nullable().optional(),
    audioUrl: optionalText.nullable().optional(),
    motionPrompt: optionalText.optional(),
    groupId: optionalText.nullable().optional(),
    trimStartSec: z.number().min(0).max(120).nullable().optional(),
    trimEndSec: z.number().min(0).max(120).nullable().optional(),
    canvasX: z.number().finite().nullable().optional(),
    canvasY: z.number().finite().nullable().optional(),
    })
    .refine(hasValidTrimRange, trimRangeIssue),
);

export const claimShotSchema = z.object({
  assigneeName: nonEmptyText,
  assigneeRole: studioRoleSchema,
});

export const generateFrameSchema = z.object({
  frame: frameTargetSchema.default('start'),
});

export const selectShotTakeSchema = z.object({
  kind: shotMediaKindSchema,
  takeId: nonEmptyText,
});

export const exportMp4Schema = z.object({
  resolution: exportResolutionSchema.default('1080p'),
  fps: exportFpsSchema.default(30),
  burnSubtitles: z.boolean().default(true),
  includeBgm: z.boolean().default(true),
  bgmDucking: z.boolean().default(true),
  audioOverflow: audioOverflowPolicySchema.default('extend'),
  normalizeLoudness: z.boolean().default(true),
});

export const batchGenerateShotsSchema = z.object({
  target: batchShotTargetSchema,
  shotIds: z.array(z.string().min(1)).max(200).optional(),
  onlyMissing: z.boolean().default(true),
});

export const batchGenerateAssetsSchema = z.object({
  assetIds: z.array(z.string().min(1)).max(200).optional(),
  onlyMissing: z.boolean().default(true),
});

/* -------------------------------------------------------------------------- */
/* Review pins                                                                 */
/* -------------------------------------------------------------------------- */

export const createPinSchema = z.object({
  frameTarget: frameTargetSchema.default('start'),
  xPercent: z.number().min(0).max(100),
  yPercent: z.number().min(0).max(100),
  content: z.string().trim().min(1).max(2000),
});

export const updatePinSchema = requireAtLeastOneField(
  z.object({
    frameTarget: frameTargetSchema.optional(),
    xPercent: z.number().min(0).max(100).optional(),
    yPercent: z.number().min(0).max(100).optional(),
    content: z.string().trim().min(1).max(2000).optional(),
    resolved: z.boolean().optional(),
  }),
);

/* -------------------------------------------------------------------------- */
/* AI engines                                                                  */
/* -------------------------------------------------------------------------- */

export const breakdownPacingSchema = z.enum(['fast', 'standard', 'slow']);

export const aiBreakdownSchema = z.object({
  scriptText: z.string().trim().min(1),
  episodeTitle: nonEmptyText.optional(),
  episodeNumber: z.number().int().min(1).optional(),
  autoCreateAssets: z.boolean().default(true),
  autoCreateShots: z.boolean().default(true),
  pacing: breakdownPacingSchema.optional(),
  targetDurationSec: z.number().min(1.5).max(15).optional(),
});

export const aiPolishScriptSchema = z.object({
  text: z.string().trim().min(1),
  instruction: optionalText.optional(),
});

/* -------------------------------------------------------------------------- */
/* Room PIN & provider settings                                                */
/* -------------------------------------------------------------------------- */

const roomPinValueSchema = z
  .string()
  .regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits');

export const roomPinSchema = z.object({
  /** Pass `null` to disable the room PIN. */
  pin: roomPinValueSchema.nullable(),
});

export const verifyRoomPinSchema = z.object({
  pin: roomPinValueSchema,
});

export const providerEndpointInputSchema = z.object({
  enabled: z.boolean().default(false),
  baseUrl: z.string().trim().default(''),
  apiKey: z.string().default(''),
  model: z.string().trim().default(''),
  clearApiKey: z.boolean().optional(),
});

export const videoProviderInputSchema = providerEndpointInputSchema.extend({
  asyncMode: videoAsyncModeSchema.optional(),
  pollPath: z.string().trim().optional(),
});

export const ttsProviderInputSchema = providerEndpointInputSchema.extend({
  defaultVoice: z.string().trim().default(''),
});

export const providerSettingsInputSchema = z.object({
  mode: providerModeSchema.default('local_studio'),
  llm: providerEndpointInputSchema,
  image: providerEndpointInputSchema,
  video: videoProviderInputSchema,
  tts: ttsProviderInputSchema,
  agentPrompts: z.partialRecord(z.enum(AGENT_ROLE_VALUES), z.string().max(8000)).optional(),
});

/* -------------------------------------------------------------------------- */
/* Wave 4 & 5 request & report schemas                                         */
/* -------------------------------------------------------------------------- */

export const generateOutlineSchema = z.object({
  sourceText: z.string().trim().min(1),
  targetEpisodes: z.number().int().min(1).max(120).default(10),
  genre: optionalText.optional(),
  visualStyle: optionalText.optional(),
});

export const generateEpisodeScriptSchema = z.object({
  episodeNumber: z.number().int().min(1),
  customNotes: optionalText.optional(),
  autoBreakdown: z.boolean().default(false),
});

export const assetSheetStyleSchema = z.enum([
  'closeup_turnaround',
  'headless_turnaround',
  'portrait',
]);

export const generateAssetImageSchema = z.object({
  sheetStyle: assetSheetStyleSchema.optional(),
});

export const importOutlineAssetsSchema = z.object({
  keys: z.array(z.string().trim().min(1)).optional(),
});
export type ImportOutlineAssetsInput = z.infer<typeof importOutlineAssetsSchema>;

export const generateAssetViewSchema = z.object({
  kind: referenceViewKindSchema,
  label: optionalText.optional(),
  prompt: optionalText.optional(),
});

export const extractLastFrameSchema = z.object({
  targetShotId: nonEmptyText,
});

export const batchPreviewShotsSchema = batchGenerateShotsSchema;
export const batchPreviewAssetsSchema = batchGenerateAssetsSchema;

export const qualityAutoFixSchema = z.object({
  ruleCodes: z.array(z.string().min(1)).optional(),
});

export const agentCrewRunSchema = z.object({
  instruction: z.string().trim().min(1).max(4000),
  episodeId: nullableId,
  applyImmediately: z.boolean().default(false),
});

export const agentCrewApplySchema = z.object({
  operations: z
    .array(
      z.object({
        op: agentCrewOperationKindSchema,
        targetId: z.string().min(1).optional(),
        summary: z.string().default(''),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .min(1)
    .max(100),
  episodeId: nullableId,
});

export const qualityIssueSchema = z.object({
  id: z.string().min(1),
  ruleCode: z.string().min(1),
  severity: qualitySeveritySchema,
  stage: qualityStageSchema,
  entityType: z.enum([...ENTITY_TYPE_VALUES, 'episode']).optional(),
  entityId: z.string().optional(),
  entityTitle: z.string().optional(),
  message: z.string(),
  suggestion: z.string(),
  autoFixable: z.boolean().optional(),
  autoFixAction: z.string().optional(),
});

export const qualityCheckReportSchema = z.object({
  projectId: z.string().min(1),
  episodeId: z.string().min(1),
  score: z.number().min(0).max(100),
  passed: z.boolean(),
  errorCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
  infoCount: z.number().int().min(0),
  checkedAt: z.string(),
  issues: z.array(qualityIssueSchema),
});

export const batchPreviewItemSchema = z.object({
  shotId: z.string().min(1).optional(),
  assetId: z.string().min(1).optional(),
  title: z.string(),
  target: z.string(),
  promptPreview: z.string(),
  referenceImages: z.array(z.string()),
  model: z.string(),
  durationSec: z.number().min(0).optional(),
  alreadyHasMedia: z.boolean(),
  estimatedUnits: z.number().min(0),
});

export const batchDryRunPreviewSchema = z.object({
  kind: z.enum(['shots', 'assets']),
  target: z.string(),
  engineMode: providerModeSchema,
  providerEnabled: z.boolean(),
  model: z.string(),
  totalCount: z.number().int().min(0),
  items: z.array(batchPreviewItemSchema),
  estimatedUnits: z.number().min(0),
  estimatedNote: z.string(),
});

export const agentCrewStepSchema = z.object({
  agent: agentRoleSchema,
  label: z.string(),
  status: agentCrewStepStatusSchema,
  summary: z.string(),
  changesPreview: z.array(z.string()).optional(),
});

export const agentCrewOperationSchema = z.object({
  op: agentCrewOperationKindSchema,
  targetId: z.string().min(1).optional(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

export const agentCrewPlanSchema = z.object({
  runId: z.string().min(1),
  instruction: z.string(),
  episodeId: z.string().optional(),
  engine: z.enum(['llm', 'local_studio']),
  summary: z.string(),
  steps: z.array(agentCrewStepSchema),
  operations: z.array(agentCrewOperationSchema),
  createdAt: z.string(),
});

export const benchmarkShotSegmentSchema = z.object({
  index: z.number().int().min(0),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
  durationSec: z.number().min(0),
  brightnessHint: z.string().optional(),
  pacingTag: benchmarkPacingTagSchema,
});

export const benchmarkAnalysisReportSchema = z.object({
  id: z.string().min(1),
  filename: z.string(),
  durationSec: z.number().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  fps: z.number().min(0),
  shotCount: z.number().int().min(0),
  avgShotDurationSec: z.number().min(0),
  opening3sCuts: z.number().int().min(0),
  pacingDistribution: z.object({
    fast: z.number().int().min(0),
    medium: z.number().int().min(0),
    slow: z.number().int().min(0),
  }),
  segments: z.array(benchmarkShotSegmentSchema),
  comparison: z
    .object({
      currentShotCount: z.number().int().min(0),
      currentAvgShotDurationSec: z.number().min(0),
      gapNotes: z.array(z.string()),
    })
    .optional(),
  analyzedAt: z.string(),
});

/* -------------------------------------------------------------------------- */
/* Conversational action cards (Jimeng-style structured decision forms)       */
/* -------------------------------------------------------------------------- */

export const actionCardOptionSchema = z.object({
  value: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
});

export const actionCardQuestionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(120),
  options: z.array(actionCardOptionSchema).min(1).max(4),
});

export const actionCardSchema = z.object({
  title: z.string().trim().min(1).max(80),
  questions: z.array(actionCardQuestionSchema).min(1).max(3),
  allowNote: z.boolean().optional(),
});

export const actionCardSubmissionSchema = z.object({
  answers: z.record(z.string(), z.string().trim().max(200)),
  note: z.string().trim().max(1000).optional(),
});

/* -------------------------------------------------------------------------- */
/* Conversational project brainstorming                                       */
/* -------------------------------------------------------------------------- */

export const brainstormMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4000),
});

export const brainstormDraftSchema = z.object({
  title: optionalText.optional(),
  logline: optionalText.optional(),
  genre: optionalText.optional(),
  aspectRatio: aspectRatioSchema.optional(),
  visualStyle: z.string().trim().max(80).optional(),
  targetEpisodes: z.number().int().min(1).max(120).optional(),
  outlineSourceText: z.string().trim().max(12000).optional(),
});

export const brainstormProjectSchema = z.object({
  messages: z.array(brainstormMessageSchema).min(1).max(40),
  draft: brainstormDraftSchema.optional(),
});

export const brainstormProjectResponseSchema = z.object({
  reply: z.string(),
  draft: brainstormDraftSchema,
  readyToCreate: z.boolean(),
  engine: z.enum(['llm', 'local']),
  suggestedQuestions: z.array(z.string()).max(4).default([]),
  actionCard: actionCardSchema.nullable().optional(),
  fallbackReason: z.string().optional(),
});

/* -------------------------------------------------------------------------- */
/* Persistent outline chat (brainstorm hand-off + incremental outline edits)   */
/* -------------------------------------------------------------------------- */

export const outlineChatRoleSchema = z.enum(['user', 'assistant']);
export const outlineChatPhaseSchema = z.enum(['brainstorm', 'outline']);
export const outlineChatEngineSchema = z.enum(['llm', 'local']);

export const outlineChatMessageSchema = z.object({
  id: z.string(),
  role: outlineChatRoleSchema,
  content: z.string(),
  engine: outlineChatEngineSchema.nullable().default(null),
  phase: outlineChatPhaseSchema.default('outline'),
  changesSummary: z.string().nullable().default(null),
  suggestedQuestions: z.array(z.string()).default([]),
  actionCard: actionCardSchema.nullable().optional(),
  actionCardSubmission: actionCardSubmissionSchema.nullable().optional(),
  createdAt: z.string(),
});

export const seedOutlineChatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4000),
  actionCard: actionCardSchema.nullable().optional(),
  actionCardSubmission: actionCardSubmissionSchema.nullable().optional(),
});

export const seedOutlineChatSchema = z.object({
  messages: z.array(seedOutlineChatMessageSchema).min(1).max(40),
});

export const outlineChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  submittedCardMessageId: z.string().trim().min(1).max(120).optional(),
  actionCardSubmission: actionCardSubmissionSchema.optional(),
});

export const outlineChatSeedResponseSchema = z.object({
  seeded: z.boolean(),
  count: z.number().int().min(0),
});

export const outlineChatHistoryResponseSchema = z.object({
  messages: z.array(outlineChatMessageSchema),
  canUndo: z.boolean(),
  latestUndoMessageId: z.string().nullable(),
});

const outlineChatProjectSchema = z.custom<Project>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
);

export const outlineChatSendResponseSchema = z.object({
  project: outlineChatProjectSchema,
  outline: projectOutlineSchema.nullable(),
  outlineUpdated: z.boolean(),
  engine: outlineChatEngineSchema,
  userMessage: outlineChatMessageSchema,
  assistantMessage: outlineChatMessageSchema,
  canUndo: z.boolean(),
  latestUndoMessageId: z.string().nullable(),
  revision: z.number().int(),
  fallbackReason: z.string().optional(),
});

export const outlineChatUndoResponseSchema = z.object({
  project: outlineChatProjectSchema,
  outline: projectOutlineSchema.nullable(),
  canUndo: z.boolean(),
  latestUndoMessageId: z.string().nullable(),
  undoneMessageId: z.string(),
  revision: z.number().int(),
});

/* -------------------------------------------------------------------------- */
/* Persistent stage chat (assets / script / storyboard)                        */
/* -------------------------------------------------------------------------- */

export const stageChatStageSchema = z.enum(['assets', 'script', 'storyboard']);

export const stageChatMessageSchema = z.object({
  id: z.string(),
  stage: stageChatStageSchema,
  episodeId: z.string().nullable().default(null),
  role: outlineChatRoleSchema,
  content: z.string(),
  engine: outlineChatEngineSchema.nullable().default(null),
  changesSummary: z.string().nullable().default(null),
  suggestedQuestions: z.array(z.string()).default([]),
  actionCard: actionCardSchema.nullable().optional(),
  actionCardSubmission: actionCardSubmissionSchema.nullable().optional(),
  createdAt: z.string(),
});

export const stageChatRequestSchema = z.object({
  stage: stageChatStageSchema,
  episodeId: z.string().trim().min(1).nullable().optional(),
  message: z.string().trim().min(1).max(4000),
  submittedCardMessageId: z.string().trim().min(1).max(120).optional(),
  actionCardSubmission: actionCardSubmissionSchema.optional(),
  focusAssetId: z.string().trim().min(1).max(120).optional(),
});

export const stageChatUndoRequestSchema = z.object({
  stage: stageChatStageSchema,
  episodeId: z.string().trim().min(1).nullable().optional(),
});

export const stageChatHistoryResponseSchema = z.object({
  stage: stageChatStageSchema,
  episodeId: z.string().nullable(),
  messages: z.array(stageChatMessageSchema),
  canUndo: z.boolean(),
  latestUndoMessageId: z.string().nullable(),
});

export const stageChatSendResponseSchema = z.object({
  stage: stageChatStageSchema,
  episodeId: z.string().nullable(),
  updated: z.boolean(),
  updatedCount: z.number().int().min(0),
  engine: outlineChatEngineSchema,
  userMessage: stageChatMessageSchema,
  assistantMessage: stageChatMessageSchema,
  canUndo: z.boolean(),
  latestUndoMessageId: z.string().nullable(),
  revision: z.number().int(),
  fallbackReason: z.string().optional(),
});

export const stageChatUndoResponseSchema = z.object({
  stage: stageChatStageSchema,
  episodeId: z.string().nullable(),
  canUndo: z.boolean(),
  latestUndoMessageId: z.string().nullable(),
  undoneMessageId: z.string(),
  restoredCount: z.number().int().min(0),
  revision: z.number().int(),
});

/* -------------------------------------------------------------------------- */
/* Inferred request DTO types                                                  */
/* -------------------------------------------------------------------------- */

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateEpisodeInput = z.infer<typeof createEpisodeSchema>;
export type UpdateEpisodeInput = z.infer<typeof updateEpisodeSchema>;
export type DialogueLineInput = z.infer<typeof dialogueLineSchema>;
export type CreateSceneInput = z.infer<typeof createSceneSchema>;
export type UpdateSceneInput = z.infer<typeof updateSceneSchema>;
export type ReorderIdsInput = z.infer<typeof reorderIdsSchema>;
export type WardrobeItemInput = z.infer<typeof wardrobeItemSchema>;
export type CreateAssetInput = z.infer<typeof createAssetSchema>;
export type UpdateAssetInput = z.infer<typeof updateAssetSchema>;
export type CreateShotInput = z.infer<typeof createShotSchema>;
export type UpdateShotInput = z.infer<typeof updateShotSchema>;
export type ClaimShotInput = z.infer<typeof claimShotSchema>;
export type GenerateFrameInput = z.infer<typeof generateFrameSchema>;
export type CreatePinInput = z.infer<typeof createPinSchema>;
export type UpdatePinInput = z.infer<typeof updatePinSchema>;
export type BreakdownPacing = z.infer<typeof breakdownPacingSchema>;
export type AiBreakdownInput = z.infer<typeof aiBreakdownSchema>;
export type AiPolishScriptInput = z.infer<typeof aiPolishScriptSchema>;
export type RoomPinInput = z.infer<typeof roomPinSchema>;
export type VerifyRoomPinInput = z.infer<typeof verifyRoomPinSchema>;
export type SelectShotTakeInput = z.infer<typeof selectShotTakeSchema>;
export type ExportMp4Input = z.infer<typeof exportMp4Schema>;
export type BatchGenerateShotsInput = z.infer<typeof batchGenerateShotsSchema>;
export type BatchGenerateAssetsInput = z.infer<typeof batchGenerateAssetsSchema>;
export type ProviderEndpointInput = z.infer<typeof providerEndpointInputSchema>;
export type VideoProviderInput = z.infer<typeof videoProviderInputSchema>;
export type TtsProviderInput = z.infer<typeof ttsProviderInputSchema>;
export type ProviderSettingsInput = z.infer<typeof providerSettingsInputSchema>;
export type GenerateOutlineInput = z.infer<typeof generateOutlineSchema>;
export type GenerateEpisodeScriptInput = z.infer<typeof generateEpisodeScriptSchema>;
export type AssetSheetStyle = z.infer<typeof assetSheetStyleSchema>;
export type GenerateAssetImageInput = z.infer<typeof generateAssetImageSchema>;
export type GenerateAssetViewInput = z.infer<typeof generateAssetViewSchema>;
export type ExtractLastFrameInput = z.infer<typeof extractLastFrameSchema>;
export type BatchPreviewShotsInput = z.infer<typeof batchPreviewShotsSchema>;
export type BatchPreviewAssetsInput = z.infer<typeof batchPreviewAssetsSchema>;
export type QualityAutoFixInput = z.infer<typeof qualityAutoFixSchema>;
export type AgentCrewRunInput = z.infer<typeof agentCrewRunSchema>;
export type AgentCrewApplyInput = z.infer<typeof agentCrewApplySchema>;
export type OutlineCharacterSummaryInput = z.infer<typeof outlineCharacterSummarySchema>;
export type OutlineBeatHookInput = z.infer<typeof outlineBeatHookSchema>;
export type OutlineEpisodeSynopsisInput = z.infer<typeof outlineEpisodeSynopsisSchema>;
export type OutlineAssetHintInput = z.infer<typeof outlineAssetHintSchema>;
export type ProjectOutlineInput = z.infer<typeof projectOutlineSchema>;
export type AssetReferenceViewInput = z.infer<typeof assetReferenceViewSchema>;
export type SceneStagingInput = z.infer<typeof sceneStagingSchema>;
export type StagingActorPlacementInput = z.infer<typeof stagingActorPlacementSchema>;
export type QualityIssueInput = z.infer<typeof qualityIssueSchema>;
export type QualityCheckReportInput = z.infer<typeof qualityCheckReportSchema>;
export type BatchDryRunPreviewInput = z.infer<typeof batchDryRunPreviewSchema>;
export type AgentCrewPlanInput = z.infer<typeof agentCrewPlanSchema>;
export type BenchmarkAnalysisReportInput = z.infer<typeof benchmarkAnalysisReportSchema>;
export type ActionCardOption = z.infer<typeof actionCardOptionSchema>;
export type ActionCardQuestion = z.infer<typeof actionCardQuestionSchema>;
export type ActionCard = z.infer<typeof actionCardSchema>;
export type ActionCardSubmission = z.infer<typeof actionCardSubmissionSchema>;
export type SeedOutlineChatMessageInput = z.infer<typeof seedOutlineChatMessageSchema>;
export type BrainstormMessage = z.infer<typeof brainstormMessageSchema>;
export type BrainstormDraft = z.infer<typeof brainstormDraftSchema>;
export type BrainstormProjectInput = z.infer<typeof brainstormProjectSchema>;
export type BrainstormProjectResponse = z.infer<typeof brainstormProjectResponseSchema>;
export type OutlineChatRole = z.infer<typeof outlineChatRoleSchema>;
export type OutlineChatPhase = z.infer<typeof outlineChatPhaseSchema>;
export type OutlineChatEngine = z.infer<typeof outlineChatEngineSchema>;
export type OutlineChatMessage = z.infer<typeof outlineChatMessageSchema>;
export type SeedOutlineChatInput = z.infer<typeof seedOutlineChatSchema>;
export type OutlineChatRequestInput = z.infer<typeof outlineChatRequestSchema>;
export type OutlineChatSeedResponse = z.infer<typeof outlineChatSeedResponseSchema>;
export type OutlineChatHistoryResponse = z.infer<typeof outlineChatHistoryResponseSchema>;
export type OutlineChatSendResponse = z.infer<typeof outlineChatSendResponseSchema>;
export type OutlineChatUndoResponse = z.infer<typeof outlineChatUndoResponseSchema>;
export type StageChatStage = z.infer<typeof stageChatStageSchema>;
export type StageChatMessage = z.infer<typeof stageChatMessageSchema>;
export type StageChatRequestInput = z.infer<typeof stageChatRequestSchema>;
export type StageChatUndoRequestInput = z.infer<typeof stageChatUndoRequestSchema>;
export type StageChatHistoryResponse = z.infer<typeof stageChatHistoryResponseSchema>;
export type StageChatSendResponse = z.infer<typeof stageChatSendResponseSchema>;
export type StageChatUndoResponse = z.infer<typeof stageChatUndoResponseSchema>;
