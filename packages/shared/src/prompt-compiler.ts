import {
  ASPECT_RATIOS,
  CAMERA_MOVES,
  SHOT_SIZES,
  VISUAL_STYLES,
  type Asset,
  type AssetType,
  type FrameTarget,
  type Project,
  type Shot,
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
  /** Deduplicated non-empty reference image URLs in bound-asset order. */
  referenceImageUrls: string[];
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
  }

  const aspectLabel = enumLabel(ASPECT_RATIOS, project.aspectRatio);
  const shotSizeLabel = enumLabel(SHOT_SIZES, shot.shotSize);
  const cameraMoveLabel = enumLabel(CAMERA_MOVES, shot.cameraMove);

  const visualPrompt =
    clean(shot.visualPrompt) ||
    `${shot.title} — cinematic keyframe capturing the scene's emotional beat.`;
  const visualStyleText = clean(project.visualStyle) || 'cinematic film still';
  const genreText = clean(project.genre) || 'short drama';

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
      lines.push(
        `- @${asset.name} [character | consistencySeed=${seed || 'UNSET'}${refFlag}${wardrobeNote}${selectedWardrobeNote}]: ${describeAsset(asset)}`,
      );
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

  return {
    fullPrompt: lines.join('\n'),
    negativePrompt: negativeParts.join(', '),
    anchorAssets,
    continuityNotes,
    generationPrompt: generationParts.join(' '),
    referenceImageUrls,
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
