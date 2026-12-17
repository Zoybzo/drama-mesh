import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type Asset,
  type BatchShotTarget,
  type Episode,
  type ExportMp4Input,
  type Project,
  type RenderJob,
  type Shot,
} from '@drama-mesh/shared';
import type { StudioStore } from '../db/store.js';
import type { MediaStore } from '../lib/media.js';
import type { CollabHub } from '../collab/hub.js';
import { actorPayload, type Actor } from '../lib/common.js';
import { generateVoiceAudio } from '../engines/audio-engine.js';
import { renderEpisodeMp4 } from '../engines/ffmpeg-pipeline.js';
import { renderTitleCard } from '../engines/visual-renderer.js';
import {
  produceAssetCardImage,
  produceShotFrame,
  produceShotVideo,
  resolveBoundAssetsForShot,
} from './frame-service.js';

export interface ExportManagerDeps {
  store: StudioStore;
  media: MediaStore;
  hub: CollabHub;
  ffmpegAvailable: boolean;
  /** Maximum number of concurrent episode/batch jobs. Defaults to 2. */
  maxConcurrentExports?: number;
  /** Maximum number of concurrent items inside a batch job. Defaults to 2. */
  maxConcurrentBatchItems?: number;
}

class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(abortError());
    if (this.active < this.max) {
      this.active += 1;
      return Promise.resolve(this.release.bind(this));
    }
    return new Promise<() => void>((resolve, reject) => {
      const grant = (): void => {
        signal?.removeEventListener('abort', onAbort);
        this.active += 1;
        resolve(this.release.bind(this));
      };
      const onAbort = (): void => {
        const idx = this.queue.indexOf(grant);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(grant);
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }
}

function abortError(): Error {
  const error = new Error('任务已取消');
  error.name = 'AbortError';
  return error;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'AbortError') ||
    (typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError')
  );
}

const MAX_RETRY_CACHE = 200;

function cacheSet<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > MAX_RETRY_CACHE) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

/**
 * Runs FFmpeg episode exports and batch generation jobs asynchronously,
 * updating persisted RenderJobs and broadcasting progress over the collab hub.
 */
interface BatchRetryContext {
  projectId: string;
  episodeId: string;
  kind: 'shots' | 'assets';
  target?: BatchShotTarget;
  actor: Actor;
}

export class ExportManager {
  private readonly active = new Map<string, Promise<void>>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly exportSemaphore: Semaphore;
  private readonly batchSemaphore: Semaphore;
  /** Failed shot/asset ids per batch job (in-memory; attached onto returned/broadcast jobs). */
  private readonly jobFailedItemIds = new Map<string, string[]>();
  /** Context needed to resume a batch job from its failed items. */
  private readonly jobRetryContexts = new Map<string, BatchRetryContext>();

  constructor(private readonly deps: ExportManagerDeps) {
    this.exportSemaphore = new Semaphore(Math.max(1, deps.maxConcurrentExports ?? 2));
    this.batchSemaphore = new Semaphore(Math.max(1, deps.maxConcurrentBatchItems ?? 2));
  }

  startEpisodeExport(job: RenderJob, episode: Episode, options: Partial<ExportMp4Input> = {}): void {
    const controller = new AbortController();
    const promise = this.runEpisodeExport(job, episode, options, controller.signal).finally(() => {
      this.active.delete(job.id);
      this.controllers.delete(job.id);
    });
    this.controllers.set(job.id, controller);
    this.active.set(job.id, promise);
  }

  startBatchShotsJob(
    job: RenderJob,
    project: Project,
    episode: Episode,
    shots: Shot[],
    target: BatchShotTarget,
    actor: Actor,
  ): void {
    cacheSet(this.jobFailedItemIds, job.id, []);
    cacheSet(this.jobRetryContexts, job.id, {
      projectId: project.id,
      episodeId: episode.id,
      kind: 'shots',
      target,
      actor,
    });
    const controller = new AbortController();
    const promise = this.runBatchShotsJob(
      job,
      project,
      episode,
      shots,
      target,
      actor,
      controller.signal,
    ).finally(() => {
      this.active.delete(job.id);
      this.controllers.delete(job.id);
    });
    this.controllers.set(job.id, controller);
    this.active.set(job.id, promise);
  }

  startBatchAssetsJob(job: RenderJob, project: Project, assets: Asset[], actor: Actor): void {
    cacheSet(this.jobFailedItemIds, job.id, []);
    cacheSet(this.jobRetryContexts, job.id, {
      projectId: project.id,
      episodeId: job.episodeId ?? '',
      kind: 'assets',
      actor,
    });
    const controller = new AbortController();
    const promise = this.runBatchAssetsJob(job, project, assets, actor, controller.signal).finally(
      () => {
        this.active.delete(job.id);
        this.controllers.delete(job.id);
      },
    );
    this.controllers.set(job.id, controller);
    this.active.set(job.id, promise);
  }

  get activeCount(): number {
    return this.active.size;
  }

  /** Failed item ids recorded for a batch job (empty when none / unknown job). */
  getJobFailedItemIds(jobId: string): string[] {
    const ids = this.jobFailedItemIds.get(jobId);
    if (ids) return [...ids];
    const persisted = this.deps.store.getJob(jobId)?.failedItemIds;
    return persisted ? [...persisted] : [];
  }

  /** Attach failed item ids onto a RenderJob for API responses. */
  attachFailedItemIds(job: RenderJob): RenderJob {
    const ids = this.jobFailedItemIds.get(job.id);
    if (ids && ids.length > 0) return { ...job, failedItemIds: [...ids] };
    if (job.failedItemIds && job.failedItemIds.length > 0) {
      return { ...job, failedItemIds: [...job.failedItemIds] };
    }
    return job;
  }

  /**
   * Resume a batch job by creating a new job that only re-runs its failed
   * shot/asset ids. Returns null when the job has no failed items or the
   * retry context is no longer available.
   */
  retryFailedJob(jobId: string, actor: Actor): RenderJob | null {
    const { store } = this.deps;
    const dbJob = store.getJob(jobId);
    const failedIds = this.jobFailedItemIds.get(jobId) ?? dbJob?.failedItemIds ?? [];
    if (failedIds.length === 0) return null;
    let retryContext = this.jobRetryContexts.get(jobId);
    if (!retryContext && dbJob) {
      const episodeId = dbJob.episodeId ?? '';
      if (dbJob.type === 'batch_assets') {
        retryContext = {
          projectId: dbJob.projectId,
          episodeId,
          kind: 'assets',
          actor,
        };
      } else if (
        dbJob.type === 'batch_frames' ||
        dbJob.type === 'batch_videos' ||
        dbJob.type === 'batch_audio'
      ) {
        const target: BatchShotTarget =
          dbJob.type === 'batch_videos'
            ? 'video'
            : dbJob.type === 'batch_audio'
              ? 'audio'
              : 'start_frame';
        retryContext = {
          projectId: dbJob.projectId,
          episodeId,
          kind: 'shots',
          target,
          actor,
        };
      }
    }
    if (!retryContext) return null;
    const project = store.getProject(retryContext.projectId);
    if (!project) return null;
    const failedSet = new Set(failedIds);
    if (retryContext.kind === 'shots') {
      const episodeContext = store.getEpisodeContext(retryContext.episodeId);
      if (!episodeContext) return null;
      const allShots = store.listShotsByEpisode(retryContext.episodeId);
      const retryShots = allShots.filter((shot) => failedSet.has(shot.id));
      if (retryShots.length === 0) return null;
      const target = retryContext.target ?? 'start_frame';
      const jobType =
        target === 'video' ? 'batch_videos' : target === 'audio' ? 'batch_audio' : 'batch_frames';
      const job = store.createJob({
        projectId: project.id,
        episodeId: retryContext.episodeId,
        type: jobType,
        totalItems: retryShots.length,
        completedItems: 0,
      });
      this.deps.hub.broadcastRenderProgress(project.id, job);
      this.startBatchShotsJob(job, project, episodeContext.episode, retryShots, target, actor);
      return this.attachFailedItemIds(job);
    }
    const allAssets = store.listAssets(project.id);
    const retryAssets = allAssets.filter((asset) => failedSet.has(asset.id));
    if (retryAssets.length === 0) return null;
    const firstEpisode = store.listEpisodes(project.id)[0];
    const episodeId = retryContext.episodeId || firstEpisode?.id || '';
    const job = store.createJob({
      projectId: project.id,
      episodeId,
      type: 'batch_assets',
      totalItems: retryAssets.length,
      completedItems: 0,
    });
    this.deps.hub.broadcastRenderProgress(project.id, job);
    this.startBatchAssetsJob(job, project, retryAssets, actor);
    return this.attachFailedItemIds(job);
  }

  async shutdown(): Promise<void> {
    for (const controller of this.controllers.values()) controller.abort();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 5000);
      timer.unref?.();
    });
    try {
      await Promise.race([Promise.allSettled([...this.active.values()]), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private emit(
    job: RenderJob,
    patch: Partial<
      Pick<
        RenderJob,
        | 'status'
        | 'progress'
        | 'stage'
        | 'outputUrl'
        | 'error'
        | 'shotId'
        | 'totalItems'
        | 'completedItems'
        | 'failedItemIds'
      >
    >,
  ): RenderJob | undefined {
    const updated = this.deps.store.updateJob(job.id, patch);
    if (!updated) return updated;
    const enriched = this.attachFailedItemIds(updated);
    this.deps.hub.broadcastRenderProgress(enriched.projectId, enriched);
    return enriched;
  }

  private broadcastShot(projectId: string, shotId: string, actor: Actor): void {
    const shot = this.deps.store.getShot(shotId);
    if (!shot) return;
    const revision = this.deps.store.bumpRevision(projectId) ?? 0;
    this.deps.hub.broadcastProjectEvent(
      projectId,
      'shot:updated',
      { shot },
      actorPayload(actor),
      revision,
    );
  }

  private broadcastAsset(projectId: string, assetId: string, actor: Actor): void {
    const asset = this.deps.store.getAsset(assetId);
    if (!asset) return;
    const revision = this.deps.store.bumpRevision(projectId) ?? 0;
    this.deps.hub.broadcastProjectEvent(
      projectId,
      'asset:updated',
      { asset },
      actorPayload(actor),
      revision,
    );
  }

  private async runEpisodeExport(
    job: RenderJob,
    episode: Episode,
    options: Partial<ExportMp4Input>,
    signal: AbortSignal,
  ): Promise<void> {
    const { store, media, ffmpegAvailable } = this.deps;
    const project = store.getProject(job.projectId);
    if (!project) {
      this.emit(job, { status: 'failed', stage: '导出失败', error: '项目不存在' });
      return;
    }
    if (!ffmpegAvailable) {
      this.emit(job, { status: 'failed', stage: '导出失败', error: 'FFmpeg 不可用，无法导出 MP4' });
      return;
    }

    let release: (() => void) | null = null;
    let outputPath = '';
    let lastProgress = 0;
    let lastStage = '';
    try {
      release = await this.exportSemaphore.acquire(signal);
      const shots = store.listShotsByEpisode(episode.id);
      const filename = `episode-export-${episode.id}-${job.id}.mp4`;
      outputPath = path.join(media.dir, filename);
      const outputUrl = media.publicUrl(filename);

      const report = (progress: number, stage: string): void => {
        const pct = Math.max(lastProgress, Math.min(99, Math.round(progress * 100)));
        if (pct === lastProgress && stage === lastStage) return;
        lastProgress = pct;
        lastStage = stage;
        this.emit(job, { status: 'running', progress: pct, stage });
      };

      this.emit(job, { status: 'running', progress: 1, stage: '准备导出资源' });
      lastProgress = Math.max(lastProgress, 1);

      const burnSubtitles = options.burnSubtitles !== false;
      const localBgm = episode.bgmUrl ? media.localPathFromUrl(episode.bgmUrl) : null;
      const bgmPath =
        options.includeBgm !== false && localBgm && existsSync(localBgm) ? localBgm : null;
      const bgmVolume = episode.bgmVolume > 0 ? episode.bgmVolume : 0;

      const result = await renderEpisodeMp4({
        project: { id: project.id, aspectRatio: project.aspectRatio, title: project.title },
        shots,
        outputPath,
        ensureFrame: async (shot, dir) => this.ensureEpisodeFrame(project, shot, dir),
        resolveExistingVideo: (shot) => {
          const local = media.localPathFromUrl(shot.videoUrl);
          return local && existsSync(local) ? local : null;
        },
        ensureAudio: async (shot, dir) => this.ensureEpisodeAudio(shot, dir),
        renderTitleCard: async (dir) => {
          const card = renderTitleCard({
            project,
            title: project.title,
            subtitle: episode.title,
            episodeTitle: episode.title,
          });
          const cardPath = path.join(dir, 'title-card.png');
          await writeFile(cardPath, card.buffer);
          return cardPath;
        },
        onProgress: report,
        resolution: options.resolution ?? '1080p',
        fps: options.fps ?? 30,
        audioOverflow: options.audioOverflow ?? 'extend',
        bgmPath,
        bgmVolume,
        bgmDucking: options.bgmDucking !== false,
        includeBgm: options.includeBgm !== false,
        normalizeLoudness: options.normalizeLoudness !== false,
        subtitleFromShots: burnSubtitles,
        burnSubtitles,
        signal,
      });
      if (!existsSync(result.outputPath)) throw new Error('FFmpeg 未生成输出文件');
      this.emit(job, {
        status: 'completed',
        progress: 100,
        stage: `成片导出完成 · ${shots.length} 个镜头 · ${result.durationSec.toFixed(1)}s${result.subtitleMode === 'soft' ? ' · 软字幕轨' : ''}`,
        outputUrl,
        error: '',
      });
    } catch (error) {
      const message = isAbortError(error) ? '导出已取消' : errorMessage(error);
      try {
        if (outputPath && existsSync(outputPath)) await rm(outputPath, { force: true });
      } catch {
        // ignore cleanup failure
      }
      this.emit(job, {
        status: 'failed',
        progress: Math.min(99, Math.max(lastProgress, 1)),
        stage: isAbortError(error) ? '导出已取消' : '导出失败',
        error: message.slice(0, 500),
      });
    } finally {
      release?.();
    }
  }

  private async runBatchShotsJob(
    job: RenderJob,
    project: Project,
    episode: Episode,
    shots: Shot[],
    target: BatchShotTarget,
    actor: Actor,
    signal: AbortSignal,
  ): Promise<void> {
    const total = shots.length;
    this.emit(job, {
      status: 'running',
      progress: 0,
      stage: `批量生成 ${total} 项`,
      totalItems: total,
      completedItems: 0,
      error: '',
    });
    if (total === 0) {
      this.emit(job, {
        status: 'completed',
        progress: 100,
        stage: '没有需要生成的镜头',
        completedItems: 0,
        error: '',
      });
      return;
    }

    let release: (() => void) | null = null;
    let completed = 0;
    let succeeded = 0;
    let lastProgress = 0;
    const failures: string[] = [];
    const failedIds = this.jobFailedItemIds.get(job.id) ?? [];
    cacheSet(this.jobFailedItemIds, job.id, failedIds);
    try {
      release = await this.exportSemaphore.acquire(signal);
      const label = `批量生成 ${total} 项`;
      await runPool(shots, () => this.batchConcurrency, async (shot) => {
        if (signal.aborted) throw abortError();
        try {
          const releaseItem = await this.batchSemaphore.acquire(signal);
          try {
            await this.processBatchShotItem(project, episode, shot, target, actor, signal);
          } finally {
            releaseItem();
          }
          succeeded += 1;
        } catch (error) {
          if (signal.aborted || isAbortError(error)) throw error;
          if (!failedIds.includes(shot.id)) failedIds.push(shot.id);
          failures.push(`镜头 ${shot.orderIndex + 1}: ${errorMessage(error)}`);
        } finally {
          if (!signal.aborted) {
            completed += 1;
            const pct = Math.min(99, Math.round((completed / total) * 100));
            lastProgress = Math.max(lastProgress, pct);
            this.emit(job, {
              status: 'running',
              progress: pct,
              stage: `${label} · 已完成 ${completed}/${total}`,
              completedItems: completed,
              failedItemIds: [...failedIds],
            });
          }
        }
      });
      if (signal.aborted) throw abortError();
      if (failures.length > 0 && succeeded === 0) {
        this.emit(job, {
          status: 'failed',
          progress: 100,
          stage: '批量生成失败',
          completedItems: completed,
          failedItemIds: [...failedIds],
          error: failures.join('; ').slice(0, 500),
        });
      } else {
        this.emit(job, {
          status: 'completed',
          progress: 100,
          stage:
            `批量生成完成 · 成功 ${succeeded}/${total}` +
            (failures.length > 0 ? ` · 失败 ${failures.length}` : ''),
          completedItems: completed,
          failedItemIds: [...failedIds],
          error: failures.length > 0 ? failures.join('; ').slice(0, 500) : '',
        });
      }
    } catch (error) {
      this.emit(job, {
        status: 'failed',
        progress: Math.min(99, Math.max(lastProgress, 1)),
        stage: isAbortError(error) ? '批量生成已取消' : '批量生成失败',
        completedItems: completed,
        failedItemIds: [...failedIds],
        error: (isAbortError(error) ? '任务已取消' : errorMessage(error)).slice(0, 500),
      });
    } finally {
      release?.();
    }
  }

  private async processBatchShotItem(
    project: Project,
    episode: Episode,
    shot: Shot,
    target: BatchShotTarget,
    actor: Actor,
    signal: AbortSignal,
  ): Promise<void> {
    const { store, media, ffmpegAvailable } = this.deps;
    let current = store.getShot(shot.id) ?? shot;
    if (target === 'start_frame' || target === 'end_frame') {
      const frame = target === 'end_frame' ? 'end' : 'start';
      const produced = await produceShotFrame(store, project, current, frame, media);
      if (signal.aborted) throw abortError();
      const saved = media.saveBuffer(produced.buffer, produced.extension, `shot-${frame}-`);
      store.appendShotMediaTake(
        current.id,
        {
          kind: target,
          url: saved.url,
          engine: produced.engine,
          prompt: produced.compiledPrompt.generationPrompt,
        },
        actor.name,
      );
      this.broadcastShot(project.id, current.id, actor);
      return;
    }

    if (target === 'video') {
      let startBuffer: Buffer | null = null;
      const localStart = media.localPathFromUrl(current.startFrameUrl);
      if (localStart && existsSync(localStart)) {
        startBuffer = await readFile(localStart);
      }
      if (!startBuffer) {
        const producedFrame = await produceShotFrame(store, project, current, 'start', media);
        if (signal.aborted) throw abortError();
        const savedFrame = media.saveBuffer(
          producedFrame.buffer,
          producedFrame.extension,
          'frame-start-',
        );
        const updatedWithFrame = store.appendShotMediaTake(
          current.id,
          {
            kind: 'start_frame',
            url: savedFrame.url,
            engine: producedFrame.engine,
            prompt: producedFrame.compiledPrompt.generationPrompt,
          },
          actor.name,
        );
        if (updatedWithFrame) current = updatedWithFrame;
        startBuffer = producedFrame.buffer;
        this.broadcastShot(project.id, current.id, actor);
      }
      if (signal.aborted) throw abortError();
      const produced = await produceShotVideo(store, project, current, {
        media,
        ffmpegAvailable,
        startFrameBuffer: startBuffer,
        signal,
      });
      if (signal.aborted) throw abortError();
      const saved = media.saveBuffer(produced.buffer, produced.extension, 'shot-video-');
      store.appendShotMediaTake(
        current.id,
        {
          kind: 'video',
          url: saved.url,
          engine: produced.engine,
          prompt: produced.compiledPrompt.generationPrompt,
        },
        actor.name,
      );
      this.broadcastShot(project.id, current.id, actor);
      return;
    }

    if (target === 'audio') {
      const dialogue = current.dialogue.trim();
      if (!dialogue) throw new Error('该镜头没有台词');
      const settings = store.getSettings();
      const bound = resolveBoundAssetsForShot(store, current);
      const speaker =
        bound.find((asset) => asset.id === current.speakerAssetId) ??
        bound.find((asset) => asset.type === 'character' && dialogue.includes(asset.name)) ??
        bound.find((asset) => asset.type === 'character');
      const audio = await generateVoiceAudio(dialogue, {
        settings,
        ffmpegAvailable,
        speakerName: speaker?.name ?? '',
        voiceProfile: speaker?.voiceProfile ?? '',
      });
      if (signal.aborted) throw abortError();
      const saved = media.saveBuffer(audio.buffer, `.${audio.extension}`, 'shot-audio-');
      store.appendShotMediaTake(
        current.id,
        {
          kind: 'audio',
          url: saved.url,
          engine: audio.engine,
          prompt: dialogue,
        },
        actor.name,
      );
      this.broadcastShot(project.id, current.id, actor);
      return;
    }
  }

  private async runBatchAssetsJob(
    job: RenderJob,
    project: Project,
    assets: Asset[],
    actor: Actor,
    signal: AbortSignal,
  ): Promise<void> {
    const { store, media } = this.deps;
    const total = assets.length;
    this.emit(job, {
      status: 'running',
      progress: 0,
      stage: `批量生成资产卡 ${total} 项`,
      totalItems: total,
      completedItems: 0,
      error: '',
    });
    if (total === 0) {
      this.emit(job, {
        status: 'completed',
        progress: 100,
        stage: '没有需要生成的资产',
        completedItems: 0,
        error: '',
      });
      return;
    }

    let release: (() => void) | null = null;
    let completed = 0;
    let succeeded = 0;
    let lastProgress = 0;
    const failures: string[] = [];
    const failedIds = this.jobFailedItemIds.get(job.id) ?? [];
    cacheSet(this.jobFailedItemIds, job.id, failedIds);
    try {
      release = await this.exportSemaphore.acquire(signal);
      await runPool(assets, () => this.batchConcurrency, async (asset) => {
        if (signal.aborted) throw abortError();
        try {
          const releaseItem = await this.batchSemaphore.acquire(signal);
          try {
            const produced = await produceAssetCardImage(store, project, asset);
            if (signal.aborted) throw abortError();
            const saved = media.saveBuffer(produced.buffer, produced.extension, 'asset-card-');
            store.updateAsset(asset.id, { referenceImageUrl: saved.url }, actor.name);
            this.broadcastAsset(project.id, asset.id, actor);
          } finally {
            releaseItem();
          }
          succeeded += 1;
        } catch (error) {
          if (signal.aborted || isAbortError(error)) throw error;
          if (!failedIds.includes(asset.id)) failedIds.push(asset.id);
          failures.push(`资产 ${asset.name}: ${errorMessage(error)}`);
        } finally {
          if (!signal.aborted) {
            completed += 1;
            const pct = Math.min(99, Math.round((completed / total) * 100));
            lastProgress = Math.max(lastProgress, pct);
            this.emit(job, {
              status: 'running',
              progress: pct,
              stage: `批量生成资产卡 · 已完成 ${completed}/${total}`,
              completedItems: completed,
              failedItemIds: [...failedIds],
            });
          }
        }
      });
      if (signal.aborted) throw abortError();
      if (failures.length > 0 && succeeded === 0) {
        this.emit(job, {
          status: 'failed',
          progress: 100,
          stage: '批量生成资产失败',
          completedItems: completed,
          failedItemIds: [...failedIds],
          error: failures.join('; ').slice(0, 500),
        });
      } else {
        this.emit(job, {
          status: 'completed',
          progress: 100,
          stage:
            `批量生成资产完成 · 成功 ${succeeded}/${total}` +
            (failures.length > 0 ? ` · 失败 ${failures.length}` : ''),
          completedItems: completed,
          failedItemIds: [...failedIds],
          error: failures.length > 0 ? failures.join('; ').slice(0, 500) : '',
        });
      }
    } catch (error) {
      this.emit(job, {
        status: 'failed',
        progress: Math.min(99, Math.max(lastProgress, 1)),
        stage: isAbortError(error) ? '批量生成已取消' : '批量生成资产失败',
        completedItems: completed,
        failedItemIds: [...failedIds],
        error: (isAbortError(error) ? '任务已取消' : errorMessage(error)).slice(0, 500),
      });
    } finally {
      release?.();
    }
  }

  private get batchConcurrency(): number {
    return Math.max(1, this.deps.maxConcurrentBatchItems ?? 2);
  }

  private async ensureEpisodeFrame(project: Project, shot: Shot, tempDir: string): Promise<string> {
    const existing = this.deps.media.localPathFromUrl(shot.startFrameUrl);
    if (existing && existsSync(existing)) return existing;
    const produced = await produceShotFrame(this.deps.store, project, shot, 'start', this.deps.media);
    const framePath = path.join(
      tempDir,
      `frame-${shot.id}.${produced.extension === '.jpg' ? 'jpg' : produced.extension === '.webp' ? 'webp' : 'png'}`,
    );
    await writeFile(framePath, produced.buffer);
    return framePath;
  }

  private async ensureEpisodeAudio(shot: Shot, tempDir: string): Promise<string | null> {
    const { store, media, ffmpegAvailable } = this.deps;
    const existing = media.localPathFromUrl(shot.audioUrl);
    if (existing && existsSync(existing)) return existing;
    const dialogue = shot.dialogue.trim();
    if (!dialogue) return null;
    try {
      const bound = resolveBoundAssetsForShot(store, shot);
      const speaker =
        bound.find((asset) => asset.id === shot.speakerAssetId) ??
        bound.find((asset) => asset.type === 'character' && dialogue.includes(asset.name)) ??
        bound.find((asset) => asset.type === 'character');
      const audio = await generateVoiceAudio(dialogue, {
        settings: store.getSettings(),
        ffmpegAvailable,
        speakerName: speaker?.name ?? '',
        voiceProfile: speaker?.voiceProfile ?? '',
      });
      const audioPath = path.join(tempDir, `voice-${shot.id}.${audio.extension}`);
      await writeFile(audioPath, audio.buffer);
      return audioPath;
    } catch {
      return null;
    }
  }
}

async function runPool<T>(
  items: T[],
  concurrency: () => number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const limit = Math.max(1, Math.min(items.length, concurrency()));
  let next = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index]!, index);
    }
  });
  await Promise.all(runners);
}
