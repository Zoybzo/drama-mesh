import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Router } from 'express';
import {
  batchGenerateShotsSchema,
  batchPreviewAssetsSchema,
  batchPreviewShotsSchema,
  claimShotSchema,
  compileShotPrompt,
  createShotSchema,
  extractLastFrameSchema,
  generateFrameSchema,
  reorderIdsSchema,
  selectShotTakeSchema,
  updateShotSchema,
  type BatchDryRunPreview,
  type BatchPreviewItem,
  type BatchShotTarget,
  type Shot,
} from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import {
  buildAssetCardPrompt,
  produceShotFrame,
  produceShotVideo,
  resolveBoundAssetsForShot,
} from '../services/frame-service.js';
import { extractLastFramePng } from '../engines/ffmpeg-pipeline.js';
import { generateVoiceAudio } from '../engines/audio-engine.js';

function isTargetMissing(shot: Shot, target: BatchShotTarget): boolean {
  switch (target) {
    case 'start_frame':
      return !shot.startFrameUrl;
    case 'end_frame':
      return !shot.endFrameUrl;
    case 'video':
      return !shot.videoUrl;
    case 'audio':
      return !shot.audioUrl;
  }
}

export function createShotsRouter(ctx: RouteContext): Router {
  const router = Router();

  const shotContextOrThrow = (shotId: string) => {
    const context = ctx.store.getShotContext(shotId);
    if (!context) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    return context;
  };

  const publishJob = (projectId: string, jobId: string, patch: Parameters<typeof ctx.store.updateJob>[1]) => {
    const updated = ctx.store.updateJob(jobId, patch);
    if (updated) ctx.hub.broadcastRenderProgress(projectId, updated);
    return updated;
  };

  router.post('/api/episodes/:episodeId/shots', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const body = parseBody(createShotSchema, req);
    const actor = getActor(req);
    const shot = ctx.store.createShot(episodeId, body, actor.name);
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:created', { shot }, actor);
    res.status(201).json({ shot, revision });
  });

  router.patch('/api/shots/:shotId', (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const body = parseBody(updateShotSchema, req);
    const actor = getActor(req);
    const shot = ctx.store.updateShot(shotId, body, actor.name);
    if (!shot) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot }, actor);
    res.json({ shot, revision });
  });

  router.delete('/api/shots/:shotId', (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const actor = getActor(req);
    const deleted = ctx.store.deleteShot(shotId);
    if (!deleted) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    ctx.hub.evictEntityLock('shot', shotId);
    const revision = publishProjectEvent(
      ctx,
      context.projectId,
      'shot:deleted',
      { shotId, episodeId: context.shot.episodeId },
      actor,
    );
    res.json({ ok: true, deletedId: shotId, revision });
  });

  router.post('/api/episodes/:episodeId/shots/reorder', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const body = parseBody(reorderIdsSchema, req);
    const actor = getActor(req);
    const shots = ctx.store.reorderShots(episodeId, body.ids, actor.name);
    const revision = publishProjectEvent(
      ctx,
      context.projectId,
      'shot:reordered',
      { episodeId, shots },
      actor,
    );
    res.json({ shots, revision });
  });

  router.post('/api/shots/:shotId/claim', (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const body = parseBody(claimShotSchema, req);
    const actor = getActor(req);
    const shot = ctx.store.claimShot(shotId, body.assigneeName, body.assigneeRole, actor.name);
    if (!shot) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot }, actor);
    res.json({ shot, revision });
  });

  /* ----------------------------- Frame render ---------------------------- */

  router.post('/api/shots/:shotId/generate-frame', async (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const project = requireProject(ctx, context.projectId);
    const body = parseBody(generateFrameSchema, req);
    const frame = body.frame;
    const actor = getActor(req);
    const produced = await produceShotFrame(ctx.store, project, context.shot, frame, ctx.media);
    const saved = ctx.media.saveBuffer(produced.buffer, produced.extension, `frame-${frame}-`);
    const shot = ctx.store.appendShotMediaTake(
      shotId,
      {
        kind: frame === 'start' ? 'start_frame' : 'end_frame',
        url: saved.url,
        engine: produced.engine,
        prompt: produced.compiledPrompt.generationPrompt,
      },
      actor.name,
    );
    if (!shot) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot }, actor);
    res.json({
      shot,
      imageUrl: saved.url,
      frame,
      compiledPrompt: produced.compiledPrompt,
      engine: produced.engine,
      ...(produced.fallbackReason ? { fallbackReason: produced.fallbackReason } : {}),
      revision,
    });
  });

  /* --------------------------- Extract last frame ------------------------ */

  router.post('/api/shots/:shotId/extract-last-frame', async (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    requireProject(ctx, context.projectId);
    const body = parseBody(extractLastFrameSchema, req);
    const actor = getActor(req);
    const sourceShot = context.shot;
    if (!sourceShot.videoUrl) {
      throw new HttpError(400, '源镜头尚未生成视频，无法抽取尾帧', 'SHOT_VIDEO_MISSING');
    }
    const localVideo = ctx.media.localPathFromUrl(sourceShot.videoUrl);
    if (!localVideo || !existsSync(localVideo)) {
      throw new HttpError(404, '源镜头视频文件不存在', 'SHOT_VIDEO_NOT_FOUND');
    }
    const targetContext = ctx.store.getShotContext(body.targetShotId);
    if (!targetContext) {
      throw new HttpError(404, '目标镜头不存在', 'TARGET_SHOT_NOT_FOUND');
    }
    if (targetContext.projectId !== context.projectId) {
      throw new HttpError(400, '目标镜头不属于同一项目', 'TARGET_SHOT_PROJECT_MISMATCH');
    }
    const png = await extractLastFramePng(localVideo);
    const saved = ctx.media.saveBuffer(png, '.png', 'frame-extracted-');
    const shot = ctx.store.appendShotMediaTake(
      body.targetShotId,
      {
        kind: 'start_frame',
        url: saved.url,
        engine: 'extract_last_frame',
      },
      actor.name,
    );
    if (!shot) throw new HttpError(404, '目标镜头不存在', 'TARGET_SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot }, actor);
    res.json({
      shot,
      imageUrl: saved.url,
      sourceShotId: shotId,
      revision,
    });
  });

  /* ----------------------------- Video render ---------------------------- */

  router.post('/api/shots/:shotId/generate-video', async (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const project = requireProject(ctx, context.projectId);
    const actor = getActor(req);
    let shot = context.shot;
    const settings = ctx.store.getSettings();
    const remoteEnabled = settings.mode === 'hybrid' && settings.video.enabled;
    const ffmpegAvailable = ctx.getFfmpegAvailable();
    if (!remoteEnabled && !ffmpegAvailable) {
      throw new HttpError(503, 'FFmpeg 不可用，无法生成镜头视频', 'FFMPEG_UNAVAILABLE');
    }

    const job = ctx.store.createJob({
      projectId: context.projectId,
      episodeId: shot.episodeId,
      type: 'shot_video',
      shotId: shot.id,
    });
    publishJob(context.projectId, job.id, {
      status: 'running',
      progress: 10,
      stage: '准备分镜帧',
    });

    try {
      // Ensure we have a usable start frame; render one on the fly when missing.
      let frameBuffer: Buffer | null = null;
      const existingLocal = ctx.media.localPathFromUrl(shot.startFrameUrl);
      if (existingLocal) {
        try {
          frameBuffer = await readFile(existingLocal);
        } catch {
          frameBuffer = null;
        }
      }
      if (!frameBuffer) {
        const producedFrame = await produceShotFrame(ctx.store, project, shot, 'start', ctx.media);
        const savedFrame = ctx.media.saveBuffer(
          producedFrame.buffer,
          producedFrame.extension,
          'frame-start-',
        );
        const updatedWithFrame = ctx.store.appendShotMediaTake(
          shotId,
          {
            kind: 'start_frame',
            url: savedFrame.url,
            engine: producedFrame.engine,
            prompt: producedFrame.compiledPrompt.generationPrompt,
          },
          actor.name,
        );
        if (updatedWithFrame) shot = updatedWithFrame;
        frameBuffer = producedFrame.buffer;
      }

      publishJob(context.projectId, job.id, {
        status: 'running',
        progress: 30,
        stage: remoteEnabled ? '提交远程视频生成' : 'FFmpeg 运镜渲染中',
      });

      const produced = await produceShotVideo(ctx.store, project, shot, {
        media: ctx.media,
        ffmpegAvailable,
        startFrameBuffer: frameBuffer,
        onProgress: (progress, stage) => {
          const pct = Math.max(30, Math.min(90, Math.round(progress)));
          publishJob(context.projectId, job.id, { status: 'running', progress: pct, stage });
        },
      });

      const savedVideo = ctx.media.saveBuffer(
        produced.buffer,
        produced.extension,
        `shot-video-${String(shot.orderIndex + 1).padStart(2, '0')}-`,
      );
      const finishedJob =
        publishJob(context.projectId, job.id, {
          status: 'completed',
          progress: 100,
          stage:
            produced.engine === 'remote' ? '远程视频生成完成' : '镜头视频生成完成',
          outputUrl: savedVideo.url,
          error: '',
        }) ?? job;
      const updated = ctx.store.appendShotMediaTake(
        shotId,
        {
          kind: 'video',
          url: savedVideo.url,
          engine: produced.engine,
          prompt: produced.compiledPrompt.generationPrompt,
        },
        actor.name,
      );
      if (!updated) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
      const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot: updated }, actor);
      res.json({
        shot: updated,
        videoUrl: savedVideo.url,
        job: finishedJob,
        engine: produced.engine,
        ...(produced.fallbackReason ? { fallbackReason: produced.fallbackReason } : {}),
        revision,
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      const failedJob =
        publishJob(context.projectId, job.id, {
          status: 'failed',
          progress: 30,
          stage: '镜头视频生成失败',
          error: message.slice(0, 500),
        }) ?? job;
      const status = /FFmpeg 不可用/.test(message) ? 503 : 502;
      throw new HttpError(status, `镜头视频生成失败: ${message}`, 'RENDER_FAILED', { job: failedJob });
    }
  });

  /* ----------------------------- Voice render ---------------------------- */

  router.post('/api/shots/:shotId/generate-audio', async (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const shot = context.shot;
    const actor = getActor(req);
    const bound = resolveBoundAssetsForShot(ctx.store, shot);
    const speaker =
      bound.find((asset) => asset.id === shot.speakerAssetId) ??
      bound.find((asset) => asset.type === 'character' && shot.dialogue.includes(asset.name)) ??
      bound.find((asset) => asset.type === 'character');
    const text = shot.dialogue.trim() || shot.title;
    const audio = await generateVoiceAudio(text, {
      settings: ctx.store.getSettings(),
      ffmpegAvailable: ctx.getFfmpegAvailable(),
      speakerName: speaker?.name ?? '',
      voiceProfile: speaker?.voiceProfile ?? '',
    });
    const saved = ctx.media.saveBuffer(audio.buffer, audio.extension, 'shot-audio-');
    const updated = ctx.store.appendShotMediaTake(
      shotId,
      {
        kind: 'audio',
        url: saved.url,
        engine: audio.engine,
        prompt: text,
      },
      actor.name,
    );
    if (!updated) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot: updated }, actor);
    res.json({
      shot: updated,
      audioUrl: saved.url,
      engine: audio.engine,
      ...(audio.fallbackReason ? { fallbackReason: audio.fallbackReason } : {}),
      revision,
    });
  });

  /* ----------------------------- Take history ---------------------------- */

  router.post('/api/shots/:shotId/takes/select', (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const body = parseBody(selectShotTakeSchema, req);
    const actor = getActor(req);
    const shot = ctx.store.selectShotMediaTake(shotId, body.kind, body.takeId, actor.name);
    if (!shot) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot }, actor);
    res.json({ shot, revision });
  });

  /* ----------------------------- Batch generate --------------------------- */

  router.post('/api/episodes/:episodeId/batch-generate', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const body = parseBody(batchGenerateShotsSchema, req);
    const actor = getActor(req);
    const allShots = ctx.store.listShotsByEpisode(episodeId);
    let selected = allShots;
    if (body.shotIds && body.shotIds.length > 0) {
      const requested = new Set(body.shotIds);
      const known = new Set(allShots.map((shot) => shot.id));
      const unknown = body.shotIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new HttpError(400, '包含不存在的镜头 ID', 'INVALID_SHOT_IDS', { unknown });
      }
      selected = allShots.filter((shot) => requested.has(shot.id));
    }
    if (body.onlyMissing) {
      selected = selected.filter((shot) => isTargetMissing(shot, body.target));
    }
    const jobType =
      body.target === 'video' ? 'batch_videos' : body.target === 'audio' ? 'batch_audio' : 'batch_frames';
    const job = ctx.store.createJob({
      projectId: context.projectId,
      episodeId,
      type: jobType,
      totalItems: selected.length,
      completedItems: 0,
    });
    ctx.hub.broadcastRenderProgress(context.projectId, job);
    const project = ctx.store.getProject(context.projectId);
    if (!project) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    ctx.exportManager.startBatchShotsJob(
      job,
      project,
      context.episode,
      selected,
      body.target,
      actor,
    );
    res.status(202).json({ job });
  });

  /* --------------------------- Batch dry-run preview ---------------------- */

  router.post('/api/episodes/:episodeId/batch-preview', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const project = requireProject(ctx, context.projectId);
    const body = parseBody(batchPreviewShotsSchema, req);
    const settings = ctx.store.getSettings();
    const target: BatchShotTarget = body.target;
    const allShots = ctx.store.listShotsByEpisode(episodeId);
    let selected = allShots;
    if (body.shotIds && body.shotIds.length > 0) {
      const requested = new Set(body.shotIds);
      const known = new Set(allShots.map((shot) => shot.id));
      const unknown = body.shotIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new HttpError(400, '包含不存在的镜头 ID', 'INVALID_SHOT_IDS', { unknown });
      }
      selected = allShots.filter((shot) => requested.has(shot.id));
    }
    if (body.onlyMissing) {
      selected = selected.filter((shot) => isTargetMissing(shot, target));
    }
    const endpoint =
      target === 'video' ? settings.video : target === 'audio' ? settings.tts : settings.image;
    const providerEnabled = settings.mode === 'hybrid' && endpoint.enabled;
    const model = endpoint.model || '';
    const selectedAssets = ctx.store.listAssets(context.projectId);
    const assetMap = new Map(selectedAssets.map((asset) => [asset.id, asset] as const));
    const sceneMap = new Map(
      ctx.store.listScenesByEpisode(episodeId).map((scene) => [scene.id, scene] as const),
    );
    const items: Array<BatchPreviewItem & Record<string, unknown>> = selected.map((shot) => {
      const boundAssets = shot.boundAssetIds
        .map((id) => assetMap.get(id))
        .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset));
      const scene = shot.sceneId ? sceneMap.get(shot.sceneId) : undefined;
      const compiled = compileShotPrompt({
        project,
        shot,
        boundAssets,
        scene,
        frameTarget: target === 'end_frame' ? 'end' : 'start',
        strictBoundIds: true,
      });
      const promptPreview =
        target === 'video'
          ? compiled.videoMotionPrompt || compiled.generationPrompt
          : target === 'audio'
            ? shot.dialogue
            : compiled.generationPrompt;
      const referenceImages = compiled.referenceImageUrls;
      return {
        shotId: shot.id,
        title: shot.title,
        target,
        promptPreview,
        generationPrompt: compiled.generationPrompt,
        videoMotionPrompt: compiled.videoMotionPrompt,
        lockPhrases: compiled.lockPhrases,
        referenceImages,
        model,
        durationSec: shot.durationSec,
        alreadyHasMedia: !isTargetMissing(shot, target),
        // batch_audio rejects shots without dialogue, so do not bill them in preview.
        estimatedUnits: target === 'audio' && !shot.dialogue.trim() ? 0 : 1,
      };
    });
    const estimatedUnits = items.reduce((sum, item) => sum + item.estimatedUnits, 0);
    const preview: BatchDryRunPreview & Record<string, unknown> = {
      kind: 'shots',
      target,
      engineMode: settings.mode,
      providerEnabled,
      model,
      totalCount: items.length,
      items,
      estimatedUnits,
      estimatedNote: `投产前预演（Dry-run）：共 ${items.length} 镜，预计消耗 ${estimatedUnits} 单位；不会调用任何外部 AI 接口。`,
      episodeId,
      projectId: project.id,
    };
    res.json({ preview });
  });

  router.post('/api/projects/:projectId/assets/batch-preview', (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(batchPreviewAssetsSchema, req);
    const settings = ctx.store.getSettings();
    let assets = ctx.store.listAssets(projectId);
    if (body.assetIds && body.assetIds.length > 0) {
      const requested = new Set(body.assetIds);
      const known = new Set(assets.map((asset) => asset.id));
      const unknown = body.assetIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new HttpError(400, '包含不存在的资产 ID', 'INVALID_ASSET_IDS', { unknown });
      }
      assets = assets.filter((asset) => requested.has(asset.id));
    }
    if (body.onlyMissing) {
      assets = assets.filter((asset) => !asset.referenceImageUrl);
    }
    const providerEnabled = settings.mode === 'hybrid' && settings.image.enabled;
    const model = settings.image.model || '';
    const items: Array<BatchPreviewItem & Record<string, unknown>> = assets.map((asset) => ({
      assetId: asset.id,
      title: asset.name,
      target: 'asset_card',
      promptPreview: buildAssetCardPrompt(project, asset),
      referenceImages: asset.referenceImageUrl ? [asset.referenceImageUrl] : [],
      model,
      alreadyHasMedia: Boolean(asset.referenceImageUrl),
      estimatedUnits: 1,
    }));
    const estimatedUnits = items.reduce((sum, item) => sum + item.estimatedUnits, 0);
    const preview: BatchDryRunPreview & Record<string, unknown> = {
      kind: 'assets',
      target: 'asset_card',
      engineMode: settings.mode,
      providerEnabled,
      model,
      totalCount: items.length,
      items,
      estimatedUnits,
      estimatedNote: `投产前预演（Dry-run）：共 ${items.length} 项资产，预计消耗 ${estimatedUnits} 单位；不会调用任何外部 AI 接口。`,
      projectId,
    };
    res.json({ preview });
  });

  return router;
}
