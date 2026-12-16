import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Episode, Project, RenderJob, Shot } from '@drama-mesh/shared';
import type { StudioStore } from '../db/store.js';
import type { MediaStore } from '../lib/media.js';
import type { CollabHub } from '../collab/hub.js';
import { generateVoiceAudio } from '../engines/audio-engine.js';
import { renderEpisodeMp4 } from '../engines/ffmpeg-pipeline.js';
import { renderTitleCard } from '../engines/visual-renderer.js';
import { produceShotFrame, resolveBoundAssetsForShot } from './frame-service.js';

export interface ExportManagerDeps {
  store: StudioStore;
  media: MediaStore;
  hub: CollabHub;
  ffmpegAvailable: boolean;
}

/**
 * Runs FFmpeg episode exports asynchronously, updating persisted RenderJobs and
 * broadcasting `render:progress` over the collab hub after every stage.
 */
export class ExportManager {
  private readonly active = new Map<string, Promise<void>>();

  constructor(private readonly deps: ExportManagerDeps) {}

  startEpisodeExport(job: RenderJob, episode: Episode): void {
    const promise = this.runEpisodeExport(job, episode).finally(() => {
      this.active.delete(job.id);
    });
    this.active.set(job.id, promise);
  }

  get activeCount(): number {
    return this.active.size;
  }

  async shutdown(): Promise<void> {
    await Promise.allSettled([...this.active.values()]);
  }

  private emit(job: RenderJob, patch: Partial<Pick<RenderJob, 'status' | 'progress' | 'stage' | 'outputUrl' | 'error'>>): RenderJob | undefined {
    const updated = this.deps.store.updateJob(job.id, patch);
    if (updated) this.deps.hub.broadcastRenderProgress(updated.projectId, updated);
    return updated;
  }

  private async runEpisodeExport(job: RenderJob, episode: Episode): Promise<void> {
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

    const shots = store.listShotsByEpisode(episode.id);
    const filename = `episode-export-${episode.id}-${Date.now()}.mp4`;
    const outputPath = path.join(media.dir, filename);
    const outputUrl = media.publicUrl(filename);
    let lastProgress = 0;
    let lastStage = '';

    const report = (progress: number, stage: string): void => {
      const pct = Math.max(lastProgress, Math.min(99, Math.round(progress * 100)));
      if (pct === lastProgress && stage === lastStage) return;
      lastProgress = pct;
      lastStage = stage;
      this.emit(job, { status: 'running', progress: pct, stage });
    };

    this.emit(job, { status: 'running', progress: 1, stage: '准备导出资源' });
    let tempDir = '';
    try {
      tempDir = await mkdtemp(path.join(tmpdir(), 'dramamesh-episode-'));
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
          const card = renderTitleCard({ project, title: project.title, subtitle: episode.title, episodeTitle: episode.title });
          const cardPath = path.join(dir, 'title-card.png');
          await writeFile(cardPath, card.buffer);
          return cardPath;
        },
        onProgress: report,
      });
      if (!existsSync(result.outputPath)) throw new Error('FFmpeg 未生成输出文件');
      this.emit(job, {
        status: 'completed',
        progress: 100,
        stage: `成片导出完成 · ${shots.length} 个镜头 · ${result.durationSec.toFixed(1)}s`,
        outputUrl,
        error: '',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        if (existsSync(outputPath)) await rm(outputPath, { force: true });
      } catch {
        // ignore cleanup failure
      }
      this.emit(job, {
        status: 'failed',
        progress: lastProgress,
        stage: '导出失败',
        error: message.slice(0, 500),
      });
    } finally {
      if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async ensureEpisodeFrame(project: Project, shot: Shot, tempDir: string): Promise<string> {
    const existing = this.deps.media.localPathFromUrl(shot.startFrameUrl);
    if (existing && existsSync(existing)) return existing;
    const produced = await produceShotFrame(this.deps.store, project, shot, 'start');
    const framePath = path.join(tempDir, `frame-${shot.id}.${produced.extension === '.jpg' ? 'jpg' : 'png'}`);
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
