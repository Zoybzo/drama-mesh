import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  compileShotPrompt,
  type Asset,
  type AssetSheetStyle,
  type CompiledShotPrompt,
  type FrameTarget,
  type Project,
  type Shot,
} from '@drama-mesh/shared';
import type { StudioStore } from '../db/store.js';
import { isValidPng, renderAssetCard, renderShotFrame } from '../engines/visual-renderer.js';
import {
  detectImageFormat,
  generateImageWithProvider,
  generateVideoWithProvider,
  type ProviderImageReference as ReferenceImageInput,
} from '../engines/ai-provider.js';
import { renderShotVideo } from '../engines/ffmpeg-pipeline.js';
import type { MediaStore } from '../lib/media.js';

export type MediaPathResolver = Pick<MediaStore, 'localPathFromUrl'>;

export interface ProducedShotFrame {
  buffer: Buffer;
  extension: '.png' | '.jpg' | '.webp';
  mimeType: string;
  width: number;
  height: number;
  compiledPrompt: CompiledShotPrompt;
  boundAssets: Asset[];
  engine: 'remote' | 'local_studio';
  fallbackReason?: string;
}

export function resolveBoundAssetsForShot(store: StudioStore, shot: Shot): Asset[] {
  const assets = store.listAssets(shotEpisodeProjectId(store, shot));
  const byId = new Map(assets.map((asset) => [asset.id, asset] as const));
  const seen = new Set<string>();
  const result: Asset[] = [];
  const add = (id: string | undefined): void => {
    if (!id || seen.has(id)) return;
    const asset = byId.get(id);
    if (!asset) return;
    seen.add(id);
    result.push(asset);
  };
  for (const id of shot.boundAssetIds) add(id);
  add(shot.speakerAssetId);
  // If the script-reference bindings are missing, fall back to @mentions in the text.
  if (result.length === 0) {
    const haystack = `${shot.dialogue} ${shot.visualPrompt} ${shot.title}`;
    for (const asset of assets) {
      if (haystack.includes(`@${asset.name}`)) add(asset.id);
    }
  }
  return result;
}

function shotEpisodeProjectId(store: StudioStore, shot: Shot): string {
  return store.getShotContext(shot.id)?.projectId ?? '';
}

function parseOptionalSeed(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(String(value).trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function isJpeg(buffer: Buffer): boolean {
  return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

function mimeForReferencePath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

/**
 * Reads local reference images for bound assets that already have a generated
 * concept card on disk. Missing or unreadable files are skipped silently.
 */
export function collectReferenceImageBuffers(
  boundAssets: Asset[],
  media?: MediaPathResolver | null,
  referenceImageUrls?: string[],
): ReferenceImageInput[] {
  if (!media) return [];
  const refs: ReferenceImageInput[] = [];
  const seenPaths = new Set<string>();
  const pushLocal = (url: string, filenameHint: string): void => {
    const localPath = media.localPathFromUrl(url);
    if (!localPath || seenPaths.has(localPath)) return;
    seenPaths.add(localPath);
    try {
      const buffer = readFileSync(localPath);
      if (buffer.length === 0 || buffer.length > 12 * 1024 * 1024) return;
      const ext = path.extname(localPath).toLowerCase();
      refs.push({
        buffer,
        mimeType: mimeForReferencePath(localPath),
        filename: `${filenameHint.replace(/[^a-zA-Z0-9_-]/g, '_') || 'reference'}${ext || '.png'}`,
      });
    } catch {
      // Ignore unreadable reference files; generation can proceed without them.
    }
  };
  if (referenceImageUrls && referenceImageUrls.length > 0) {
    for (const url of referenceImageUrls) {
      if (!url) continue;
      pushLocal(url, `ref_${refs.length + 1}`);
    }
    if (refs.length > 0) return refs;
  }
  for (const asset of boundAssets) {
    if (!asset.referenceImageUrl) continue;
    pushLocal(asset.referenceImageUrl, asset.name);
  }
  return refs;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Generates a high-definition shot frame using the configured Image API when
 * available (hybrid mode) or the offline cinematic SVG renderer otherwise.
 * Always returns a decodable PNG/JPEG/WebP buffer.
 */
export async function produceShotFrame(
  store: StudioStore,
  project: Project,
  shot: Shot,
  frame: FrameTarget,
  media?: MediaPathResolver | null,
): Promise<ProducedShotFrame> {
  const boundAssets = resolveBoundAssetsForShot(store, shot);
  const scene = shot.sceneId ? store.getScene(shot.sceneId) : undefined;
  const compiledPrompt = compileShotPrompt({
    project,
    shot,
    boundAssets,
    scene,
    frameTarget: frame,
    strictBoundIds: true,
  });
  const settings = store.getSettings();

  let fallbackReason: string | undefined;
  if (settings.mode === 'hybrid' && settings.image.enabled) {
    try {
      const referenceImageBuffers = collectReferenceImageBuffers(
        boundAssets,
        media,
        compiledPrompt.referenceImageUrls,
      );
      const remote = await generateImageWithProvider(settings, compiledPrompt.generationPrompt, {
        aspectRatio: project.aspectRatio,
        negativePrompt: compiledPrompt.negativePrompt,
        seed: compiledPrompt.numericSeed,
        referenceImageBuffers,
        timeoutMs: 90000,
      });
      if (remote) {
        const format = detectImageFormat(remote);
        if (format) {
          return {
            buffer: remote,
            extension: format.extension,
            mimeType: format.mimeType,
            width: 0,
            height: 0,
            compiledPrompt,
            boundAssets,
            engine: 'remote',
          };
        }
        if (isValidPng(remote) || isJpeg(remote)) {
          return {
            buffer: remote,
            extension: isJpeg(remote) ? '.jpg' : '.png',
            mimeType: isJpeg(remote) ? 'image/jpeg' : 'image/png',
            width: 0,
            height: 0,
            compiledPrompt,
            boundAssets,
            engine: 'remote',
          };
        }
        fallbackReason = '远程生图返回了无法识别的图像格式';
      } else {
        fallbackReason = '远程生图未返回图像';
      }
    } catch (error) {
      fallbackReason = `远程生图失败：${errorMessage(error)}`;
    }
  }

  const local = renderShotFrame({ project, shot, boundAssets, frame, scene });
  return {
    buffer: local.buffer,
    extension: '.png',
    mimeType: 'image/png',
    width: local.width,
    height: local.height,
    compiledPrompt,
    boundAssets,
    engine: 'local_studio',
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

export interface ProducedAssetImage {
  buffer: Buffer;
  extension: '.png' | '.jpg' | '.webp';
  mimeType: string;
  engine?: 'remote' | 'local_studio';
  fallbackReason?: string;
}

const CHARACTER_SHEET_STYLE_PROMPTS: Record<AssetSheetStyle, string> = {
  closeup_turnaround:
    'Composition spec: character design sheet, clean neutral studio background, left side high-detail head-and-shoulders close-up portrait, right side full-body front/side/back three-view turnaround, consistent face, hair and costume across all views, no text labels.',
  headless_turnaround:
    'Composition spec: character costume turnaround sheet, clean neutral studio background, full-body front/side/back three-view without head emphasis / cropped at neck for pure outfit consistency, crisp fabric folds and silhouette, no text labels.',
  portrait:
    'Composition spec: single full-body or three-quarter character standing portrait, clean uncluttered studio background, crisp lighting highlighting face and costume details.',
};

export function assetCardAspectRatio(
  asset: Asset,
  sheetStyle?: AssetSheetStyle,
): '3:4' | '16:9' {
  if (asset.type === 'scene') return '16:9';
  if (
    asset.type === 'character' &&
    (sheetStyle === 'closeup_turnaround' || sheetStyle === 'headless_turnaround')
  ) {
    return '16:9';
  }
  return '3:4';
}

export function buildAssetCardPrompt(
  project: Project,
  asset: Asset,
  options?: { sheetStyle?: AssetSheetStyle },
): string {
  const sheetStylePrompt =
    asset.type === 'character' && options?.sheetStyle
      ? CHARACTER_SHEET_STYLE_PROMPTS[options.sheetStyle]
      : '';
  return [
    `Cinematic ${asset.type} concept art card for an original short drama titled "${project.title}".`,
    `Visual style: ${project.visualStyle}. Subject name: ${asset.name}.`,
    sheetStylePrompt,
    asset.summary ? `Summary: ${asset.summary}.` : '',
    asset.appearancePrompt ? `Appearance: ${asset.appearancePrompt}.` : '',
    asset.wardrobes.length > 0 ? `Wardrobe: ${asset.wardrobes.map((w) => `${w.name} ${w.description}`).join('; ')}.` : '',
    `Consistency seed: ${asset.consistencySeed}. High detail, dramatic lighting, no text watermark.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export async function produceAssetCardImage(
  store: StudioStore,
  project: Project,
  asset: Asset,
  options?: { sheetStyle?: AssetSheetStyle },
): Promise<ProducedAssetImage> {
  const settings = store.getSettings();
  const aspectRatio = assetCardAspectRatio(asset, options?.sheetStyle);
  let fallbackReason: string | undefined;
  if (settings.mode === 'hybrid' && settings.image.enabled) {
    const prompt = buildAssetCardPrompt(project, asset, options);
    try {
      const remote = await generateImageWithProvider(settings, prompt, {
        aspectRatio,
        seed: parseOptionalSeed(asset.consistencySeed),
        timeoutMs: 90000,
      });
      if (remote) {
        const format = detectImageFormat(remote);
        if (format) {
          return {
            buffer: remote,
            extension: format.extension,
            mimeType: format.mimeType,
            engine: 'remote',
          };
        }
        if (isValidPng(remote) || isJpeg(remote)) {
          return {
            buffer: remote,
            extension: isJpeg(remote) ? '.jpg' : '.png',
            mimeType: isJpeg(remote) ? 'image/jpeg' : 'image/png',
            engine: 'remote',
          };
        }
        fallbackReason = '远程生图返回了无法识别的图像格式';
      } else {
        fallbackReason = '远程生图未返回图像';
      }
    } catch (error) {
      fallbackReason = `远程生图失败：${errorMessage(error)}`;
    }
  }
  const local = renderAssetCard({ project, asset });
  return {
    buffer: local.buffer,
    extension: '.png',
    mimeType: 'image/png',
    engine: 'local_studio',
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}


export interface ProduceShotVideoOptions {
  media?: MediaPathResolver | null;
  ffmpegAvailable: boolean;
  startFrameBuffer: Buffer;
  /** Additional reference image URLs / data URLs forwarded to the video provider. */
  referenceImageUrls?: string[];
  signal?: AbortSignal;
  onProgress?: (progress: number, stage: string) => void;
}

export interface ProducedShotVideo {
  buffer: Buffer;
  extension: '.mp4';
  mimeType: 'video/mp4';
  compiledPrompt: CompiledShotPrompt;
  engine: 'remote' | 'local_studio';
  fallbackReason?: string;
}

function imageDataUrl(buffer: Buffer): string {
  const format = detectImageFormat(buffer);
  const mimeType = format?.mimeType ?? 'image/png';
  return `data:${mimeType};base64,${buffer.toString('base64')}`;
}

/**
 * Produces a shot video using the configured external image-to-video provider
 * in hybrid mode, falling back to local FFmpeg camera movement when possible.
 */
export async function produceShotVideo(
  store: StudioStore,
  project: Project,
  shot: Shot,
  options: ProduceShotVideoOptions,
): Promise<ProducedShotVideo> {
  const settings = store.getSettings();
  const boundAssets = resolveBoundAssetsForShot(store, shot);
  const scene = shot.sceneId ? store.getScene(shot.sceneId) : undefined;
  const compiledPrompt = compileShotPrompt({
    project,
    shot,
    boundAssets,
    scene,
    frameTarget: 'start',
    strictBoundIds: true,
  });
  let fallbackReason: string | undefined;

  if (settings.mode === 'hybrid' && settings.video.enabled) {
    try {
      let endFrameDataUrl: string | undefined;
      if (options.media && shot.endFrameUrl) {
        const localEnd = options.media.localPathFromUrl(shot.endFrameUrl);
        if (localEnd && pathExists(localEnd)) {
          endFrameDataUrl = imageDataUrl(readFileSync(localEnd));
        }
      }
      const referenceImages: string[] = [];
      const candidateUrls = [
        ...(options.referenceImageUrls ?? []),
        ...compiledPrompt.referenceImageUrls,
      ];
      for (const url of candidateUrls) {
        if (!url || referenceImages.length >= 8) continue;
        if (/^data:image\//i.test(url)) {
          if (!referenceImages.includes(url)) referenceImages.push(url);
          continue;
        }
        if (/^https?:\/\//i.test(url)) {
          if (!referenceImages.includes(url)) referenceImages.push(url);
          continue;
        }
        const localPath = options.media?.localPathFromUrl(url);
        if (localPath && pathExists(localPath)) {
          try {
            const dataUrl = imageDataUrl(readFileSync(localPath));
            if (!referenceImages.includes(dataUrl)) referenceImages.push(dataUrl);
          } catch {
            // Skip unreadable reference files.
          }
        }
      }
      const remote = await generateVideoWithProvider(
        settings,
        {
          prompt: compiledPrompt.videoMotionPrompt || compiledPrompt.generationPrompt,
          durationSec: shot.durationSec,
          aspectRatio: project.aspectRatio,
          cameraMove: shot.cameraMove,
          seed: compiledPrompt.numericSeed,
          startFrameDataUrl: imageDataUrl(options.startFrameBuffer),
          ...(endFrameDataUrl ? { endFrameDataUrl } : {}),
          ...(referenceImages.length > 0 ? { referenceImages } : {}),
        },
        {
          asyncMode: settings.video.asyncMode,
          pollPath: settings.video.pollPath,
          timeoutMs: 90000,
          ...(options.signal ? { signal: options.signal } : {}),
          onProgress: (info) => {
            const base = 40 + Math.min(35, Math.round(info.progress ?? 0));
            options.onProgress?.(base, `远程视频生成中（${info.status}）`);
          },
        },
      );
      if (remote && remote.length > 0) {
        return {
          buffer: remote,
          extension: '.mp4',
          mimeType: 'video/mp4',
          compiledPrompt,
          engine: 'remote',
        };
      }
      fallbackReason = '远程视频生成未返回视频';
    } catch (error) {
      if (options.signal?.aborted) throw error;
      fallbackReason = `远程视频生成失败：${errorMessage(error)}`;
    }
  }

  if (!options.ffmpegAvailable) {
    throw new Error(
      fallbackReason
        ? `${fallbackReason}；FFmpeg 不可用，无法降级本地运镜`
        : 'FFmpeg 不可用，无法生成视频',
    );
  }

  const buffer = await renderShotVideo({
    frameBuffer: options.startFrameBuffer,
    durationSec: shot.durationSec,
    aspectRatio: project.aspectRatio,
    cameraMove: shot.cameraMove,
    transition: shot.transition,
    signal: options.signal,
  });
  return {
    buffer,
    extension: '.mp4',
    mimeType: 'video/mp4',
    compiledPrompt,
    engine: 'local_studio',
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

function pathExists(filePath: string): boolean {
  try {
    return existsSync(filePath);
  } catch {
    return false;
  }
}
