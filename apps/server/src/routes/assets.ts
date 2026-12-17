import { Router } from 'express';
import { createAssetSchema, updateAssetSchema } from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import { produceAssetCardImage } from '../services/frame-service.js';

export function createAssetsRouter(ctx: RouteContext): Router {
  const router = Router();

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
    const image = await produceAssetCardImage(ctx.store, project, existing);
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
