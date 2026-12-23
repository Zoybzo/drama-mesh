import { Router } from 'express';
import {
  createAssetSchema,
  generateAssetImageSchema,
  importOutlineAssetsSchema,
  updateAssetSchema,
  type Asset,
  type AssetType,
  type ProjectOutline,
} from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import { produceAssetCardImage } from '../services/frame-service.js';

interface OutlineAssetCandidate {
  type: AssetType;
  name: string;
  summary: string;
  appearancePrompt: string;
  voiceProfile: string;
  tags: string[];
}

function assetIdentityKey(type: AssetType, name: string): string {
  return `${type}:${name.trim().toLowerCase()}`;
}

/**
 * Derives idempotent asset candidates from the saved story outline.
 * `assetHints` come first (preserving author order), then characters that the
 * outline listed only in `characters`. Character details enrich matching hints.
 */
function collectOutlineAssetCandidates(outline: ProjectOutline): OutlineAssetCandidate[] {
  const characters = outline.characters ?? [];
  const charactersByName = new Map<string, (typeof characters)[number]>();
  for (const character of characters) {
    const key = (character.name ?? '').trim().toLowerCase();
    if (!key || charactersByName.has(key)) continue;
    charactersByName.set(key, character);
  }

  const candidates: OutlineAssetCandidate[] = [];
  const seen = new Set<string>();
  const addCandidate = (
    type: AssetType,
    rawName: string,
    note: string,
    isNarrativeProp?: boolean,
  ): void => {
    const name = rawName.trim();
    if (!name) return;
    const key = assetIdentityKey(type, name);
    if (seen.has(key)) return;
    seen.add(key);

    const trimmedNote = note.trim();
    let summary = '';
    let appearancePrompt = '';
    let voiceProfile = '';
    if (type === 'character') {
      const character = charactersByName.get(name.toLowerCase());
      const parts: string[] = [];
      const pushPart = (value: string | undefined): void => {
        const trimmed = (value ?? '').trim();
        if (!trimmed || parts.includes(trimmed)) return;
        parts.push(trimmed);
      };
      pushPart(trimmedNote);
      pushPart(character?.role);
      pushPart(character?.motivation);
      pushPart(character?.arc);
      summary = parts.join('；');
      appearancePrompt = character?.appearanceHint?.trim() || trimmedNote;
      voiceProfile = character?.voiceHint?.trim() ?? '';
    } else {
      summary = trimmedNote;
      appearancePrompt = trimmedNote;
    }

    const tags: string[] = [];
    if (isNarrativeProp === true) tags.push('叙事关键道具');
    tags.push('大纲导入');
    candidates.push({ type, name, summary, appearancePrompt, voiceProfile, tags });
  };

  for (const hint of outline.assetHints ?? []) {
    addCandidate(hint.type, hint.name, hint.note ?? '', hint.isNarrativeProp);
  }
  for (const character of characters) {
    addCandidate('character', character.name, '', undefined);
  }
  return candidates;
}

export function createAssetsRouter(ctx: RouteContext): Router {
  const router = Router();

  router.post('/api/projects/:projectId/assets/import-from-outline', (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const actor = getActor(req);
    const parsed = importOutlineAssetsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const detail = issue
        ? issue.path.length > 0
          ? `${issue.path.join('.')}: ${issue.message}`
          : issue.message
        : 'Invalid input';
      throw new HttpError(400, detail, 'VALIDATION_ERROR');
    }
    const outline = project.outline;
    if (!outline) {
      res.json({
        created: [],
        skippedCount: 0,
        totalHints: 0,
        revision: project.revision,
      });
      return;
    }

    const candidates = collectOutlineAssetCandidates(outline);
    const selectedKeys =
      parsed.data.keys !== undefined
        ? new Set(parsed.data.keys.map((key) => key.trim().toLowerCase()))
        : null;
    const existingKeys = new Set(
      ctx.store.listAssets(projectId).map((asset) => assetIdentityKey(asset.type, asset.name)),
    );
    const created: Asset[] = [];
    let skippedCount = 0;
    let revision = project.revision;
    for (const candidate of candidates) {
      const key = assetIdentityKey(candidate.type, candidate.name);
      if (selectedKeys && !selectedKeys.has(key)) continue;
      if (existingKeys.has(key)) {
        skippedCount += 1;
        continue;
      }
      existingKeys.add(key);
      const asset = ctx.store.createAsset(
        projectId,
        {
          type: candidate.type,
          name: candidate.name,
          summary: candidate.summary,
          appearancePrompt: candidate.appearancePrompt,
          consistencySeed: '',
          voiceProfile: candidate.voiceProfile,
          referenceImageUrl: '',
          wardrobes: [],
          tags: candidate.tags,
        },
        actor.name,
      );
      created.push(asset);
      revision = publishProjectEvent(ctx, projectId, 'asset:created', { asset }, actor);
    }
    if (created.length === 0) {
      revision = ctx.store.getProject(projectId)?.revision ?? revision;
    }

    res.json({
      created,
      skippedCount,
      totalHints: candidates.length,
      revision,
    });
  });

  router.post('/api/projects/:projectId/assets', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const body = parseBody(createAssetSchema, req);
    const actor = getActor(req);
    const asset = ctx.store.createAsset(projectId, body, actor.name);
    const revision = publishProjectEvent(ctx, projectId, 'asset:created', { asset }, actor);
    res.status(201).json({ asset, revision });
  });

  router.patch('/api/assets/:assetId', (req, res) => {
    const assetId = req.params.assetId ?? '';
    const existing = ctx.store.getAsset(assetId);
    if (!existing) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const body = parseBody(updateAssetSchema, req);
    const actor = getActor(req);
    const asset = ctx.store.updateAsset(assetId, body, actor.name);
    if (!asset) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const revision = publishProjectEvent(ctx, existing.projectId, 'asset:updated', { asset }, actor);
    res.json({ asset, revision });
  });

  router.delete('/api/assets/:assetId', (req, res) => {
    const assetId = req.params.assetId ?? '';
    const existing = ctx.store.getAsset(assetId);
    if (!existing) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const actor = getActor(req);
    const deleted = ctx.store.deleteAsset(assetId);
    if (!deleted) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    ctx.hub.evictEntityLock('asset', assetId);
    const revision = publishProjectEvent(
      ctx,
      existing.projectId,
      'asset:deleted',
      { assetId },
      actor,
    );
    res.json({ ok: true, deletedId: assetId, revision });
  });

  router.post('/api/assets/:assetId/generate-image', async (req, res) => {
    const assetId = req.params.assetId ?? '';
    const existing = ctx.store.getAsset(assetId);
    if (!existing) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const project = requireProject(ctx, existing.projectId);
    const parsed = generateAssetImageSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const detail = issue
        ? issue.path.length > 0
          ? `${issue.path.join('.')}: ${issue.message}`
          : issue.message
        : 'Invalid input';
      throw new HttpError(400, detail, 'VALIDATION_ERROR');
    }
    const image = await produceAssetCardImage(ctx.store, project, existing, {
      sheetStyle: parsed.data.sheetStyle,
    });
    const saved = ctx.media.saveBuffer(image.buffer, image.extension, `asset-${existing.type}-`);
    const actor = getActor(req);
    const asset = ctx.store.updateAsset(assetId, { referenceImageUrl: saved.url }, actor.name);
    if (!asset) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const revision = publishProjectEvent(
      ctx,
      existing.projectId,
      'asset:updated',
      { asset },
      actor,
    );
    res.json({
      asset,
      imageUrl: saved.url,
      engine: image.engine,
      ...(image.fallbackReason ? { fallbackReason: image.fallbackReason } : {}),
      revision,
    });
  });

  return router;
}
