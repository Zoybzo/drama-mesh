import {
  ASPECT_RATIOS,
  CAMERA_MOVES,
  SHOT_SIZES,
  VISUAL_STYLES,
  type Asset,
  type AssetType,
  type FrameTarget,
  type Project,
  type ReferenceViewKind,
  type SceneStaging,
  type ScriptScene,
  type Shot,
  type StagingFacing,
  type StagingPosture,
  type WardrobeItem,
} from './types.js';

export interface CompileShotPromptInput {
  project: Project;
  shot: Shot;
  /** Resolved assets (typically all project assets or the shot's bound assets). */
  boundAssets: Asset[];
  /** Which frame of the shot is being generated. Defaults to `'start'`. */
  frameTarget?: FrameTarget;
  /**
   * When `true`, an empty `shot.boundAssetIds` no longer falls back to every
   * asset in `boundAssets`. Defaults to `false` to preserve legacy behavior.
   */
  strictBoundIds?: boolean;
  /** Scene the shot belongs to, used to inject 2D staging / blocking text. */
  scene?: ScriptScene | null;
}

export interface PromptAnchor {
  id: string;
  type: AssetType;
  name: string;
  /** `@Name` mention token used in scripts and prompts. */
  token: string;
  consistencySeed: string;
  hasReferenceImage: boolean;
}

export interface CompiledShotPrompt {
  fullPrompt: string;
  negativePrompt: string;
  anchorAssets: PromptAnchor[];
  continuityNotes: string[];
  /** Clean natural-language prompt for external image/video generation APIs. */
  generationPrompt: string;
  /**
   * Dynamic prompt for external video models (camera motion, action, micro
   * expressions). Separate from the static keyframe `generationPrompt`.
   */
  videoMotionPrompt: string;
  /** Deduplicated non-empty reference image URLs in bound-asset order. */
  referenceImageUrls: string[];
  /** Deduplicated non-empty `lockPhrase` values from the bound assets. */
  lockPhrases: string[];
  /** Stable positive integer seed in the range `1` to `2147483647`. */
  numericSeed: number;
}

const DEFAULT_NEGATIVE_PROMPT = [
  'low quality',
  'blurry',
  'deformed anatomy',
  'extra fingers',
  'malformed hands',
  'watermark',
  'text overlay',
  'logo',
  'inconsistent character identity',
  'face drift',
  'duplicate character',
  'wrong aspect ratio',
  'over-saturated',
  'jpeg artifacts',
] as const;

const MAX_INT32 = 2147483647;
const MAX_REFERENCE_IMAGES = 8;

const REFERENCE_VIEW_PRIORITY: readonly ReferenceViewKind[] = [
  'front_anchor',
  'closeup',
  'side_90',
  'detail',
  'back',
];

const STAGING_POSTURE_LABELS: Record<StagingPosture, string> = {
  standing: '站立',
  sitting: '坐着',
  lying: '躺着',
  walking: '行走',
  crouching: '蹲伏',
};

const STAGING_FACING_LABELS: Record<StagingFacing, string> = {
  N: '朝北',
  NE: '朝东北',
  E: '朝东',
  SE: '朝东南',
  S: '朝南',
  SW: '朝西南',
  W: '朝西',
  NW: '朝西北',
};

function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

/**
 * Deterministically compiles a 2D staging layout into a single Chinese
 * "opening blocking sentence" shared by server prompts and the web editor.
 * Coordinates are top-down percentages (`0..100`): x splits left/center/right,
 * y splits background/midground/foreground.
 */
export function buildStagingBlockingText(staging: SceneStaging): string {
  const placements = staging.placements ?? [];
  if (placements.length === 0) return '';
  const clauses = placements.map((placement) => {
    const horizontal = placement.x < 100 / 3 ? '左侧' : placement.x > 200 / 3 ? '右侧' : '中央';
    const depth = placement.y < 100 / 3 ? '背景' : placement.y > 200 / 3 ? '前景' : '中景';
    const kindLabel =
      placement.kind === 'camera' ? '机位' : placement.kind === 'prop' ? '道具' : '角色';
    const postureLabel = STAGING_POSTURE_LABELS[placement.posture] ?? placement.posture;
    const facingLabel = STAGING_FACING_LABELS[placement.facing] ?? placement.facing;
    const anchor = clean(placement.anchorNote);
    return `${kindLabel}「${placement.name}」位于${depth}${horizontal}（横 ${formatPercent(placement.x)}、纵 ${formatPercent(placement.y)}），${postureLabel}，${facingLabel}${anchor ? `，${anchor}` : ''}`;
  });
  const room = clean(staging.roomLabel);
  const prefix = room ? `开场走位（${room}）：` : '开场走位：';
  return `${prefix}${clauses.join('；')}。`;
}

function enumLabel<T extends string>(
  options: readonly { value: T; label: string; labelEn: string }[],
  value: T,
): string {
  const found = options.find((item) => item.value === value);
  return found ? `${found.label} / ${found.labelEn}` : value;
}

function clean(value: string | undefined | null): string {
  return (value ?? '').trim();
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function describeAsset(asset: Asset): string {
  const appearance = clean(asset.appearancePrompt);
  const summary = clean(asset.summary);
  if (appearance && summary && appearance !== summary) {
    return `${appearance} — ${summary}`;
  }
  return appearance || summary || `${asset.name} (no appearance description provided)`;
}

function frameTargetMeta(frameTarget: FrameTarget): {
  label: string;
  focus: string;
  generation: string;
} {
  if (frameTarget === 'end') {
    return {
      label: '尾帧 / End Frame',
      focus: 'closing beat — final pose, resolved motion and landing composition',
      generation:
        'End frame (尾帧) composition: closing beat with final pose, resolved motion and landing composition.',
    };
  }
  return {
    label: '首帧 / Start Frame',
    focus: 'opening beat — establishing pose, composition and motion direction',
    generation:
      'Start frame (首帧) composition: opening beat with establishing pose, composition and motion direction.',
  };
}

function findSelectedWardrobe(asset: Asset, wardrobeId: string | undefined): WardrobeItem | undefined {
  const id = clean(wardrobeId);
  if (!id || asset.type !== 'character') return undefined;
  return asset.wardrobes.find((item) => item.id === id);
}

function stableNumericSeed(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  return (unsigned % MAX_INT32) + 1;
}

/**
 * Compiles a deterministic, production-grade image/video generation prompt for
 * a single shot, weaving in visual style, framing, camera language and every
 * bound `@character` / `@scene` / `@prop` anchor with its consistency seed.
 */
export function compileShotPrompt(input: CompileShotPromptInput): CompiledShotPrompt {
  const { project, shot, boundAssets, strictBoundIds = false } = input;
  const frameTarget: FrameTarget = input.frameTarget ?? 'start';
  const frameMeta = frameTargetMeta(frameTarget);

  const assetsById = new Map(boundAssets.map((asset) => [asset.id, asset] as const));
  const seenIds = new Set<string>();
  const selectedAssets: Asset[] = [];
  const missingIds: string[] = [];

  if (shot.boundAssetIds.length > 0) {
    for (const id of shot.boundAssetIds) {
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const asset = assetsById.get(id);
      if (asset) {
        selectedAssets.push(asset);
      } else {
        missingIds.push(id);
      }
    }
  } else if (!strictBoundIds) {
    for (const asset of boundAssets) {
      if (seenIds.has(asset.id)) continue;
      seenIds.add(asset.id);
      selectedAssets.push(asset);
    }
  }

  const characters = selectedAssets.filter((asset) => asset.type === 'character');
  const scenes = selectedAssets.filter((asset) => asset.type === 'scene');
  const props = selectedAssets.filter((asset) => asset.type === 'prop');

  const anchorAssets: PromptAnchor[] = selectedAssets.map((asset) => ({
    id: asset.id,
    type: asset.type,
    name: asset.name,
    token: `@${asset.name}`,
    consistencySeed: clean(asset.consistencySeed),
    hasReferenceImage: Boolean(clean(asset.referenceImageUrl)),
  }));

  const consistencySeeds = selectedAssets
    .map((asset) => clean(asset.consistencySeed))
    .filter((seed) => seed.length > 0);
  const numericSeed = stableNumericSeed(
    consistencySeeds.length > 0
      ? consistencySeeds.join('|')
      : `${project.id}:${shot.id}`,
  );

  const referenceImageUrls: string[] = [];
  const seenReferenceUrls = new Set<string>();
  const pushReferenceUrl = (raw: string | undefined) => {
    if (referenceImageUrls.length >= MAX_REFERENCE_IMAGES) return;
    const url = clean(raw);
    if (!url || seenReferenceUrls.has(url)) return;
    seenReferenceUrls.add(url);
    referenceImageUrls.push(url);
  };
  const referenceOrder: Asset[] = [
    ...characters,
    ...selectedAssets.filter((asset) => asset.type !== 'character'),
  ];
  for (const asset of referenceOrder) {
    if (asset.type === 'character') {
      const selectedWardrobe = findSelectedWardrobe(asset, shot.wardrobeId);
      if (selectedWardrobe) pushReferenceUrl(selectedWardrobe.imageUrl);
    }
    pushReferenceUrl(asset.referenceImageUrl);
    if (asset.type === 'character' && asset.referenceViews && asset.referenceViews.length > 0) {
      const freshViews = asset.referenceViews
        .filter((view) => !view.stale && clean(view.imageUrl).length > 0)
        .slice()
        .sort(
          (left, right) =>
            REFERENCE_VIEW_PRIORITY.indexOf(left.kind) - REFERENCE_VIEW_PRIORITY.indexOf(right.kind),
        );
      for (const view of freshViews) {
        pushReferenceUrl(view.imageUrl);
      }
    }
  }

  const lockPhrases: string[] = [];
  const seenLockPhrases = new Set<string>();
  for (const asset of selectedAssets) {
    const phrase = clean(asset.lockPhrase);
    if (!phrase || seenLockPhrases.has(phrase)) continue;
    seenLockPhrases.add(phrase);
    lockPhrases.push(phrase);
  }
  const stagingBlockingText = (() => {
    const staging = input.scene?.staging;
    if (!staging) return '';
    const explicit = clean(staging.blockingText);
    if (explicit) return explicit;
    return staging.placements && staging.placements.length > 0
      ? buildStagingBlockingText(staging)
      : '';
  })();

  const aspectLabel = enumLabel(ASPECT_RATIOS, project.aspectRatio);
  const shotSizeLabel = enumLabel(SHOT_SIZES, shot.shotSize);
  const cameraMoveLabel = enumLabel(CAMERA_MOVES, shot.cameraMove);

  const visualPrompt =
    clean(shot.visualPrompt) ||
    `${shot.title} — cinematic keyframe capturing the scene's emotional beat.`;
  const visualStyleText = clean(project.visualStyle) || 'cinematic film still';
  const genreText = clean(project.genre) || 'short drama';
  const hasCustomVisualPrompt = clean(shot.visualPrompt).length > 0;

  const continuityNotes: string[] = [];
  const lines: string[] = [];

  lines.push('# DramaMesh Shot Generation Prompt');
  lines.push(
    `PROJECT: "${project.title}" | GENRE: ${genreText} | VISUAL STYLE: ${visualStyleText}`,
  );
  lines.push(
    `FORMAT: ${project.aspectRatio} (${aspectLabel}) | single cinematic keyframe | consistent aspect ratio, no letterboxing`,
  );
  lines.push(
    `SHOT: "${shot.title}" | SHOT SIZE: ${shot.shotSize} (${shotSizeLabel}) | CAMERA MOVE: ${shot.cameraMove} (${cameraMoveLabel}) | DURATION: ${shot.durationSec}s | TRANSITION: ${shot.transition}`,
  );
  lines.push(
    `FRAME TARGET: ${frameTarget} (${frameMeta.label}) | COMPOSITION FOCUS: ${frameMeta.focus}`,
  );
  lines.push(`VISUAL BRIEF: ${visualPrompt}`);

  if (clean(shot.emotion)) {
    lines.push(`EMOTIONAL TONE: ${clean(shot.emotion)}`);
  }

  const speaker = shot.speakerAssetId ? assetsById.get(shot.speakerAssetId) : undefined;
  if (speaker) {
    lines.push(`SPEAKER: @${speaker.name} (${speaker.voiceProfile.trim() || 'default voice'})`);
  }
  if (clean(shot.dialogue)) {
    lines.push(`DIALOGUE BEAT: "${clean(shot.dialogue)}"`);
  }

  let selectedWardrobeMatched = false;
  if (characters.length > 0) {
    lines.push('');
    lines.push(`CHARACTER ANCHORS (${characters.length}) - preserve exact identity:`);
    for (const asset of characters) {
      const seed = clean(asset.consistencySeed);
      const refFlag = clean(asset.referenceImageUrl) ? ' | referenceImage=locked' : '';
      const wardrobeNames = asset.wardrobes
        .map((item) => clean(item.name))
        .filter(Boolean)
        .join(', ');
      const wardrobeNote = wardrobeNames ? ` | wardrobeOptions: ${wardrobeNames}` : '';
      const selectedWardrobe = findSelectedWardrobe(asset, shot.wardrobeId);
      if (selectedWardrobe) selectedWardrobeMatched = true;
      const selectedWardrobeName = selectedWardrobe ? clean(selectedWardrobe.name) || 'unnamed look' : '';
      const selectedWardrobeDesc = selectedWardrobe ? clean(selectedWardrobe.description) : '';
      const selectedWardrobeNote = selectedWardrobe
        ? ` | selectedWardrobe: ${selectedWardrobeName}${selectedWardrobeDesc ? ` — ${selectedWardrobeDesc}` : ''}`
        : '';
      const lockPhrase = clean(asset.lockPhrase);
      const lockNote = lockPhrase ? ` | lockPhrase=${lockPhrase}` : '';
      lines.push(
        `- @${asset.name} [character | consistencySeed=${seed || 'UNSET'}${refFlag}${wardrobeNote}${selectedWardrobeNote}${lockNote}]: ${describeAsset(asset)}`,
      );
      if (lockPhrase) {
        continuityNotes.push(
          `Character @${asset.name}: continuity lock active — keep "${lockPhrase}" verbatim across shots.`,
        );
      }
      if (seed) {
        continuityNotes.push(
          `Character @${asset.name}: reuse Consistency Seed "${seed}" to lock face, hairstyle, costume and palette.`,
        );
      } else {
        continuityNotes.push(
          `Character @${asset.name}: no Consistency Seed configured — set one to prevent identity drift.`,
        );
      }
      if (clean(asset.referenceImageUrl)) {
        continuityNotes.push(
          `Character @${asset.name}: reference image present — treat it as the identity anchor.`,
        );
      }
      if (selectedWardrobe) {
        continuityNotes.push(
          `Character @${asset.name}: selected wardrobe "${selectedWardrobeName}"${selectedWardrobeDesc ? ` — ${selectedWardrobeDesc}` : ''} for this shot.`,
        );
      }
      if (asset.wardrobes.length > 0) {
        continuityNotes.push(
          `Character @${asset.name}: ${asset.wardrobes.length} wardrobe look(s) available (${wardrobeNames || 'unnamed'}).`,
        );
      }
    }
  }

  if (scenes.length > 0) {
    lines.push('');
    lines.push(`SCENE / ENVIRONMENT ANCHORS (${scenes.length}) - match layout, lighting and palette:`);
    for (const asset of scenes) {
      const seed = clean(asset.consistencySeed);
      const refFlag = clean(asset.referenceImageUrl) ? ' | referenceImage=locked' : '';
      lines.push(
        `- @${asset.name} [scene | consistencySeed=${seed || 'UNSET'}${refFlag}]: ${describeAsset(asset)}`,
      );
      if (seed) {
        continuityNotes.push(
          `Scene @${asset.name}: reuse Consistency Seed "${seed}" for architecture, weather and lighting continuity.`,
        );
      }
    }
  }

  if (props.length > 0) {
    lines.push('');
    lines.push(`PROP ANCHORS (${props.length}) - keep shape, material and color identical:`);
    for (const asset of props) {
      const seed = clean(asset.consistencySeed);
      const refFlag = clean(asset.referenceImageUrl) ? ' | referenceImage=locked' : '';
      lines.push(
        `- @${asset.name} [prop | consistencySeed=${seed || 'UNSET'}${refFlag}]: ${describeAsset(asset)}`,
      );
      if (seed) {
        continuityNotes.push(
          `Prop @${asset.name}: reuse Consistency Seed "${seed}" to keep prop design consistent across shots.`,
        );
      }
    }
  }

  if (lockPhrases.length > 0) {
    lines.push('');
    lines.push('CONTINUITY LOCK PHRASES (连戏锁定词 - preserve verbatim):');
    for (const phrase of lockPhrases) {
      lines.push(`- ${phrase}`);
    }
    if (continuityNotes.every((note) => !note.includes('continuity lock active'))) {
      continuityNotes.push('Continuity lock phrase(s) active for this shot.');
    }
  }

  if (stagingBlockingText) {
    lines.push('');
    lines.push('SCENE STAGING / BLOCKING (开场走位):');
    lines.push(stagingBlockingText);
    continuityNotes.push(`Scene staging blocking applied: ${truncate(stagingBlockingText, 120)}`);
  }

  if (selectedAssets.length === 0) {
    lines.push('');
    lines.push('ANCHORS: none bound — render as an environment / insert shot for this project style.');
    continuityNotes.push('No bound assets for this shot; rendering as a style-driven environment/insert frame.');
  } else if (clean(shot.wardrobeId) && !selectedWardrobeMatched) {
    continuityNotes.push(
      `Wardrobe id "${clean(shot.wardrobeId)}" does not match any wardrobe on the selected character assets.`,
    );
  }

  if (missingIds.length > 0) {
    continuityNotes.push(
      `Missing bound asset id(s) not found in asset library: ${missingIds.join(', ')}.`,
    );
  }

  if (shot.speakerAssetId && !speaker) {
    continuityNotes.push(
      `Speaker asset id "${shot.speakerAssetId}" is not among the bound/project assets — dialogue lip-sync reference missing.`,
    );
  } else if (shot.speakerAssetId && speaker && !shot.boundAssetIds.includes(speaker.id)) {
    continuityNotes.push(
      `Speaker @${speaker.name} is referenced but not bound to the shot — bind it for character consistency.`,
    );
  }

  if (!clean(shot.visualPrompt)) {
    continuityNotes.push('Shot visualPrompt was empty — compiled prompt fell back to the shot title.');
  }

  lines.push('');
  lines.push(
    `QUALITY BAR: ${visualStyleText}; film-grade composition, motivated lighting, coherent color script, sharp focus on subject, ${project.aspectRatio} framing.`,
  );
  if (continuityNotes.length > 0) {
    lines.push('');
    lines.push('CONTINUITY NOTES:');
    for (const note of continuityNotes) {
      lines.push(`- ${truncate(note, 240)}`);
    }
  }

  const negativeParts: string[] = [];
  const seenNegative = new Set<string>();
  const pushNegative = (raw: string) => {
    for (const part of raw.split(/[,，、]/)) {
      const value = part.trim();
      if (!value) continue;
      const key = value.toLowerCase();
      if (seenNegative.has(key)) continue;
      seenNegative.add(key);
      negativeParts.push(value);
    }
  };
  pushNegative(shot.negativePrompt);
  for (const item of DEFAULT_NEGATIVE_PROMPT) {
    pushNegative(item);
  }
  pushNegative('text, subtitles, captions');
  if (project.aspectRatio === '9:16') {
    pushNegative('landscape framing, horizontal crop');
  } else if (project.aspectRatio === '16:9') {
    pushNegative('vertical framing, portrait crop');
  }

  const generationParts: string[] = [];
  const stylePreset = VISUAL_STYLES.find((item) => item.value === visualStyleText);
  const styleDetail = stylePreset
    ? `${visualStyleText} (${stylePreset.label} / ${stylePreset.labelEn}${stylePreset.description ? ` — ${stylePreset.description}` : ''})`
    : visualStyleText;
  generationParts.push(
    `Cinematic ${genreText} short drama keyframe. Visual style: ${styleDetail}. Aspect ratio: ${project.aspectRatio} (${aspectLabel}).`,
  );
  generationParts.push(
    `Shot "${shot.title}". Shot size: ${shot.shotSize} (${shotSizeLabel}). Camera move: ${shot.cameraMove} (${cameraMoveLabel}). Duration: ${shot.durationSec}s. Transition: ${shot.transition}.`,
  );
  generationParts.push(frameMeta.generation);
  generationParts.push(`Visual description: ${visualPrompt}.`);
  if (clean(shot.emotion)) {
    generationParts.push(`Emotional tone: ${clean(shot.emotion)}.`);
  }
  for (const asset of characters) {
    const selectedWardrobe = findSelectedWardrobe(asset, shot.wardrobeId);
    const selectedWardrobeName = selectedWardrobe ? clean(selectedWardrobe.name) || 'selected look' : '';
    const selectedWardrobeDesc = selectedWardrobe ? clean(selectedWardrobe.description) : '';
    const wardrobeText = selectedWardrobe
      ? ` Currently wearing ${selectedWardrobeName}${selectedWardrobeDesc ? ` — ${selectedWardrobeDesc}` : ''}.`
      : '';
    generationParts.push(`Character ${asset.name}: ${describeAsset(asset)}.${wardrobeText}`);
  }
  for (const asset of scenes) {
    generationParts.push(`Scene / environment ${asset.name}: ${describeAsset(asset)}.`);
  }
  for (const asset of props) {
    generationParts.push(`Prop ${asset.name}: ${describeAsset(asset)}.`);
  }
  if (selectedAssets.length === 0) {
    generationParts.push(
      'No bound character, scene or prop anchors; render as a style-driven environment or insert shot.',
    );
  }
  for (const asset of selectedAssets) {
    const lockPhrase = clean(asset.lockPhrase);
    if (lockPhrase) {
      generationParts.push(`Continuity lock for ${asset.name}: ${lockPhrase}`);
    }
  }
  if (stagingBlockingText) {
    generationParts.push(`Scene staging blocking: ${stagingBlockingText}`);
  }

  const videoMotionParts: string[] = [];
  const pacing =
    shot.durationSec <= 3
      ? { label: 'fast / 紧凑', guidance: ' brisk cuts and decisive beats' }
      : shot.durationSec <= 6
        ? { label: 'measured / 稳健', guidance: ' clear build-up and readable action beats' }
        : { label: 'slow / 舒缓', guidance: ' lingering atmosphere and gradual motion' };
  videoMotionParts.push(
    `Cinematic ${genreText} short drama video shot. Visual style: ${styleDetail}. Aspect ratio: ${project.aspectRatio} (${aspectLabel}).`,
  );
  videoMotionParts.push(
    `Shot "${shot.title}" duration ${shot.durationSec}s (${pacing.label} pacing — ${pacing.guidance}). Camera move: ${shot.cameraMove} (${cameraMoveLabel}); shot size: ${shot.shotSize} (${shotSizeLabel}); transition: ${shot.transition}.`,
  );
  const explicitMotion = clean(shot.motionPrompt);
  if (explicitMotion) {
    videoMotionParts.push(`Motion & action: ${explicitMotion}.`);
  } else {
    const motionDerived: string[] = [];
    motionDerived.push(
      hasCustomVisualPrompt
        ? `${visualPrompt} — animate the subject with natural continuous movement matching the camera move.`
        : `Animate "${shot.title}" with motivated subject action and camera movement matching the scene beat.`,
    );
    if (clean(shot.emotion)) {
      motionDerived.push(`Micro-expressions and body language convey ${clean(shot.emotion)}.`);
    }
    if (clean(shot.dialogue)) {
      motionDerived.push(`Dialogue beat spoken in sync: "${clean(shot.dialogue)}".`);
    }
    videoMotionParts.push(`Motion & action: ${motionDerived.join(' ')}`);
  }
  if (stagingBlockingText) {
    videoMotionParts.push(`Blocking & spatial staging: ${stagingBlockingText}`);
  }
  for (const asset of selectedAssets) {
    const lockPhrase = clean(asset.lockPhrase);
    if (lockPhrase) {
      videoMotionParts.push(`Keep identity & look locked for ${asset.name}: ${lockPhrase}`);
    }
  }
  videoMotionParts.push(
    `Pacing: ${shot.durationSec <= 3 ? 'fast, punchy movement' : shot.durationSec <= 6 ? 'steady, clearly readable action' : 'slow, atmospheric motion'} over ${shot.durationSec}s; smooth motion, no static slideshow feel, no subtitles or watermark.`,
  );

  return {
    fullPrompt: lines.join('\n'),
    negativePrompt: negativeParts.join(', '),
    anchorAssets,
    continuityNotes,
    generationPrompt: generationParts.join(' '),
    videoMotionPrompt: videoMotionParts.join(' '),
    referenceImageUrls,
    lockPhrases,
    numericSeed,
  };
}

/**
 * Formats seconds as `MM:SS.cc` (centiseconds), e.g. `01:05.42`.
 * Negative / non-finite inputs are clamped to zero.
 */
export function formatTimecode(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalCentiseconds = Math.round(safeSeconds * 100);
  const minutes = Math.floor(totalCentiseconds / 6000);
  const secs = Math.floor((totalCentiseconds % 6000) / 100);
  const centis = totalCentiseconds % 100;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

/**
 * Formats seconds as an SRT timestamp `HH:MM:SS,mmm`, e.g. `00:01:05,420`.
 * Negative / non-finite inputs are clamped to zero.
 */
export function formatSrtTimestamp(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalMilliseconds = Math.round(safeSeconds * 1000);
  const hours = Math.floor(totalMilliseconds / 3_600_000);
  const minutes = Math.floor((totalMilliseconds % 3_600_000) / 60_000);
  const secs = Math.floor((totalMilliseconds % 60_000) / 1000);
  const millis = totalMilliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}
