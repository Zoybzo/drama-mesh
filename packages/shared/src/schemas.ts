import { z } from 'zod';
import {
  ASSET_TYPE_VALUES,
  ASPECT_RATIO_VALUES,
  AUDIO_OVERFLOW_POLICY_VALUES,
  BATCH_SHOT_TARGET_VALUES,
  CAMERA_MOVE_VALUES,
  DEFAULT_VISUAL_STYLE,
  ENTITY_TYPE_VALUES,
  EXPORT_FPS_VALUES,
  EXPORT_RESOLUTION_VALUES,
  FRAME_TARGET_VALUES,
  PROVIDER_MODE_VALUES,
  SHOT_MEDIA_KIND_VALUES,
  SHOT_SIZE_VALUES,
  SHOT_STATUS_VALUES,
  STUDIO_ROLE_VALUES,
  STUDIO_TAB_VALUES,
  TRANSITION_VALUES,
  VIDEO_ASYNC_MODE_VALUES,
} from './types.js';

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

const nonEmptyText = z.string().trim().min(1);
const optionalText = z.string().trim();
const nullableId = z.string().min(1).nullable().optional();

function requireAtLeastOneField<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field must be provided',
  });
}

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

export const createSceneSchema = z.object({
  orderIndex: z.number().int().min(0).optional(),
  heading: nonEmptyText,
  location: optionalText.default(''),
  timeOfDay: optionalText.default('夜'),
  action: optionalText.default(''),
  dialogueLines: z.array(dialogueLineSchema).default([]),
  hookTag: optionalText.nullable().optional(),
  notes: optionalText.default(''),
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
  }),
);

/* -------------------------------------------------------------------------- */
/* Shots                                                                       */
/* -------------------------------------------------------------------------- */

export const createShotSchema = z.object({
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
});

export const updateShotSchema = requireAtLeastOneField(
  z.object({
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
  }),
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

export const aiBreakdownSchema = z.object({
  scriptText: z.string().trim().min(1),
  episodeTitle: nonEmptyText.optional(),
  episodeNumber: z.number().int().min(1).optional(),
  autoCreateAssets: z.boolean().default(true),
  autoCreateShots: z.boolean().default(true),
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
