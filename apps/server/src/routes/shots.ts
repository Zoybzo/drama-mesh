import { readFile } from 'node:fs/promises';
import { Router } from 'express';
import {
  claimShotSchema,
  createShotSchema,
  generateFrameSchema,
  reorderIdsSchema,
  updateShotSchema,
} from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import { produceShotFrame, resolveBoundAssetsForShot } from '../services/frame-service.js';
import { renderShotVideo } from '../engines/ffmpeg-pipeline.js';
import { generateVoiceAudio } from '../engines/audio-engine.js';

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
    const produced = await produceShotFrame(ctx.store, project, context.shot, frame);
    const saved = ctx.media.saveBuffer(produced.buffer, produced.extension, `frame-${frame}-`);
    const shot = ctx.store.updateShot(
      shotId,
      frame === 'start' ? { startFrameUrl: saved.url } : { endFrameUrl: saved.url },
      actor.name,
    );
    if (!shot) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot }, actor);
    res.json({
      shot,
      imageUrl: saved.url,
      frame,
      compiledPrompt: produced.compiledPrompt,
      revision,
    });
  });

  /* ----------------------------- Video render ---------------------------- */

  router.post('/api/shots/:shotId/generate-video', async (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = shotContextOrThrow(shotId);
    const project = requireProject(ctx, context.projectId);
    if (!ctx.getFfmpegAvailable()) {
      throw new HttpError(503, 'FFmpeg 不可用，无法生成镜头视频', 'FFMPEG_UNAVAILABLE');
    }
    const actor = getActor(req);
    const shot = context.shot;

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
    let newStartFrameUrl: string | undefined;
    if (!frameBuffer) {
      const produced = await produceShotFrame(ctx.store, project, shot, 'start');
      const savedFrame = ctx.media.saveBuffer(produced.buffer, produced.extension, 'frame-start-');
      newStartFrameUrl = savedFrame.url;
      frameBuffer = produced.buffer;
    }

    const job = ctx.store.createJob({
      projectId: context.projectId,
      episodeId: shot.episodeId,
      type: 'shot_video',
    });
    publishJob(context.projectId, job.id, {
      status: 'running',
      progress: 12,
      stage: '准备分镜帧',
    });

    try {
      publishJob(context.projectId, job.id, {
        status: 'running',
        progress: 35,
        stage: 'FFmpeg 运镜渲染中',
      });
      const videoBuffer = await renderShotVideo({
        frameBuffer,
        durationSec: shot.durationSec,
        aspectRatio: project.aspectRatio,
        cameraMove: shot.cameraMove,
      });
      const savedVideo = ctx.media.saveBuffer(
        videoBuffer,
        '.mp4',
        `shot-video-${String(shot.orderIndex + 1).padStart(2, '0')}-`,
      );
      const finishedJob =
        publishJob(context.projectId, job.id, {
          status: 'completed',
          progress: 100,
          stage: '镜头视频生成完成',
          outputUrl: savedVideo.url,
        }) ?? job;
      const patch: Parameters<typeof ctx.store.updateShot>[1] = { videoUrl: savedVideo.url };
      if (newStartFrameUrl) patch.startFrameUrl = newStartFrameUrl;
      const updated = ctx.store.updateShot(shotId, patch, actor.name);
      if (!updated) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
      const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot: updated }, actor);
      res.json({ shot: updated, videoUrl: savedVideo.url, job: finishedJob, revision });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failedJob =
        publishJob(context.projectId, job.id, {
          status: 'failed',
          progress: 35,
          stage: '镜头视频生成失败',
          error: message.slice(0, 500),
        }) ?? job;
      if (error instanceof HttpError) throw error;
      throw new HttpError(500, `镜头视频生成失败: ${message}`, 'RENDER_FAILED', { job: failedJob });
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
    const updated = ctx.store.updateShot(shotId, { audioUrl: saved.url }, actor.name);
    if (!updated) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'shot:updated', { shot: updated }, actor);
    res.json({ shot: updated, audioUrl: saved.url, revision });
  });

  return router;
}
