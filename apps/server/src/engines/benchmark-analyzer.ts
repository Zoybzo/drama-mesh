import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  BenchmarkAnalysisReport,
  BenchmarkPacingTag,
  BenchmarkShotSegment,
} from '@drama-mesh/shared';
import { newId, nowIso } from '../lib/common.js';

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 16 * 1024 * 1024;
const FFPROBE_TIMEOUT_MS = 30_000;
const FFMPEG_TIMEOUT_MS = 120_000;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parseFrameRate(value: unknown): number {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const trimmed = value.trim();
  if (trimmed.includes('/')) {
    const [numRaw, denRaw] = trimmed.split('/');
    const num = Number(numRaw);
    const den = Number(denRaw);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return round2(num / den);
    return 0;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? round2(num) : 0;
}

interface ProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}

async function probeVideo(filePath: string): Promise<ProbeInfo> {
  let stdout: string;
  try {
    const result = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { maxBuffer: MAX_BUFFER, timeout: FFPROBE_TIMEOUT_MS },
    );
    stdout = result.stdout;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`ffprobe 无法读取视频信息：${message.slice(0, 200)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('ffprobe 输出无法解析为 JSON');
  }
  const root = (parsed ?? {}) as {
    format?: { duration?: unknown };
    streams?: Array<Record<string, unknown>>;
  };
  const streams = Array.isArray(root.streams) ? root.streams : [];
  const video = streams.find((stream) => stream.codec_type === 'video');
  if (!video) throw new Error('未在文件中检测到视频流');
  const width = Number(video.width) || 0;
  const height = Number(video.height) || 0;
  const fps = parseFrameRate(video.r_frame_rate) || parseFrameRate(video.avg_frame_rate);
  const formatDuration = Number(root.format?.duration);
  const streamDuration = Number(video.duration);
  const durationSec = Number.isFinite(formatDuration) && formatDuration > 0
    ? formatDuration
    : Number.isFinite(streamDuration) && streamDuration > 0
      ? streamDuration
      : 0;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('无法读取视频时长');
  }
  return {
    durationSec: round2(durationSec),
    width: Math.max(0, Math.round(width)),
    height: Math.max(0, Math.round(height)),
    fps,
  };
}

function parseShowinfoCuts(stderr: string, durationSec: number): number[] {
  const rawTimes: number[] = [];
  const pattern = /pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(stderr)) !== null) {
    const time = Number(match[1]);
    if (!Number.isFinite(time)) continue;
    if (time <= 0.05) continue;
    if (time >= durationSec - 0.08) continue;
    rawTimes.push(time);
  }
  rawTimes.sort((a, b) => a - b);
  const cuts: number[] = [];
  for (const time of rawTimes) {
    const previous = cuts[cuts.length - 1];
    if (previous !== undefined && time - previous < 0.25) continue;
    cuts.push(round2(time));
  }
  return cuts;
}

async function detectSceneCuts(filePath: string, durationSec: number, threshold: number): Promise<number[]> {
  const filter = `select='gt(scene,${threshold})',showinfo`;
  try {
    const result = await execFileAsync(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostats',
        '-i',
        filePath,
        '-an',
        '-filter:v',
        filter,
        '-f',
        'null',
        '-',
      ],
      { maxBuffer: MAX_BUFFER, timeout: FFMPEG_TIMEOUT_MS },
    );
    return parseShowinfoCuts(result.stderr ?? '', durationSec);
  } catch (error) {
    const details = error as { stderr?: string; message?: string };
    const stderr = typeof details.stderr === 'string' ? details.stderr : '';
    if (stderr.includes('pts_time:')) {
      return parseShowinfoCuts(stderr, durationSec);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`ffmpeg 镜头切点分析失败：${message.slice(0, 200)}`);
  }
}

function uniformFallbackCuts(durationSec: number): number[] {
  const count = Math.max(1, Math.ceil(durationSec / 3));
  if (count <= 1) return [];
  const cuts: number[] = [];
  for (let index = 1; index < count; index += 1) {
    cuts.push(round2((durationSec * index) / count));
  }
  return cuts;
}

function pacingTagForDuration(durationSec: number): BenchmarkPacingTag {
  if (durationSec < 2.5) return 'fast';
  if (durationSec <= 5) return 'medium';
  return 'slow';
}

function buildSegments(durationSec: number, cuts: number[]): BenchmarkShotSegment[] {
  const validCuts = cuts
    .filter((cut) => Number.isFinite(cut) && cut > 0.05 && cut < durationSec - 0.08)
    .sort((a, b) => a - b);
  const boundaries = [0, ...validCuts, durationSec];
  const segments: BenchmarkShotSegment[] = [];
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const startRaw = boundaries[index] ?? 0;
    const endRaw = boundaries[index + 1] ?? durationSec;
    const startSec = round2(startRaw);
    const endSec = index === boundaries.length - 2 ? round2(durationSec) : round2(endRaw);
    const segmentDuration = round2(Math.max(0, endSec - startSec));
    if (segmentDuration <= 0) continue;
    segments.push({
      index: segments.length,
      startSec,
      endSec,
      durationSec: segmentDuration,
      pacingTag: pacingTagForDuration(segmentDuration),
    });
  }
  return segments;
}

export interface BenchmarkEpisodeShotLike {
  durationSec: number;
}

function buildComparison(
  report: Omit<BenchmarkAnalysisReport, 'comparison'>,
  compareEpisodeShots: BenchmarkEpisodeShotLike[],
): NonNullable<BenchmarkAnalysisReport['comparison']> {
  const currentShotCount = compareEpisodeShots.length;
  const currentAvg =
    currentShotCount > 0
      ? round2(
          compareEpisodeShots.reduce((sum, shot) => sum + (Number(shot.durationSec) || 0), 0) /
            currentShotCount,
        )
      : 0;
  const gapNotes: string[] = [];
  const benchFastRatio = report.pacingDistribution.fast / Math.max(1, report.shotCount);
  const benchSlowRatio = report.pacingDistribution.slow / Math.max(1, report.shotCount);

  if (currentShotCount === 0) {
    gapNotes.push(
      `当前关联剧集尚未创建分镜镜头，建议参考对标视频的 ${report.shotCount} 个镜头、平均镜长 ${report.avgShotDurationSec}s 与黄金前 3 秒 ${report.opening3sCuts} 次切镜建立分镜表。`,
    );
    return { currentShotCount, currentAvgShotDurationSec: currentAvg, gapNotes };
  }

  if (currentShotCount < report.shotCount * 0.8) {
    gapNotes.push(
      `当前剧集共 ${currentShotCount} 个镜头，少于对标视频的 ${report.shotCount} 个，建议增加切镜密度（还差约 ${report.shotCount - currentShotCount} 个镜头）。`,
    );
  } else if (currentShotCount > report.shotCount * 1.3) {
    gapNotes.push(
      `当前剧集共 ${currentShotCount} 个镜头，多于对标视频的 ${report.shotCount} 个，建议合并信息重复的镜头，避免切镜过碎。`,
    );
  }

  const avgGap = currentAvg - report.avgShotDurationSec;
  if (avgGap > 0.4) {
    gapNotes.push(
      `当前平均镜长 ${currentAvg}s，长于对标视频的 ${report.avgShotDurationSec}s（+${round2(avgGap)}s），建议压缩单镜时长、把多数镜头控制在 2.5–5s 内以加快节奏。`,
    );
  } else if (avgGap < -0.8) {
    gapNotes.push(
      `当前平均镜长 ${currentAvg}s，短于对标视频的 ${report.avgShotDurationSec}s，可适当保留情绪停顿镜头，避免节奏过于碎片化。`,
    );
  }

  const currentFastCount = compareEpisodeShots.filter((shot) => shot.durationSec < 2.5).length;
  const currentFastRatio = currentFastCount / currentShotCount;
  if (benchFastRatio >= 0.4 && currentFastRatio + 0.15 < benchFastRatio) {
    gapNotes.push(
      `对标视频快节奏镜头（<2.5s）占比 ${Math.round(benchFastRatio * 100)}%（${report.pacingDistribution.fast} 个），当前仅 ${Math.round(currentFastRatio * 100)}%，建议把更多镜头压到 2.5s 以内。`,
    );
  }

  let elapsed = 0;
  let currentOpeningCuts = 0;
  for (let index = 0; index < compareEpisodeShots.length; index += 1) {
    if (index > 0 && elapsed <= 3.05) currentOpeningCuts += 1;
    elapsed += compareEpisodeShots[index]?.durationSec ?? 0;
  }
  if (report.opening3sCuts >= 2 && currentOpeningCuts < report.opening3sCuts) {
    gapNotes.push(
      `对标视频黄金前 3 秒切镜 ${report.opening3sCuts} 次，当前约 ${currentOpeningCuts} 次，建议前 3 秒至少安排 ${report.opening3sCuts} 次切镜并前置反转钩子。`,
    );
  } else if (report.opening3sCuts >= 1 && currentOpeningCuts === 0) {
    gapNotes.push(
      `对标视频黄金前 3 秒切镜 ${report.opening3sCuts} 次，当前开场前 3 秒尚未切镜，建议前 3 秒内安排一次切镜或钩子反转。`,
    );
  }

  const currentSlowCount = compareEpisodeShots.filter((shot) => shot.durationSec > 5).length;
  if (benchSlowRatio === 0 && currentSlowCount > 0) {
    gapNotes.push(
      `对标视频没有超过 5s 的慢节奏长镜头，当前有 ${currentSlowCount} 个，建议压缩或拆分为更短镜头。`,
    );
  }

  if (gapNotes.length === 0) {
    gapNotes.push('当前剧集镜头数与平均镜长已接近对标视频，建议继续保持并在开场钩子与节奏分布上精修。');
  }
  return { currentShotCount, currentAvgShotDurationSec: currentAvg, gapNotes };
}

/**
 * Analyze an uploaded benchmark short-drama video with ffprobe + ffmpeg scene detection.
 * Uses `select='gt(scene,0.32)',showinfo`, with a lower-threshold and uniform fallback
 * for flat/static videos that produce no scene cuts.
 */
export async function analyzeBenchmarkVideo(
  filePath: string,
  filename: string,
  compareEpisodeShots?: BenchmarkEpisodeShotLike[],
): Promise<BenchmarkAnalysisReport> {
  const probe = await probeVideo(filePath);
  const durationSec = probe.durationSec;
  let cuts = await detectSceneCuts(filePath, durationSec, 0.32);
  if (cuts.length === 0) {
    cuts = await detectSceneCuts(filePath, durationSec, 0.15);
  }
  if (cuts.length === 0) {
    cuts = uniformFallbackCuts(durationSec);
  }
  const segments = buildSegments(durationSec, cuts);
  const shotCount = segments.length;
  const avgShotDurationSec =
    shotCount > 0 ? round2(segments.reduce((sum, segment) => sum + segment.durationSec, 0) / shotCount) : 0;
  const pacingDistribution = { fast: 0, medium: 0, slow: 0 };
  for (const segment of segments) {
    pacingDistribution[segment.pacingTag] += 1;
  }
  const opening3sCuts = cuts.filter((cut) => cut > 0.05 && cut <= 3.0001).length;
  const baseReport: Omit<BenchmarkAnalysisReport, 'comparison'> = {
    id: newId('bma'),
    filename: path.basename(filename || 'benchmark-video').slice(0, 180) || 'benchmark-video',
    durationSec,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    shotCount,
    avgShotDurationSec: round2(avgShotDurationSec),
    opening3sCuts,
    pacingDistribution,
    segments,
    analyzedAt: nowIso(),
  };
  const report: BenchmarkAnalysisReport = {
    ...baseReport,
    ...(compareEpisodeShots
      ? { comparison: buildComparison(baseReport, compareEpisodeShots) }
      : {}),
  };
  return report;
}
