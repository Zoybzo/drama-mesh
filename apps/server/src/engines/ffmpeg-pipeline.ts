import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AspectRatio, CameraMove, Shot } from '@drama-mesh/shared';

/* -------------------------------------------------------------------------- */
/* Dimensions & types                                                          */
/* -------------------------------------------------------------------------- */

export const EXPORT_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '9:16': { width: 720, height: 1280 },
  '16:9': { width: 1280, height: 720 },
  '3:4': { width: 768, height: 1024 },
};

export const EXPORT_FPS = 25;

export function getExportDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  return EXPORT_DIMENSIONS[aspectRatio] ?? EXPORT_DIMENSIONS['9:16'];
}

export interface ShotVideoOptions {
  framePath: string;
  outputPath: string;
  durationSec: number;
  aspectRatio: AspectRatio;
  cameraMove: CameraMove;
}

export interface ShotVideoBufferOptions {
  frameBuffer: Buffer;
  durationSec: number;
  aspectRatio: AspectRatio;
  cameraMove: CameraMove;
}

export interface EpisodeExportOptions {
  project: { id: string; aspectRatio: AspectRatio; title?: string };
  shots: Shot[];
  outputPath: string;
  /** Render or locate a start-frame PNG for the shot and return its file path. */
  ensureFrame: (shot: Shot, tempDir: string) => Promise<string>;
  /** Locate an existing local video file (already generated) for reuse. */
  resolveExistingVideo?: (shot: Shot) => string | null;
  /** Locate or generate local voice audio for the shot; null means silent track. */
  ensureAudio?: (shot: Shot, tempDir: string) => Promise<string | null>;
  /** Render a title card PNG when the episode has no shots yet. */
  renderTitleCard?: (tempDir: string) => Promise<string>;
  onProgress?: (progress: number, stage: string) => void;
}

export interface EpisodeExportResult {
  outputPath: string;
  width: number;
  height: number;
  durationSec: number;
  shotCount: number;
  fps: number;
}

export interface ProbeResult {
  codec: string;
  width: number;
  height: number;
  durationSec: number;
  sizeBytes: number;
}

/* -------------------------------------------------------------------------- */
/* Command helpers                                                             */
/* -------------------------------------------------------------------------- */

interface ExecResult {
  stdout: string;
  stderr: string;
}

function runCommand(command: string, args: string[], timeoutMs: number): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          const err = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
          const message = [
            err.message,
            err.code ? `(code=${String(err.code)})` : '',
            err.killed ? '(timeout)' : '',
            stderr ? `stderr: ${String(stderr).trim().slice(0, 500)}` : '',
          ]
            .filter(Boolean)
            .join(' ');
          reject(new Error(`${command} failed: ${message}`));
          return;
        }
        resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      },
    );
  });
}

async function runFfmpeg(args: string[], timeoutMs = 180000): Promise<void> {
  await runCommand('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], timeoutMs);
}

export async function detectFfmpeg(): Promise<boolean> {
  try {
    const { stdout } = await runCommand('ffmpeg', ['-version'], 6000);
    return /ffmpeg version/i.test(stdout);
  } catch {
    return false;
  }
}

export async function detectFfprobe(): Promise<boolean> {
  try {
    const { stdout } = await runCommand('ffprobe', ['-version'], 6000);
    return /ffprobe version/i.test(stdout);
  } catch {
    return false;
  }
}

export async function probeVideoFile(filePath: string): Promise<ProbeResult> {
  const { stdout } = await runCommand(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,duration:format=duration,size',
      '-of',
      'json',
      filePath,
    ],
    15000,
  );
  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ codec_name?: string; width?: number; height?: number; duration?: string }>;
    format?: { duration?: string; size?: string };
  };
  const stream = parsed.streams?.[0];
  if (!stream) throw new Error('No video stream found in file');
  const duration = Number(stream.duration ?? parsed.format?.duration ?? 0);
  return {
    codec: stream.codec_name ?? 'unknown',
    width: Number(stream.width ?? 0),
    height: Number(stream.height ?? 0),
    durationSec: Number.isFinite(duration) ? duration : 0,
    sizeBytes: Number(parsed.format?.size ?? 0),
  };
}

/* -------------------------------------------------------------------------- */
/* Zoompan filter builder                                                      */
/* -------------------------------------------------------------------------- */

function buildZoompanExpression(
  cameraMove: CameraMove,
  totalFrames: number,
): { z: string; x: string; y: string } {
  const n = Math.max(1, totalFrames);
  switch (cameraMove) {
    case 'push_in':
      return {
        z: `min(1.0+0.0015*on,1.16)`,
        x: `iw/2-(iw/zoom/2)`,
        y: `ih/2-(ih/zoom/2)`,
      };
    case 'pull_out':
      return {
        z: `max(1.16-0.0015*on,1.0)`,
        x: `iw/2-(iw/zoom/2)`,
        y: `ih/2-(ih/zoom/2)`,
      };
    case 'pan_left':
      return {
        z: `1.13`,
        x: `(iw-iw/zoom)*(1-on/${n})`,
        y: `(ih-ih/zoom)/2`,
      };
    case 'pan_right':
      return {
        z: `1.13`,
        x: `(iw-iw/zoom)*(on/${n})`,
        y: `(ih-ih/zoom)/2`,
      };
    case 'tilt_up':
      return {
        z: `1.13`,
        x: `iw/2-(iw/zoom/2)`,
        y: `(ih-ih/zoom)*(1-on/${n})`,
      };
    case 'track':
      return {
        z: `1.12`,
        x: `(iw-iw/zoom)*(0.12+0.76*on/${n})`,
        y: `(ih-ih/zoom)*(0.5+0.05*sin(on*0.32))`,
      };
    case 'static':
    default:
      return {
        z: `1.0`,
        x: `iw/2-(iw/zoom/2)`,
        y: `ih/2-(ih/zoom/2)`,
      };
  }
}

export function buildShotVideoArgs(options: ShotVideoOptions): string[] {
  const { width, height } = getExportDimensions(options.aspectRatio);
  const totalFrames = Math.max(1, Math.round(options.durationSec * EXPORT_FPS));
  const effectiveDur = totalFrames / EXPORT_FPS;
  const { z, x, y } = buildZoompanExpression(options.cameraMove, totalFrames);
  const oversampleW = width * 2;
  const oversampleH = height * 2;
  const fadeDur = Math.min(0.22, effectiveDur / 4);
  const fadeOutStart = Math.max(0, effectiveDur - fadeDur);
  const vf = [
    `scale=${oversampleW}:${oversampleH}:force_original_aspect_ratio=increase:flags=lanczos`,
    `crop=${oversampleW}:${oversampleH}`,
    `zoompan=z='${z}':x='${x}':y='${y}':d=${totalFrames}:s=${width}x${height}:fps=${EXPORT_FPS}`,
    `fade=t=in:st=0:d=${fadeDur.toFixed(3)}`,
    `fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeDur.toFixed(3)}`,
    `format=yuv420p`,
  ].join(',');

  return [
    '-i',
    options.framePath,
    '-vf',
    vf,
    '-frames:v',
    String(totalFrames),
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(EXPORT_FPS),
    '-movflags',
    '+faststart',
    options.outputPath,
  ];
}

export async function renderShotVideoToFile(options: ShotVideoOptions): Promise<void> {
  if (!existsSync(options.framePath)) {
    throw new Error(`Frame image not found: ${options.framePath}`);
  }
  const args = buildShotVideoArgs(options);
  await runFfmpeg(['-y', ...args], 120000);
  if (!existsSync(options.outputPath)) {
    throw new Error('ffmpeg finished without producing a shot video file');
  }
  const stat = await readFile(options.outputPath);
  if (stat.length < 500) {
    throw new Error('ffmpeg produced an empty shot video');
  }
}

export async function renderShotVideo(options: ShotVideoBufferOptions): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'dramamesh-shot-'));
  try {
    const framePath = join(dir, 'frame.png');
    const outputPath = join(dir, 'shot.mp4');
    await writeFile(framePath, options.frameBuffer);
    await renderShotVideoToFile({
      framePath,
      outputPath,
      durationSec: options.durationSec,
      aspectRatio: options.aspectRatio,
      cameraMove: options.cameraMove,
    });
    return await readFile(outputPath);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/* -------------------------------------------------------------------------- */
/* Clip normalization & audio muxing                                           */
/* -------------------------------------------------------------------------- */

async function normalizeVideoToClipFile(
  inputPath: string,
  outputPath: string,
  width: number,
  height: number,
  durationSec: number,
): Promise<void> {
  const vf = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`,
    `fps=${EXPORT_FPS}`,
    `format=yuv420p`,
  ].join(',');
  await runFfmpeg(
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-vf',
      vf,
      '-t',
      durationSec.toFixed(3),
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(EXPORT_FPS),
      '-movflags',
      '+faststart',
      outputPath,
    ],
    120000,
  );
  if (!existsSync(outputPath)) throw new Error('Normalization failed to produce clip');
}

async function muxClipWithAudio(
  videoPath: string,
  outputPath: string,
  durationSec: number,
  audioPath: string | null,
): Promise<void> {
  if (audioPath && existsSync(audioPath)) {
    const filter = `[1:a]aresample=44100,apad,atrim=0:${durationSec.toFixed(3)}[a]`;
    await runFfmpeg(
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        videoPath,
        '-i',
        audioPath,
        '-filter_complex',
        filter,
        '-map',
        '0:v:0',
        '-map',
        '[a]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-t',
        durationSec.toFixed(3),
        '-movflags',
        '+faststart',
        outputPath,
      ],
      120000,
    );
  } else {
    await runFfmpeg(
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        videoPath,
        '-f',
        'lavfi',
        '-t',
        durationSec.toFixed(3),
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-t',
        durationSec.toFixed(3),
        '-movflags',
        '+faststart',
        outputPath,
      ],
      120000,
    );
  }
  if (!existsSync(outputPath)) throw new Error('Failed to mux audio into clip');
}

/* -------------------------------------------------------------------------- */
/* Full episode export                                                         */
/* -------------------------------------------------------------------------- */

export async function renderEpisodeMp4(options: EpisodeExportOptions): Promise<EpisodeExportResult> {
  const { project, shots, outputPath } = options;
  const report = (progress: number, stage: string): void => {
    try {
      options.onProgress?.(Math.max(0, Math.min(1, progress)), stage);
    } catch {
      // Progress listener errors must not abort rendering.
    }
  };

  const { width, height } = getExportDimensions(project.aspectRatio);
  const workDir = await mkdtemp(join(tmpdir(), 'dramamesh-export-'));
  const clips: string[] = [];
  let totalDuration = 0;

  try {
    report(0.02, '准备分镜与素材');

    interface ExportUnit {
      shot: Shot | null;
      durationSec: number;
      cameraMove: CameraMove;
    }
    const units: ExportUnit[] = shots.map((shot) => ({
      shot,
      durationSec: Math.min(120, Math.max(0.5, shot.durationSec || 3)),
      cameraMove: shot.cameraMove,
    }));
    if (units.length === 0) {
      if (!options.renderTitleCard) {
        throw new Error('镜头列表为空，且未提供片头生成器');
      }
      units.push({ shot: null, durationSec: 4, cameraMove: 'push_in' });
    }

    const shotsPhaseEnd = 0.86;
    const prepareEnd = 0.05;
    const perShotSpan = (shotsPhaseEnd - prepareEnd) / units.length;

    for (let i = 0; i < units.length; i += 1) {
      const unit = units[i]!;
      const index = i + 1;
      const videoSpan = perShotSpan * 0.75;
      const videoStart = prepareEnd + perShotSpan * i;
      report(videoStart, `渲染镜头 ${index}/${units.length}`);

      const rawVideoPath = join(workDir, `clip-${i}.mp4`);
      let videoReady = false;

      if (unit.shot) {
        const existing = options.resolveExistingVideo?.(unit.shot) ?? null;
        if (existing && existsSync(existing)) {
          try {
            await normalizeVideoToClipFile(existing, rawVideoPath, width, height, unit.durationSec);
            videoReady = existsSync(rawVideoPath) && (await readFile(rawVideoPath)).length > 500;
          } catch (error) {
            console.warn('[ffmpeg-pipeline] existing shot video unusable, re-rendering:', error);
            videoReady = false;
          }
        }
      }
      if (!videoReady) {
        if (unit.shot) {
          report(videoStart + videoSpan * 0.2, `渲染镜头 ${index}/${units.length} 首帧`);
          const framePath = await options.ensureFrame(unit.shot, workDir);
          await renderShotVideoToFile({
            framePath,
            outputPath: rawVideoPath,
            durationSec: unit.durationSec,
            aspectRatio: project.aspectRatio,
            cameraMove: unit.cameraMove,
          });
        } else {
          if (!options.renderTitleCard) throw new Error('无法渲染空白集片头');
          const titlePath = await options.renderTitleCard(workDir);
          await renderShotVideoToFile({
            framePath: titlePath,
            outputPath: rawVideoPath,
            durationSec: unit.durationSec,
            aspectRatio: project.aspectRatio,
            cameraMove: unit.cameraMove,
          });
        }
      }

      const audioStart = videoStart + videoSpan;
      report(audioStart, `混入配音轨 ${index}/${units.length}`);
      let audioPath: string | null = null;
      if (unit.shot && options.ensureAudio) {
        try {
          audioPath = await options.ensureAudio(unit.shot, workDir);
        } catch (error) {
          console.warn('[ffmpeg-pipeline] audio preparation failed, using silent track:', error);
          audioPath = null;
        }
      }
      const avPath = join(workDir, `clip-av-${i}.mp4`);
      await muxClipWithAudio(rawVideoPath, avPath, unit.durationSec, audioPath);
      clips.push(avPath);
      totalDuration += unit.durationSec;
    }

    report(0.88, '拼接整集 H.264 成片');
    const listPath = join(workDir, 'concat.txt');
    const listContent = clips
      .map((clip) => `file '${clip.replace(/'/g, "'\\''")}'`)
      .join('\n');
    await writeFile(listPath, listContent, 'utf8');
    await runFfmpeg(
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      180000,
    );
    if (!existsSync(outputPath)) {
      throw new Error('FFmpeg 拼接后未发现输出成片');
    }
    const outputInfo = await readFile(outputPath);
    if (outputInfo.length < 1000) {
      throw new Error('FFmpeg 输出的成片文件为空');
    }
    report(1, '成片导出完成');
    return {
      outputPath,
      width,
      height,
      durationSec: Math.round(totalDuration * 100) / 100,
      shotCount: shots.length,
      fps: EXPORT_FPS,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Build a tiny silent test clip helper if needed by health checks. */
export function formatDurationLabel(seconds: number): string {
  return `${seconds.toFixed(1)}s`;
}
