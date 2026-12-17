import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatSrtTimestamp, type AspectRatio, type CameraMove, type Shot } from '@drama-mesh/shared';

/* -------------------------------------------------------------------------- */
/* Dimensions & types                                                          */
/* -------------------------------------------------------------------------- */

export type ExportResolution = '720p' | '1080p';
export type AudioOverflowMode = 'extend' | 'trim';

/** Legacy 720p dimensions (kept for backwards compatibility). */
export const EXPORT_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '9:16': { width: 720, height: 1280 },
  '16:9': { width: 1280, height: 720 },
  '3:4': { width: 768, height: 1024 },
};

export const EXPORT_DIMENSIONS_720P = EXPORT_DIMENSIONS;

export const EXPORT_DIMENSIONS_1080P: Record<AspectRatio, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
};

export const EXPORT_FPS = 30;

export function getExportDimensions(
  aspectRatio: AspectRatio,
  resolution: ExportResolution = '1080p',
): { width: number; height: number } {
  const table = resolution === '720p' ? EXPORT_DIMENSIONS_720P : EXPORT_DIMENSIONS_1080P;
  return table[aspectRatio] ?? table['9:16'];
}

export function getExportFps(_resolution: ExportResolution = '1080p'): number {
  return EXPORT_FPS;
}

export interface ShotVideoOptions {
  framePath: string;
  outputPath: string;
  durationSec: number;
  aspectRatio: AspectRatio;
  cameraMove: CameraMove;
  resolution?: ExportResolution;
  fps?: number;
  /** Transition style requested on this shot; only 'fade' applies an in-shot fade. */
  transition?: string;
  signal?: AbortSignal;
}

export interface ShotVideoBufferOptions {
  frameBuffer: Buffer;
  durationSec: number;
  aspectRatio: AspectRatio;
  cameraMove: CameraMove;
  resolution?: ExportResolution;
  fps?: number;
  transition?: string;
  signal?: AbortSignal;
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
  resolution?: ExportResolution;
  fps?: number;
  /** Optional BGM track mixed under the voice track. */
  bgmPath?: string | null;
  bgmVolume?: number;
  bgmDucking?: boolean;
  includeBgm?: boolean;
  /** SRT subtitle file path or raw SRT content. */
  subtitlePath?: string | null;
  subtitleContent?: string | null;
  /**
   * When true and neither subtitleContent nor subtitlePath is provided, build
   * the SRT from shot dialogues synced against the real clip timeline (trim,
   * audio overflow extension and xfade overlap offsets).
   */
  subtitleFromShots?: boolean;
  burnSubtitles?: boolean;
  /** What to do when a shot's voice clip is longer than its planned duration. */
  audioOverflow?: AudioOverflowMode;
  /** Normalize final mix loudness to -16 LUFS (default true). */
  normalizeLoudness?: boolean;
  signal?: AbortSignal;
}

export interface EpisodeExportResult {
  outputPath: string;
  width: number;
  height: number;
  durationSec: number;
  shotCount: number;
  fps: number;
  subtitleMode?: 'burned' | 'soft' | 'none';
  bgmMixed?: boolean;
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

function abortError(): Error {
  const error = new Error('导出已取消');
  error.name = 'AbortError';
  return error;
}

function isAbortSignalError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      ((error as { name?: string }).name === 'AbortError' ||
        /AbortError|aborted/i.test(String((error as { message?: string }).message ?? ''))),
  );
}

function runCommand(
  command: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ExecResult> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8',
        ...(signal ? { signal } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          if (signal?.aborted || isAbortSignalError(error)) {
            reject(abortError());
            return;
          }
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

async function runFfmpeg(args: string[], timeoutMs = 180000, signal?: AbortSignal): Promise<void> {
  await runCommand('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], timeoutMs, signal);
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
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

export async function probeAudioDuration(filePath: string, signal?: AbortSignal): Promise<number> {
  try {
    const { stdout } = await runCommand(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=duration,codec_type',
        '-of',
        'json',
        filePath,
      ],
      15000,
      signal,
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ duration?: string; codec_type?: string }>;
    };
    const audio = parsed.streams?.find((s) => s.codec_type === 'audio');
    const duration = Number(audio?.duration ?? parsed.format?.duration ?? 0);
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  } catch (error) {
    if (isAbortSignalError(error)) throw error;
    return 0;
  }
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
  const resolution = options.resolution ?? '1080p';
  const fps = options.fps ?? getExportFps(resolution);
  const { width, height } = getExportDimensions(options.aspectRatio, resolution);
  const totalFrames = Math.max(1, Math.round(options.durationSec * fps));
  const effectiveDur = totalFrames / fps;
  const { z, x, y } = buildZoompanExpression(options.cameraMove, totalFrames);
  const oversampleW = width * 2;
  const oversampleH = height * 2;
  const vfParts = [
    `scale=${oversampleW}:${oversampleH}:force_original_aspect_ratio=increase:flags=lanczos`,
    `crop=${oversampleW}:${oversampleH}`,
    `zoompan=z='${z}':x='${x}':y='${y}':d=${totalFrames}:s=${width}x${height}:fps=${fps}`,
  ];
  // Unconditional fade in/out used to wash every shot to black. Only apply
  // fades when the shot explicitly requests a fade transition.
  if (options.transition === 'fade') {
    const fadeDur = Math.min(0.22, effectiveDur / 4);
    const fadeOutStart = Math.max(0, effectiveDur - fadeDur);
    vfParts.push(
      `fade=t=in:st=0:d=${fadeDur.toFixed(3)}`,
      `fade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeDur.toFixed(3)}`,
    );
  }
  vfParts.push('format=yuv420p');
  const vf = vfParts.join(',');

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
    String(fps),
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
  await runFfmpeg(['-y', ...args], 120000, options.signal);
  if (!existsSync(options.outputPath)) {
    throw new Error('ffmpeg finished without producing a shot video file');
  }
  const info = await stat(options.outputPath);
  if (info.size < 500) {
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
      resolution: options.resolution,
      fps: options.fps,
      transition: options.transition,
      signal: options.signal,
    });
    return await readFile(outputPath);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/* -------------------------------------------------------------------------- */
/* Last-frame extraction                                                       */
/* -------------------------------------------------------------------------- */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isValidPngBuffer(buffer: Buffer): boolean {
  return buffer.length > PNG_SIGNATURE.length && buffer.subarray(0, 8).equals(PNG_SIGNATURE);
}

/**
 * Extract the last frame of a video clip as a real PNG buffer.
 * Uses ffprobe to inspect the clip and `ffmpeg -sseof -0.15` to grab the final
 * decoded frame, falling back to the first frame when seeking fails.
 */
export async function extractLastFramePng(videoPath: string, signal?: AbortSignal): Promise<Buffer> {
  if (!existsSync(videoPath)) throw new Error('源视频文件不存在');
  assertNotAborted(signal);
  try {
    const info = await probeVideoFile(videoPath);
    if (!info.codec) throw new Error('无法识别视频编码');
  } catch (error) {
    if (isAbortSignalError(error) || signal?.aborted) throw error;
    // Non-fatal: ffmpeg can still try extracting without ffprobe metadata.
  }
  const dir = await mkdtemp(join(tmpdir(), 'dramamesh-lastframe-'));
  try {
    const seekOut = join(dir, 'last-seek.png');
    try {
      await runFfmpeg(
        [
          '-y',
          '-sseof',
          '-0.15',
          '-i',
          videoPath,
          '-an',
          '-update',
          '1',
          '-frames:v',
          '1',
          seekOut,
        ],
        30000,
        signal,
      );
      if (existsSync(seekOut)) {
        const buffer = await readFile(seekOut);
        if (isValidPngBuffer(buffer)) return buffer;
      }
    } catch (error) {
      if (isAbortSignalError(error) || signal?.aborted) throw error;
      console.warn('[ffmpeg-pipeline] last-frame seek extraction failed, trying first frame:', error);
    }
    const firstOut = join(dir, 'first.png');
    await runFfmpeg(
      ['-y', '-i', videoPath, '-an', '-update', '1', '-frames:v', '1', firstOut],
      30000,
      signal,
    );
    if (!existsSync(firstOut)) throw new Error('FFmpeg 未能抽取视频帧');
    const buffer = await readFile(firstOut);
    if (!isValidPngBuffer(buffer)) throw new Error('FFmpeg 抽取的帧不是有效 PNG');
    return buffer;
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
  fps: number,
  signal?: AbortSignal,
  trimStartSec?: number,
): Promise<void> {
  const vf = [
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`,
    `fps=${fps}`,
    `tpad=stop_mode=clone:stop_duration=${durationSec.toFixed(3)}`,
    `format=yuv420p`,
  ].join(',');
  const inputArgs: string[] = [];
  if (typeof trimStartSec === 'number' && Number.isFinite(trimStartSec) && trimStartSec > 0) {
    inputArgs.push('-ss', trimStartSec.toFixed(3));
  }
  inputArgs.push('-i', inputPath);
  await runFfmpeg(
    [
      '-y',
      ...inputArgs,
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
      String(fps),
      '-movflags',
      '+faststart',
      outputPath,
    ],
    120000,
    signal,
  );
  if (!existsSync(outputPath)) throw new Error('Normalization failed to produce clip');
}

async function applyLoudnessNormalization(
  inputPath: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    await runFfmpeg(
      [
        '-y',
        '-i',
        inputPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-c:v',
        'copy',
        '-af',
        'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      180000,
      signal,
    );
    if (!existsSync(outputPath)) return false;
    const info = await stat(outputPath);
    return info.size > 500;
  } catch (error) {
    if (isAbortSignalError(error) || signal?.aborted) throw error;
    console.warn('[ffmpeg-pipeline] loudnorm failed, keeping unnormalized mix:', error);
    return false;
  }
}

async function muxClipWithAudio(
  videoPath: string,
  outputPath: string,
  durationSec: number,
  audioPath: string | null,
  signal?: AbortSignal,
): Promise<void> {
  if (audioPath && existsSync(audioPath)) {
    // 'extend' mode already lengthened durationSec to fit the audio, so trim
    // only far beyond that; 'trim' mode keeps the planned duration.
    const filter = `[1:a]aresample=44100,apad,atrim=0:${durationSec.toFixed(3)},asetpts=PTS-STARTPTS[a]`;
    await runFfmpeg(
      [
        '-y',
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
      signal,
    );
  } else {
    await runFfmpeg(
      [
        '-y',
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
      signal,
    );
  }
  if (!existsSync(outputPath)) throw new Error('Failed to mux audio into clip');
}

/* -------------------------------------------------------------------------- */
/* Transitions                                                                 */
/* -------------------------------------------------------------------------- */

const XFADE_TRANSITIONS: Record<string, string> = {
  dissolve: 'fade',
  wipe: 'wipeleft',
  whip_pan: 'slideleft',
  zoom: 'zoomin',
  fade: 'fadeblack',
};

export function mapShotTransitionToXfade(transition: string | undefined | null): string | null {
  if (!transition) return null;
  const key = transition.trim().toLowerCase();
  if (!key || key === 'cut' || key === 'match_cut') return null;
  return XFADE_TRANSITIONS[key] ?? null;
}

export function resolveBoundaryTransition(shots: Shot[], index: number): string | null {
  // The outgoing style of the previous shot wins; otherwise accept the
  // incoming shot's declared transition.
  const previous = mapShotTransitionToXfade(shots[index - 1]?.transition);
  if (previous) return previous;
  return mapShotTransitionToXfade(shots[index]?.transition);
}

export interface EpisodeTimelineSegment {
  startSec: number;
  durationSec: number;
}

/**
 * Compute the real timeline of rendered clips: xfade boundaries overlap by
 * `max(0.05, min(0.5, prev/3, next/3))` seconds, matching the assembly filter.
 */
export function computeEpisodeTimeline(
  durations: number[],
  transitions: Array<string | null>,
): EpisodeTimelineSegment[] {
  const segments: EpisodeTimelineSegment[] = [];
  let cursor = 0;
  for (let i = 0; i < durations.length; i += 1) {
    const duration = Math.max(0, durations[i] ?? 0);
    if (i > 0) {
      const prevDur = Math.max(0, durations[i - 1] ?? 0);
      const boundary = transitions[i - 1] ?? null;
      if (boundary) {
        const xfadeDur = Math.max(0.05, Math.min(0.5, prevDur / 3, duration / 3));
        cursor = Math.max(0, cursor - xfadeDur);
      }
    }
    segments.push({ startSec: cursor, durationSec: duration });
    cursor += duration;
  }
  return segments;
}

export function buildEpisodeTimeline(durations: number[], shots: Shot[]): EpisodeTimelineSegment[] {
  const transitions = durations.slice(1).map((_, idx) => resolveBoundaryTransition(shots, idx + 1));
  return computeEpisodeTimeline(durations, transitions);
}

export interface SubtitleSegment {
  dialogue: string;
  startSec: number;
  durationSec: number;
}

/** Build an SRT from dialogue segments placed on the real clip timeline. */
export function buildTimelineSrt(segments: SubtitleSegment[]): string {
  const blocks: string[] = [];
  let index = 1;
  for (const segment of segments) {
    const lines = (segment.dialogue ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const duration = Math.max(0.05, segment.durationSec);
    if (lines.length === 0) continue;
    const perLine = duration / lines.length;
    lines.forEach((line, i) => {
      const start = Math.max(0, segment.startSec) + i * perLine;
      const end = start + perLine;
      blocks.push(
        `${index}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${line}\n`,
      );
      index += 1;
    });
  }
  return blocks.join('\n');
}

async function assembleByConcatDemuxer(
  clips: string[],
  workDir: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<void> {
  const listPath = join(workDir, 'concat.txt');
  const listContent = clips
    .map((clip) => `file '${clip.replace(/'/g, "'\\''")}'`)
    .join('\n');
  await writeFile(listPath, listContent, 'utf8');
  await runFfmpeg(
    [
      '-y',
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
    signal,
  );
}

export interface TransitionFilterGraph {
  filter: string;
  videoLabel: string;
  audioLabel: string;
  timelineSec: number;
}

/** Build the concat/xfade filtergraph shared by mixed transition timelines. */
export function buildTransitionFilterGraph(
  clipCount: number,
  durations: number[],
  transitions: Array<string | null>,
  fps: number,
): TransitionFilterGraph {
  const filterParts: string[] = [];
  // Normalize every input stream to the same timebase and constant frame rate
  // so concat and xfade can be freely mixed on one timeline.
  for (let i = 0; i < clipCount; i += 1) {
    filterParts.push(`[${i}:v]fps=${fps},settb=AVTB[v${i}n]`);
    filterParts.push(`[${i}:a]aresample=44100,asetpts=PTS-STARTPTS[a${i}n]`);
  }
  let vLabel = '[v0n]';
  let aLabel = '[a0n]';
  let timeline = durations[0] ?? 0;
  for (let i = 1; i < clipCount; i += 1) {
    const nextDur = durations[i] ?? 0;
    const prevDur = durations[i - 1] ?? 0;
    const xfade = transitions[i - 1] ?? null;
    if (!xfade) {
      filterParts.push(`${vLabel}[v${i}n]concat=n=2:v=1:a=0,settb=AVTB[v${i}]`);
      filterParts.push(`${aLabel}[a${i}n]concat=n=2:v=0:a=1[a${i}]`);
      timeline += nextDur;
    } else {
      const maxDur = Math.min(0.5, prevDur / 3, nextDur / 3);
      const xfadeDur = Math.max(0.05, maxDur);
      const offset = Math.max(0, timeline - xfadeDur);
      filterParts.push(
        `${vLabel}[v${i}n]xfade=transition=${xfade}:duration=${xfadeDur.toFixed(3)}:offset=${offset.toFixed(3)}[v${i}]`,
      );
      filterParts.push(
        `${aLabel}[a${i}n]acrossfade=d=${xfadeDur.toFixed(3)}:c1=tri:c2=tri[a${i}]`,
      );
      timeline = timeline + nextDur - xfadeDur;
    }
    vLabel = `[v${i}]`;
    aLabel = `[a${i}]`;
  }
  return {
    filter: filterParts.join(';'),
    videoLabel: vLabel,
    audioLabel: aLabel,
    timelineSec: timeline,
  };
}

export async function assembleClipsWithTransition(
  clips: string[],
  durations: number[],
  shots: Shot[],
  outputPath: string,
  fps: number,
  signal?: AbortSignal,
): Promise<{ durationSec: number; usedTransition: boolean }> {
  const transitions: Array<string | null> = [];
  for (let i = 1; i < clips.length; i += 1) {
    transitions.push(resolveBoundaryTransition(shots, i));
  }
  const usedTransition = transitions.some((name) => name !== null);
  if (!usedTransition) {
    let total = 0;
    for (const d of durations) total += d;
    return { durationSec: total, usedTransition: false };
  }

  const graph = buildTransitionFilterGraph(clips.length, durations, transitions, fps);
  const vLabel = graph.videoLabel;
  const aLabel = graph.audioLabel;
  const timeline = graph.timelineSec;
  const args: string[] = ['-y'];
  for (const clip of clips) args.push('-i', clip);
  args.push(
    '-filter_complex',
    graph.filter,
    '-map',
    vLabel,
    '-map',
    aLabel,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ar',
    '44100',
    '-ac',
    '2',
    '-t',
    Math.max(0.1, timeline).toFixed(3),
    '-movflags',
    '+faststart',
    outputPath,
  );
  await runFfmpeg(args, 240000, signal);
  return { durationSec: timeline, usedTransition: true };
}

/* -------------------------------------------------------------------------- */
/* BGM mixing                                                                  */
/* -------------------------------------------------------------------------- */

async function mixBgmIntoVideo(
  inputPath: string,
  outputPath: string,
  bgmPath: string,
  totalDuration: number,
  bgmVolume: number,
  ducking: boolean,
  signal?: AbortSignal,
): Promise<boolean> {
  const volume = Math.max(0, Math.min(1, bgmVolume));
  const fadeDur = Math.min(1.5, Math.max(0.1, totalDuration / 3));
  const fadeStart = Math.max(0, totalDuration - fadeDur);
  const bgmChain = `[1:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${volume.toFixed(3)},atrim=0:${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeDur.toFixed(3)}[bgmraw]`;
  const buildFilter = (duck: boolean): string => {
    if (duck) {
      return [
        bgmChain,
        `[bgmraw][0:a]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=350[bgmduck]`,
        `[0:a][bgmduck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
      ].join(';');
    }
    return [
      bgmChain,
      `[0:a][bgmraw]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
    ].join(';');
  };
  const attempt = async (duck: boolean): Promise<void> => {
    await runFfmpeg(
      [
        '-y',
        '-i',
        inputPath,
        '-stream_loop',
        '-1',
        '-i',
        bgmPath,
        '-filter_complex',
        buildFilter(duck),
        '-map',
        '0:v:0',
        '-map',
        '[aout]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-t',
        totalDuration.toFixed(3),
        '-movflags',
        '+faststart',
        outputPath,
      ],
      180000,
      signal,
    );
  };
  try {
    await attempt(ducking);
    if (existsSync(outputPath)) return true;
  } catch (error) {
    assertNotAborted(signal);
    if (ducking) {
      console.warn('[ffmpeg-pipeline] BGM ducking failed, retrying with flat mix:', error);
      try {
        await attempt(false);
        if (existsSync(outputPath)) return true;
      } catch (retryError) {
        assertNotAborted(signal);
        console.warn('[ffmpeg-pipeline] BGM mixing failed, continuing without BGM:', retryError);
      }
    } else {
      console.warn('[ffmpeg-pipeline] BGM mixing failed, continuing without BGM:', error);
    }
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Subtitles                                                                   */
/* -------------------------------------------------------------------------- */

let subtitlesFilterCache: boolean | null = null;

export async function supportsSubtitlesFilter(): Promise<boolean> {
  if (subtitlesFilterCache !== null) return subtitlesFilterCache;
  try {
    const { stdout } = await runCommand('ffmpeg', ['-hide_banner', '-filters'], 8000);
    subtitlesFilterCache = /(^|\s)subtitles(\s|$)/m.test(stdout);
  } catch {
    subtitlesFilterCache = false;
  }
  return subtitlesFilterCache;
}

export function pickSubtitleFont(): string {
  const candidates: Array<{ font: string; paths: string[] }> = [
    {
      font: 'PingFang SC',
      paths: ['/System/Library/Fonts/PingFang.ttc', '/System/Library/Fonts/PingFang SC.ttc'],
    },
    {
      font: 'STHeiti',
      paths: ['/System/Library/Fonts/STHeiti Medium.ttc', '/System/Library/Fonts/STHeiti Light.ttc'],
    },
    {
      font: 'Hiragino Sans GB',
      paths: ['/System/Library/Fonts/Hiragino Sans GB.ttc'],
    },
    {
      font: 'Noto Sans CJK SC',
      paths: [
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
      ],
    },
    {
      font: 'WenQuanYi Zen Hei',
      paths: ['/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'],
    },
    {
      font: 'DejaVu Sans',
      paths: ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'],
    },
  ];
  for (const candidate of candidates) {
    if (candidate.paths.some((p) => existsSync(p))) return candidate.font;
  }
  return process.platform === 'linux' ? 'DejaVu Sans' : 'PingFang SC';
}

function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/,/g, '\\,');
}

async function applySubtitles(
  inputPath: string,
  outputPath: string,
  subtitlePath: string,
  signal?: AbortSignal,
): Promise<'burned' | 'soft' | 'none'> {
  if (!existsSync(subtitlePath)) return 'none';
  const hasFilter = await supportsSubtitlesFilter();
  if (hasFilter) {
    const font = pickSubtitleFont();
    const style = [
      `FontName=${font}`,
      'FontSize=20',
      'PrimaryColour=&H00FFFFFF',
      'OutlineColour=&H00000000',
      'BackColour=&H80000000',
      'BorderStyle=4',
      'Outline=2',
      'Shadow=0',
      'Alignment=2',
      'MarginV=60',
    ].join(',');
    const filter = `subtitles=filename='${escapeFilterPath(subtitlePath)}':force_style='${style}'`;
    try {
      await runFfmpeg(
        [
          '-y',
          '-i',
          inputPath,
          '-vf',
          filter,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'copy',
          '-movflags',
          '+faststart',
          outputPath,
        ],
        240000,
        signal,
      );
      if (existsSync(outputPath)) return 'burned';
    } catch (error) {
      assertNotAborted(signal);
      console.warn('[ffmpeg-pipeline] subtitle burn-in failed, falling back to soft track:', error);
    }
  }
  // Graceful degradation: mux the SRT as a mov_text soft subtitle track.
  try {
    await runFfmpeg(
      [
        '-y',
        '-i',
        inputPath,
        '-i',
        subtitlePath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-map',
        '1:0',
        '-c',
        'copy',
        '-c:s',
        'mov_text',
        '-metadata:s:s:0',
        'language=chi',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      120000,
      signal,
    );
    if (existsSync(outputPath)) return 'soft';
  } catch (error) {
    assertNotAborted(signal);
    console.warn('[ffmpeg-pipeline] soft subtitle muxing failed, continuing without subtitles:', error);
  }
  return 'none';
}

/* -------------------------------------------------------------------------- */
/* Full episode export                                                         */
/* -------------------------------------------------------------------------- */

/** Planned clip duration after applying trimStartSec/trimEndSec. */
export function computePlannedShotDuration(shot: Shot): number {
  const planned = Math.min(120, Math.max(0.5, shot.durationSec || 3));
  const trimStart =
    typeof shot.trimStartSec === 'number' && Number.isFinite(shot.trimStartSec) && shot.trimStartSec > 0
      ? shot.trimStartSec
      : 0;
  const trimEnd =
    typeof shot.trimEndSec === 'number' && Number.isFinite(shot.trimEndSec)
      ? shot.trimEndSec
      : undefined;
  const durationSec =
    trimEnd !== undefined && trimEnd > trimStart ? Math.min(planned, trimEnd - trimStart) : planned;
  return Math.max(0.2, durationSec);
}

/** Effective clip duration after voice overflow handling ('extend' lengthens the shot). */
export function computeEffectiveShotDuration(
  plannedDurationSec: number,
  audioDurationSec: number,
  audioOverflow: AudioOverflowMode,
): number {
  if (
    audioOverflow === 'extend' &&
    Number.isFinite(audioDurationSec) &&
    audioDurationSec > plannedDurationSec
  ) {
    return Math.min(120, Math.ceil((audioDurationSec + 0.25) * 10) / 10);
  }
  return plannedDurationSec;
}

export async function renderEpisodeMp4(options: EpisodeExportOptions): Promise<EpisodeExportResult> {
  const { project, shots, outputPath, signal } = options;
  const report = (progress: number, stage: string): void => {
    try {
      options.onProgress?.(Math.max(0, Math.min(1, progress)), stage);
    } catch {
      // Progress listener errors must not abort rendering.
    }
  };

  const resolution: ExportResolution = options.resolution === '720p' ? '720p' : '1080p';
  const fps = options.fps ?? getExportFps(resolution);
  const { width, height } = getExportDimensions(project.aspectRatio, resolution);
  const audioOverflow: AudioOverflowMode = options.audioOverflow === 'trim' ? 'trim' : 'extend';
  const burnSubtitles = options.burnSubtitles !== false;
  const includeBgm = options.includeBgm !== false;
  const bgmDucking = options.bgmDucking !== false;
  const bgmVolume = typeof options.bgmVolume === 'number' ? options.bgmVolume : 0.2;
  const normalizeLoudness = options.normalizeLoudness !== false;

  const workDir = await mkdtemp(join(tmpdir(), 'dramamesh-export-'));
  const clips: string[] = [];
  const clipDurations: number[] = [];
  const unitShots: Shot[] = [];
  let totalDuration = 0;
  let subtitleMode: EpisodeExportResult['subtitleMode'] = 'none';
  let bgmMixed = false;

  try {
    assertNotAborted(signal);
    report(0.02, '准备分镜与素材');

    interface ExportUnit {
      shot: Shot | null;
      durationSec: number;
      cameraMove: CameraMove;
    }
    const units: ExportUnit[] = shots.map((shot) => ({
      shot,
      durationSec: computePlannedShotDuration(shot),
      cameraMove: shot.cameraMove,
    }));
    if (units.length === 0) {
      if (!options.renderTitleCard) {
        throw new Error('镜头列表为空，且未提供片头生成器');
      }
      units.push({ shot: null, durationSec: 4, cameraMove: 'push_in' });
    }

    const shotsPhaseEnd = 0.84;
    const prepareEnd = 0.05;
    const perShotSpan = (shotsPhaseEnd - prepareEnd) / units.length;

    for (let i = 0; i < units.length; i += 1) {
      assertNotAborted(signal);
      const unit = units[i]!;
      const index = i + 1;
      const videoSpan = perShotSpan * 0.75;
      const videoStart = prepareEnd + perShotSpan * i;
      report(videoStart, `渲染镜头 ${index}/${units.length}`);

      // Prepare audio first so 'extend' mode can lengthen the shot before the
      // video clip is rendered.
      const audioStart = videoStart + videoSpan;
      let audioPath: string | null = null;
      let effectiveDuration = unit.durationSec;
      if (unit.shot && options.ensureAudio) {
        report(audioStart, `混入配音轨 ${index}/${units.length}`);
        try {
          audioPath = await options.ensureAudio(unit.shot, workDir);
        } catch (error) {
          if (isAbortSignalError(error) || signal?.aborted) throw error;
          console.warn('[ffmpeg-pipeline] audio preparation failed, using silent track:', error);
          audioPath = null;
        }
        if (audioPath && existsSync(audioPath)) {
          const audioDuration = await probeAudioDuration(audioPath, signal);
          effectiveDuration = computeEffectiveShotDuration(
            unit.durationSec,
            audioDuration,
            audioOverflow,
          );
        }
      }
      assertNotAborted(signal);

      const rawVideoPath = join(workDir, `clip-${i}.mp4`);
      let videoReady = false;

      if (unit.shot) {
        const existing = options.resolveExistingVideo?.(unit.shot) ?? null;
        if (existing && existsSync(existing)) {
          try {
            await normalizeVideoToClipFile(
              existing,
              rawVideoPath,
              width,
              height,
              effectiveDuration,
              fps,
              signal,
              unit.shot.trimStartSec,
            );
            videoReady = existsSync(rawVideoPath) && (await stat(rawVideoPath)).size > 500;
          } catch (error) {
            if (isAbortSignalError(error) || signal?.aborted) throw error;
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
            durationSec: effectiveDuration,
            aspectRatio: project.aspectRatio,
            cameraMove: unit.cameraMove,
            resolution,
            fps,
            // In episode assembly, boundary transitions are handled by xfade;
            // only apply the in-shot fade for standalone single-clip exports.
            transition: units.length === 1 ? unit.shot.transition : undefined,
            signal,
          });
        } else {
          if (!options.renderTitleCard) throw new Error('无法渲染空白集片头');
          const titlePath = await options.renderTitleCard(workDir);
          await renderShotVideoToFile({
            framePath: titlePath,
            outputPath: rawVideoPath,
            durationSec: effectiveDuration,
            aspectRatio: project.aspectRatio,
            cameraMove: unit.cameraMove,
            resolution,
            fps,
            signal,
          });
        }
      }

      const avPath = join(workDir, `clip-av-${i}.mp4`);
      await muxClipWithAudio(rawVideoPath, avPath, effectiveDuration, audioPath, signal);
      clips.push(avPath);
      clipDurations.push(effectiveDuration);
      if (unit.shot) unitShots.push(unit.shot);
      else unitShots.push({ transition: 'cut' } as Shot);
      totalDuration += effectiveDuration;
    }

    assertNotAborted(signal);
    report(0.86, '拼接整集 H.264 成片');
    const assembledPath = join(workDir, 'assembled.mp4');
    let assembledDuration = totalDuration;
    let usedTransitions = false;
    if (clips.length === 1) {
      await copyFile(clips[0]!, assembledPath);
    } else {
      try {
        const result = await assembleClipsWithTransition(
          clips,
          clipDurations,
          unitShots,
          assembledPath,
          fps,
          signal,
        );
        usedTransitions = result.usedTransition;
        if (usedTransitions) assembledDuration = result.durationSec;
        if (!usedTransitions) {
          await assembleByConcatDemuxer(clips, workDir, assembledPath, signal);
        }
      } catch (error) {
        assertNotAborted(signal);
        console.warn('[ffmpeg-pipeline] transition assembly failed, falling back to concat copy:', error);
        await assembleByConcatDemuxer(clips, workDir, assembledPath, signal);
        assembledDuration = totalDuration;
        usedTransitions = false;
      }
      if (!existsSync(assembledPath)) {
        await assembleByConcatDemuxer(clips, workDir, assembledPath, signal);
        assembledDuration = totalDuration;
        usedTransitions = false;
      }
    }
    const timelineTransitions = unitShots
      .slice(1)
      .map((_, idx) => (usedTransitions ? resolveBoundaryTransition(unitShots, idx + 1) : null));
    const timeline = computeEpisodeTimeline(clipDurations, timelineTransitions);
    if (timeline.length > 0) {
      const lastSegment = timeline[timeline.length - 1]!;
      totalDuration = lastSegment.startSec + lastSegment.durationSec;
    } else {
      totalDuration = assembledDuration;
    }

    let currentPath = assembledPath;

    // Background music mix + optional sidechain ducking.
    if (
      includeBgm &&
      bgmVolume > 0 &&
      options.bgmPath &&
      existsSync(options.bgmPath)
    ) {
      assertNotAborted(signal);
      report(0.9, '混入背景音乐');
      const bgmOut = join(workDir, 'with-bgm.mp4');
      const ok = await mixBgmIntoVideo(
        currentPath,
        bgmOut,
        options.bgmPath,
        totalDuration,
        bgmVolume,
        bgmDucking,
        signal,
      );
      if (ok) {
        currentPath = bgmOut;
        bgmMixed = true;
      }
    }

    // Loudness normalization (-16 LUFS) on the final mixed audio track.
    if (normalizeLoudness) {
      assertNotAborted(signal);
      report(0.92, '统一音频响度 (-16 LUFS)');
      const loudnessOut = join(workDir, 'loudnorm.mp4');
      const ok = await applyLoudnessNormalization(currentPath, loudnessOut, signal);
      if (ok) currentPath = loudnessOut;
    }

    // Subtitles burn-in with graceful soft-subtitle fallback.
    if (burnSubtitles) {
      assertNotAborted(signal);
      let subtitlePath: string | null = null;
      if (options.subtitleContent && options.subtitleContent.trim().length > 0) {
        subtitlePath = join(workDir, 'subtitles.srt');
        await writeFile(subtitlePath, options.subtitleContent, 'utf8');
      } else if (options.subtitlePath && existsSync(options.subtitlePath)) {
        subtitlePath = options.subtitlePath;
      } else if (options.subtitleFromShots) {
        const srt = buildTimelineSrt(
          units.map((unit, i) => ({
            dialogue: unit.shot?.dialogue ?? '',
            startSec: timeline[i]?.startSec ?? 0,
            durationSec: timeline[i]?.durationSec ?? unit.durationSec,
          })),
        );
        if (srt.trim().length > 0) {
          subtitlePath = join(workDir, 'subtitles.srt');
          await writeFile(subtitlePath, srt, 'utf8');
        }
      }
      if (subtitlePath) {
        report(0.94, '烧录字幕');
        const subOut = join(workDir, 'with-subtitles.mp4');
        const mode = await applySubtitles(currentPath, subOut, subtitlePath, signal);
        if (mode === 'burned') {
          currentPath = subOut;
          subtitleMode = 'burned';
        } else if (mode === 'soft') {
          currentPath = subOut;
          subtitleMode = 'soft';
          report(0.96, '当前 FFmpeg 缺少 libass，字幕已封装为软字幕轨');
        }
      }
    }

    if (currentPath !== outputPath) {
      try {
        await copyFile(currentPath, outputPath);
      } catch {
        // Cross-device fallback.
        const data = await readFile(currentPath);
        await writeFile(outputPath, data);
      }
    }
    if (!existsSync(outputPath)) {
      throw new Error('FFmpeg 拼接后未发现输出成片');
    }
    const outputInfo = await stat(outputPath);
    if (outputInfo.size < 1000) {
      throw new Error('FFmpeg 输出的成片文件为空');
    }
    report(1, '成片导出完成');
    return {
      outputPath,
      width,
      height,
      durationSec: Math.round(totalDuration * 100) / 100,
      shotCount: shots.length,
      fps,
      subtitleMode,
      bgmMixed,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Build a tiny silent test clip helper if needed by health checks. */
export function formatDurationLabel(seconds: number): string {
  return `${seconds.toFixed(1)}s`;
}
