import {
  compileShotPrompt,
  type Asset,
  type CompiledShotPrompt,
  type FrameTarget,
  type Project,
  type Shot,
} from '@drama-mesh/shared';
import type { StudioStore } from '../db/store.js';
import { isValidPng, renderAssetCard, renderShotFrame } from '../engines/visual-renderer.js';
import { generateImageWithProvider } from '../engines/ai-provider.js';

export interface ProducedShotFrame {
  buffer: Buffer;
  extension: '.png' | '.jpg';
  mimeType: string;
  width: number;
  height: number;
  compiledPrompt: CompiledShotPrompt;
  boundAssets: Asset[];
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

function isJpeg(buffer: Buffer): boolean {
  return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

/**
 * Generates a high-definition shot frame using the configured Image API when
 * available (hybrid mode) or the offline cinematic SVG renderer otherwise.
 * Always returns a decodable PNG/JPEG buffer.
 */
export async function produceShotFrame(
  store: StudioStore,
  project: Project,
  shot: Shot,
  frame: FrameTarget,
): Promise<ProducedShotFrame> {
  const boundAssets = resolveBoundAssetsForShot(store, shot);
  const compiledPrompt = compileShotPrompt({ project, shot, boundAssets });
  const scene = shot.sceneId ? store.getScene(shot.sceneId) : undefined;
  const settings = store.getSettings();

  if (settings.mode === 'hybrid' && settings.image.enabled) {
    try {
      const remote = await generateImageWithProvider(settings, compiledPrompt.fullPrompt, { timeoutMs: 20000 });
      if (remote && isValidPng(remote)) {
        return {
          buffer: remote,
          extension: '.png',
          mimeType: 'image/png',
          width: 0,
          height: 0,
          compiledPrompt,
          boundAssets,
        };
      }
      if (remote && isJpeg(remote)) {
        return {
          buffer: remote,
          extension: '.jpg',
          mimeType: 'image/jpeg',
          width: 0,
          height: 0,
          compiledPrompt,
          boundAssets,
        };
      }
    } catch {
      // Remote image failure silently falls back to the local renderer.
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
  };
}

export interface ProducedAssetImage {
  buffer: Buffer;
  extension: '.png' | '.jpg';
  mimeType: string;
}

export async function produceAssetCardImage(
  store: StudioStore,
  project: Project,
  asset: Asset,
): Promise<ProducedAssetImage> {
  const settings = store.getSettings();
  if (settings.mode === 'hybrid' && settings.image.enabled) {
    const prompt = [
      `Cinematic ${asset.type} concept art card for an original short drama titled "${project.title}".`,
      `Visual style: ${project.visualStyle}. Subject name: ${asset.name}.`,
      asset.summary ? `Summary: ${asset.summary}.` : '',
      asset.appearancePrompt ? `Appearance: ${asset.appearancePrompt}.` : '',
      asset.wardrobes.length > 0 ? `Wardrobe: ${asset.wardrobes.map((w) => `${w.name} ${w.description}`).join('; ')}.` : '',
      `Consistency seed: ${asset.consistencySeed}. High detail, dramatic lighting, no text watermark.`,
    ]
      .filter(Boolean)
      .join(' ');
    try {
      const remote = await generateImageWithProvider(settings, prompt, { timeoutMs: 20000 });
      if (remote && isValidPng(remote)) {
        return { buffer: remote, extension: '.png', mimeType: 'image/png' };
      }
      if (remote && isJpeg(remote)) {
        return { buffer: remote, extension: '.jpg', mimeType: 'image/jpeg' };
      }
    } catch {
      // Fall back to the deterministic local concept card renderer.
    }
  }
  const local = renderAssetCard({ project, asset });
  return { buffer: local.buffer, extension: '.png', mimeType: 'image/png' };
}
