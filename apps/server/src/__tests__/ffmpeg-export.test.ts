import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isValidWav, synthesizeSoftVoiceWav } from '../engines/audio-engine.js';
import { renderShotVideo, supportsSubtitlesFilter } from '../engines/ffmpeg-pipeline.js';
import {
  FRAME_DIMENSIONS,
  listVisualStyleKeys,
  renderShotFrame,
} from '../engines/visual-renderer.js';
import { api, actorHeaders, makeTestApp, pollUntil, sleep, type TestApp } from './helpers.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const VISUAL_STYLES = [
  'cyberpunk-neon-noir',
  'modern-urban-cinematic',
  'anime-cel-shaded',
  'chinese-ink-wuxia',
  'retro-hongkong-film',
  'dark-fantasy-concept',
];

interface PngInfo {
  buffer: Buffer;
  width: number;
  height: number;
}

function inspectPng(buffer: Buffer, label: string): PngInfo {
  expect(buffer.length, `${label} PNG should be larger than 5KB`).toBeGreaterThan(5 * 1024);
  expect(buffer.subarray(0, 8).equals(PNG_SIGNATURE), `${label} PNG magic`).toBe(true);
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  expect(width, `${label} width`).toBeGreaterThan(0);
  expect(height, `${label} height`).toBeGreaterThan(0);
  return { buffer, width, height };
}

function probeMedia(filePath: string): any {
  const result = spawnSync(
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
    { encoding: 'utf8', timeout: 30_000 },
  );
  expect(result.status, `ffprobe failed for ${filePath}: ${result.stderr}`).toBe(0);
  return JSON.parse(result.stdout);
}

function mediaFilePath(t: TestApp, url: string): string {
  expect(url.startsWith('/media/')).toBe(true);
  const filename = decodeURIComponent(url.slice('/media/'.length));
  return path.join(t.dataDir, 'media', filename);
}

describe('Visual renderer, audio synthesis and FFmpeg render/export pipeline', () => {
  let t: TestApp;
  let projectId: string;
  let episodeId: string;
  let bundle: any;
  let project: any;
  let shots: any[];
  let assets: any[];
  let primaryShot: any;
  let directorHeaders: Record<string, string>;

  const fetchMedia = async (url: string): Promise<{ buffer: Buffer; contentType: string }> => {
    const response = await fetch(`${t.baseUrl}${url}`);
    expect(response.status, `GET ${url}`).toBe(200);
    const buffer = Buffer.from(await response.arrayBuffer());
    return { buffer, contentType: response.headers.get('content-type') ?? '' };
  };

  beforeAll(async () => {
    t = await makeTestApp({ seed: true });
    directorHeaders = actorHeaders('总导演·林', 'director', '#F59E0B', 'ffmpeg-director');
    const projectsRes = await api<any>(t.baseUrl, 'GET', '/api/projects');
    const seed = projectsRes.body.projects.find((p: any) => p.title.includes('霓虹回响')) ?? projectsRes.body.projects[0];
    projectId = seed.id;
    bundle = (await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`)).body;
    project = bundle.project;
    episodeId = bundle.episodes[0].id;
    shots = bundle.shots
      .filter((shot: any) => shot.episodeId === episodeId)
      .sort((a: any, b: any) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
    assets = bundle.assets;
    primaryShot = shots.find((shot: any) => Boolean(shot.dialogue && shot.dialogue.trim())) ?? shots[0];
    expect(shots.length).toBeGreaterThanOrEqual(1);
  });

  afterAll(async () => {
    await t?.cleanup();
  });

  it('seeds real asset cards and shot first-frame PNGs on disk', async () => {
    expect(project.title).toContain('霓虹回响');
    expect(project.aspectRatio).toBe('9:16');
    expect(shots.length).toBeGreaterThanOrEqual(6);
    expect(assets.length).toBeGreaterThanOrEqual(8);
    expect(bundle.pins.length).toBeGreaterThan(0);

    for (const asset of assets) {
      expect(asset.referenceImageUrl, `asset ${asset.name} should have a reference card`).toBeTruthy();
      const filePath = mediaFilePath(t, asset.referenceImageUrl);
      expect(existsSync(filePath)).toBe(true);
      const buffer = readFileSync(filePath);
      inspectPng(buffer, `asset ${asset.name}`);
    }
    for (const shot of shots) {
      expect(shot.startFrameUrl, `shot ${shot.title} should have a seeded first frame`).toBeTruthy();
      const filePath = mediaFilePath(t, shot.startFrameUrl);
      expect(existsSync(filePath)).toBe(true);
      const info = inspectPng(readFileSync(filePath), `shot ${shot.title}`);
      expect({ width: info.width, height: info.height }).toEqual({ width: 540, height: 960 });
    }
  });

  it('rasterizes high-resolution PNG frames and asset cards with real Chinese fonts', async () => {
    // Shared style registry + dimension contract.
    expect(listVisualStyleKeys()).toEqual(expect.arrayContaining(VISUAL_STYLES));
    expect(FRAME_DIMENSIONS['9:16']).toEqual({ width: 540, height: 960 });
    expect(FRAME_DIMENSIONS['16:9']).toEqual({ width: 960, height: 540 });
    expect(FRAME_DIMENSIONS['3:4']).toEqual({ width: 600, height: 800 });

    // Start frame through the REST endpoint.
    const startRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${primaryShot.id}/generate-frame`,
      { headers: directorHeaders, body: { frame: 'start' } },
    );
    expect(startRes.status).toBe(200);
    expect(startRes.body.frame).toBe('start');
    expect(startRes.body.imageUrl).toMatch(/^\/media\/.+\.png$/);
    expect(startRes.body.shot.startFrameUrl).toBe(startRes.body.imageUrl);
    expect(startRes.body.shot.updatedBy).toBe('总导演·林');
    expect(startRes.body.compiledPrompt.fullPrompt.length).toBeGreaterThan(40);
    expect(typeof startRes.body.compiledPrompt.negativePrompt).toBe('string');
    expect(Array.isArray(startRes.body.compiledPrompt.continuityNotes)).toBe(true);
    expect(startRes.body.revision).toBeGreaterThan(project.revision);

    const startMedia = await fetchMedia(startRes.body.imageUrl);
    expect(startMedia.contentType).toContain('image/png');
    const startPng = inspectPng(startMedia.buffer, 'generated start frame');
    expect({ width: startPng.width, height: startPng.height }).toEqual({ width: 540, height: 960 });
    expect(readFileSync(mediaFilePath(t, startRes.body.imageUrl)).equals(startMedia.buffer)).toBe(true);

    // End frame through the REST endpoint.
    const endRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${primaryShot.id}/generate-frame`,
      { headers: directorHeaders, body: { frame: 'end' } },
    );
    expect(endRes.status).toBe(200);
    expect(endRes.body.frame).toBe('end');
    expect(endRes.body.shot.endFrameUrl).toBe(endRes.body.imageUrl);
    const endMedia = await fetchMedia(endRes.body.imageUrl);
    const endPng = inspectPng(endMedia.buffer, 'generated end frame');
    expect({ width: endPng.width, height: endPng.height }).toEqual({ width: 540, height: 960 });
    expect(endRes.body.revision).toBeGreaterThan(startRes.body.revision);

    // Asset character card through the REST endpoint.
    const character = assets.find((asset: any) => asset.type === 'character') ?? assets[0];
    const cardRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/assets/${character.id}/generate-image`,
      { headers: directorHeaders, body: {} },
    );
    expect(cardRes.status).toBe(200);
    expect(cardRes.body.imageUrl).toMatch(/^\/media\/.+\.png$/);
    expect(cardRes.body.asset.referenceImageUrl).toBe(cardRes.body.imageUrl);
    expect(cardRes.body.revision).toBeGreaterThan(endRes.body.revision);
    const cardBuffer = readFileSync(mediaFilePath(t, cardRes.body.imageUrl));
    inspectPng(cardBuffer, 'generated asset card');

    // A different visual style + 16:9 aspect ratio rendered directly via the renderer.
    const boundAssets = assets.filter((asset: any) => primaryShot.boundAssetIds.includes(asset.id));
    const wide = renderShotFrame({
      project: { ...project, aspectRatio: '16:9', visualStyle: 'chinese-ink-wuxia' } as any,
      shot: primaryShot,
      boundAssets,
      frame: 'start',
      scene: bundle.scenes.find((scene: any) => scene.id === primaryShot.sceneId) ?? null,
    });
    expect(wide.width).toBe(960);
    expect(wide.height).toBe(540);
    inspectPng(wide.buffer, '16:9 chinese-ink-wuxia frame');
    expect(wide.svg).toContain('CHINESE INK WUXIA');
  });

  it('renders a real playable H.264 camera-move shot video with ffmpeg', async () => {
    const res = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${primaryShot.id}/generate-video`,
      { headers: directorHeaders, body: {} },
    );
    expect(res.status).toBe(200);
    expect(res.body.videoUrl).toMatch(/^\/media\/.+\.mp4$/);
    expect(res.body.shot.videoUrl).toBe(res.body.videoUrl);
    expect(res.body.shot.updatedBy).toBe('总导演·林');
    expect(res.body.job).toMatchObject({
      projectId,
      episodeId,
      type: 'shot_video',
      status: 'completed',
      progress: 100,
      outputUrl: res.body.videoUrl,
    });
    expect(typeof res.body.job.id).toBe('string');

    const video = await fetchMedia(res.body.videoUrl);
    expect(video.contentType).toContain('video/mp4');
    expect(video.buffer.length).toBeGreaterThan(10 * 1024);
    expect(video.buffer.subarray(4, 8).toString('ascii')).toBe('ftyp');

    const filePath = mediaFilePath(t, res.body.videoUrl);
    expect(statSync(filePath).size).toBe(video.buffer.length);
    const probe = probeMedia(filePath);
    const videoStream = probe.streams.find((stream: any) => stream.codec_type === 'video');
    expect(videoStream).toBeTruthy();
    expect(videoStream.codec_name).toBe('h264');
    expect(videoStream.width).toBe(1080);
    expect(videoStream.height).toBe(1920);
    expect(Number(probe.format.duration)).toBeGreaterThan(0.4);
    expect(Number(probe.format.duration)).toBeLessThan(primaryShot.durationSec + 2);

    // Job state is readable and persisted via the jobs API.
    const jobRes = await api<any>(t.baseUrl, 'GET', `/api/jobs/${res.body.job.id}`);
    expect(jobRes.status).toBe(200);
    expect(jobRes.body.job).toMatchObject({
      id: res.body.job.id,
      status: 'completed',
      progress: 100,
      outputUrl: res.body.videoUrl,
    });
  });

  it('generates a real voice audio track (remote/say/local fallback)', async () => {
    const speechText = primaryShot.dialogue || '这是离线音轨合成测试。';
    if (!primaryShot.dialogue) {
      await api<any>(t.baseUrl, 'PATCH', `/api/shots/${primaryShot.id}`, {
        headers: directorHeaders,
        body: { dialogue: speechText },
      });
    }

    const res = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${primaryShot.id}/generate-audio`,
      { headers: directorHeaders, body: {} },
    );
    expect(res.status).toBe(200);
    expect(res.body.audioUrl).toMatch(/^\/media\/.+\.(mp3|wav)$/);
    expect(res.body.shot.audioUrl).toBe(res.body.audioUrl);
    expect(res.body.shot.updatedBy).toBe('总导演·林');

    const audio = await fetchMedia(res.body.audioUrl);
    expect(audio.buffer.length).toBeGreaterThan(1024);
    if (res.body.audioUrl.endsWith('.wav')) {
      expect(isValidWav(audio.buffer)).toBe(true);
    } else {
      const isId3 = audio.buffer.subarray(0, 3).toString('ascii') === 'ID3';
      const isFrameSync = audio.buffer[0] === 0xff && (audio.buffer[1] & 0xe0) === 0xe0;
      expect(isId3 || isFrameSync, 'MP3 header (ID3 or MPEG frame sync)').toBe(true);
    }

    const filePath = mediaFilePath(t, res.body.audioUrl);
    expect(statSync(filePath).size).toBe(audio.buffer.length);
    const probe = probeMedia(filePath);
    const audioStream = probe.streams.find((stream: any) => stream.codec_type === 'audio');
    expect(audioStream).toBeTruthy();
    expect(Number(probe.format.duration)).toBeGreaterThan(0.3);

    // Pure-Node fallback is always available and produces a valid PCM WAV.
    const fallback = synthesizeSoftVoiceWav('雨夜契约，记忆晶片。', { speakerName: '林晚', voiceProfile: '清冷少女音' });
    expect(fallback.durationSec).toBeGreaterThan(0.5);
    expect(isValidWav(fallback.buffer)).toBe(true);
    expect(fallback.buffer.length).toBeGreaterThan(8 * 1024);
  });

  it('exports the whole episode as a real H.264 MP4 with progress, audio and Range support', async () => {
    const startRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episodeId}/export/mp4`,
      { headers: directorHeaders, body: {} },
    );
    expect(startRes.status).toBe(202);
    const jobId = startRes.body.job.id;
    expect(startRes.body.job).toMatchObject({
      projectId,
      episodeId,
      type: 'episode_mp4',
    });
    expect(['queued', 'running', 'completed']).toContain(startRes.body.job.status);

    const progressSamples: number[] = [startRes.body.job.progress];
    let job: any = startRes.body.job;
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      const poll = await api<any>(t.baseUrl, 'GET', `/api/jobs/${jobId}`);
      expect(poll.status).toBe(200);
      job = poll.body.job;
      if (progressSamples[progressSamples.length - 1] !== job.progress) {
        progressSamples.push(job.progress);
      }
      if (job.status === 'completed' || job.status === 'failed') break;
      await sleep(200);
    }
    expect(job.status, `export failed: ${job.error ?? 'timeout'}`).toBe('completed');
    expect(job.progress).toBe(100);
    expect(job.outputUrl).toMatch(/^\/media\/.+\.mp4$/);
    for (let i = 1; i < progressSamples.length; i += 1) {
      expect(progressSamples[i], `progress should not go backwards: ${progressSamples.join(',')}`).toBeGreaterThanOrEqual(
        progressSamples[i - 1],
      );
    }

    const outputPath = mediaFilePath(t, job.outputUrl);
    expect(existsSync(outputPath)).toBe(true);
    expect(statSync(outputPath).size).toBeGreaterThan(10 * 1024);
    const probe = probeMedia(outputPath);
    const videoStream = probe.streams.find((stream: any) => stream.codec_type === 'video');
    expect(videoStream).toBeTruthy();
    expect(videoStream.codec_name).toBe('h264');
    expect(videoStream.width).toBe(1080);
    expect(videoStream.height).toBe(1920);
    const audioStream = probe.streams.find((stream: any) => stream.codec_type === 'audio');
    expect(audioStream, 'exported episode should contain an audio track').toBeTruthy();
    const totalShotDuration = shots.reduce((sum: number, shot: any) => sum + shot.durationSec, 0);
    const duration = Number(probe.format.duration);
    expect(duration).toBeGreaterThan(2);
    expect(Math.abs(duration - totalShotDuration)).toBeLessThan(2.5);

    // HTTP Range streaming of the large exported file.
    const fileSize = statSync(outputPath).size;
    const rangeRes = await fetch(`${t.baseUrl}${job.outputUrl}`, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toBe(`bytes 0-99/${fileSize}`);
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
    const chunk = Buffer.from(await rangeRes.arrayBuffer());
    expect(chunk.length).toBe(100);
    expect(chunk.subarray(4, 8).toString('ascii')).toBe('ftyp');
  });

  it('exports SRT subtitles, BOM-prefixed CSV shot list, JSON shot list and printable storyboard HTML', async () => {
    const dialogueShot = shots.find((shot: any) => Boolean(shot.dialogue && shot.dialogue.trim()));
    const srtRes = await api<any>(t.baseUrl, 'GET', `/api/episodes/${episodeId}/export/srt`);
    expect(srtRes.status).toBe(200);
    expect(srtRes.headers.get('content-type')).toContain('text/plain');
    expect(srtRes.headers.get('content-type')).toContain('charset=utf-8');
    expect(srtRes.headers.get('content-disposition')).toContain('attachment');
    expect(srtRes.text).toMatch(/\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}/);
    expect(srtRes.text).toContain('1\n');
    if (dialogueShot) {
      expect(srtRes.text).toContain(dialogueShot.dialogue.trim().slice(0, 6));
    }

    const csvRaw = await fetch(`${t.baseUrl}/api/episodes/${episodeId}/export/shotlist`);
    expect(csvRaw.status).toBe(200);
    expect(csvRaw.headers.get('content-type')).toContain('text/csv');
    expect(csvRaw.headers.get('content-type')).toContain('charset=utf-8');
    const csvBytes = Buffer.from(await csvRaw.arrayBuffer());
    expect(csvBytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'CSV must start with UTF-8 BOM bytes').toBe(true);
    const csvText = csvBytes.toString('utf8');
    expect(csvText).toContain('序号');
    expect(csvText).toContain(shots[0].title);
    expect(csvText.trim().split(/\r?\n/).length).toBeGreaterThanOrEqual(shots.length + 1);
    expect(shots[0].visualPrompt ? csvText.includes(shots[0].visualPrompt.slice(0, 8)) : true).toBe(true);

    const jsonRes = await api<any>(t.baseUrl, 'GET', `/api/episodes/${episodeId}/export/shotlist?format=json`);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    expect(jsonRes.body.projectId).toBe(projectId);
    expect(jsonRes.body.episode.id).toBe(episodeId);
    expect(jsonRes.body.count).toBe(shots.length);
    expect(jsonRes.body.shots).toHaveLength(shots.length);
    expect(jsonRes.body.shots[0]).toMatchObject({
      index: 1,
      startSec: 0,
      id: shots[0].id,
      title: shots[0].title,
    });
    expect(jsonRes.body.totalDurationSec).toBeCloseTo(
      shots.reduce((sum: number, shot: any) => sum + shot.durationSec, 0),
      1,
    );
    expect(jsonRes.body.shots[1].startSec).toBeCloseTo(shots[0].durationSec, 1);

    const htmlRes = await api<any>(t.baseUrl, 'GET', `/api/episodes/${episodeId}/export/storyboard-html`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(htmlRes.headers.get('content-type')).toContain('charset=utf-8');
    expect(htmlRes.text).toContain('<!DOCTYPE html>');
    expect(htmlRes.text).toContain('@media print');
    expect(htmlRes.text).toContain(project.title);
    expect(htmlRes.text).toContain(shots[0].title);
    expect(htmlRes.text).toContain('src="/media/');
    expect(htmlRes.text).toContain('首帧');
    const pin = bundle.pins[0];
    if (pin?.content) {
      expect(htmlRes.text).toContain(pin.content.slice(0, 8));
    }
  });
});


/* -------------------------------------------------------------------------- */
/* Wave 2A: remote providers, batch queue, take history & export security     */
/* -------------------------------------------------------------------------- */

interface CapturedMockRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

interface MockServerHandle {
  url: string;
  requests: CapturedMockRequest[];
  close: () => Promise<void>;
}

async function startMockServer(
  handler: (req: CapturedMockRequest, res: ServerResponse) => void,
): Promise<MockServerHandle> {
  const requests: CapturedMockRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => {
      const captured: CapturedMockRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks),
      };
      requests.push(captured);
      try {
        handler(captured, res);
      } catch (error) {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
        }
        res.end(JSON.stringify({ error: String(error) }));
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('mock HTTP server did not bind to a TCP port');
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function jsonResponse(res: ServerResponse, status: number, payload: unknown): void {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

function mockProviderSettings(
  mockUrl: string,
  mode: 'hybrid' | 'local_studio',
  overrides: {
    imageModel?: string;
    videoModel?: string;
    ttsModel?: string;
    defaultVoice?: string;
    videoAsyncMode?: 'auto' | 'sync' | 'async';
    videoPollPath?: string;
  } = {},
) {
  return {
    mode,
    llm: { enabled: false, baseUrl: '', apiKey: '', model: '' },
    image: {
      enabled: true,
      baseUrl: mockUrl,
      apiKey: 'image-secret-key',
      model: overrides.imageModel ?? 'gpt-image-1',
    },
    video: {
      enabled: true,
      baseUrl: mockUrl,
      apiKey: 'video-secret-key',
      model: overrides.videoModel ?? 'sora-2',
      asyncMode: overrides.videoAsyncMode ?? 'auto',
      pollPath: overrides.videoPollPath ?? '/video/tasks/{id}',
    },
    tts: {
      enabled: true,
      baseUrl: mockUrl,
      apiKey: 'tts-secret-key',
      model: overrides.ttsModel ?? 'tts-1',
      defaultVoice: overrides.defaultVoice ?? 'alloy',
    },
  };
}

function localProviderSettings() {
  return {
    mode: 'local_studio',
    llm: { enabled: false, baseUrl: '', apiKey: '', model: '' },
    image: { enabled: false, baseUrl: '', apiKey: '', model: '' },
    video: { enabled: false, baseUrl: '', apiKey: '', model: '', asyncMode: 'auto', pollPath: '' },
    tts: { enabled: false, baseUrl: '', apiKey: '', model: '', defaultVoice: '' },
  };
}

describe('Wave 2A remote AI engines, batch queue, take history and export security', () => {
  let t: TestApp;
  let projectId: string;
  let episodeId: string;
  let bundle: any;
  let project: any;
  let shots: any[];
  let assets: any[];
  let primaryShot: any;
  let directorHeaders: Record<string, string>;
  let samplePng: Buffer;
  let sampleWav: Buffer;
  let sampleMp4: Buffer;

  const saveProviderSettings = async (body: unknown) => {
    const res = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      headers: directorHeaders,
      body,
    });
    expect(res.status).toBe(200);
    return res;
  };

  const resetLocalSettings = async (): Promise<void> => {
    await saveProviderSettings(localProviderSettings());
  };

  const waitForJob = async (jobId: string, timeoutMs = 180_000): Promise<any> =>
    pollUntil(
      async () => {
        const res = await api<any>(t.baseUrl, 'GET', `/api/jobs/${jobId}`);
        if (res.status !== 200) return undefined;
        const job = res.body.job;
        if (!job) return undefined;
        return job.status === 'completed' || job.status === 'failed' ? job : undefined;
      },
      { timeoutMs, intervalMs: 250, label: `job ${jobId}` },
    );

  beforeAll(async () => {
    t = await makeTestApp({ seed: true });
    directorHeaders = actorHeaders('总导演·林', 'director', '#F59E0B', 'wave2a-director');
    const projectsRes = await api<any>(t.baseUrl, 'GET', '/api/projects');
    const seed =
      projectsRes.body.projects.find((item: any) => item.title.includes('霓虹回响')) ??
      projectsRes.body.projects[0];
    projectId = seed.id;
    bundle = (await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`)).body;
    project = bundle.project;
    episodeId = bundle.episodes[0].id;
    shots = bundle.shots
      .filter((shot: any) => shot.episodeId === episodeId)
      .sort((a: any, b: any) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
    assets = bundle.assets;
    primaryShot =
      shots.find((shot: any) => Boolean(shot.dialogue && shot.dialogue.trim())) ?? shots[0];
    expect(shots.length).toBeGreaterThanOrEqual(2);
    expect(primaryShot.startFrameUrl).toBeTruthy();

    samplePng = readFileSync(mediaFilePath(t, primaryShot.startFrameUrl));
    sampleWav = synthesizeSoftVoiceWav('远程测试对白').buffer;
    sampleMp4 = await renderShotVideo({
      frameBuffer: samplePng,
      durationSec: 0.6,
      aspectRatio: '9:16',
      cameraMove: 'static',
      transition: 'cut',
      resolution: '720p',
    });
    expect(sampleMp4.length).toBeGreaterThan(1000);
  });

  afterAll(async () => {
    await t?.cleanup();
  });

  it('external image provider honors aspect ratio, seed, references and reports local fallback reasons', async () => {
    let imageMode: 'success' | 'failure' = 'success';
    const mock = await startMockServer((req, res) => {
      if (req.method === 'POST' && req.url === '/images/edits') {
        jsonResponse(res, 501, { error: 'edits not supported by mock' });
        return;
      }
      if (req.method === 'POST' && req.url === '/images/generations') {
        if (imageMode === 'failure') {
          jsonResponse(res, 500, { error: 'mock image backend down' });
          return;
        }
        jsonResponse(res, 200, { data: [{ b64_json: samplePng.toString('base64') }] });
        return;
      }
      jsonResponse(res, 404, { error: 'not found' });
    });
    try {
      await saveProviderSettings(mockProviderSettings(mock.url, 'hybrid', { imageModel: 'gpt-image-1' }));

      const targetShot = shots[0];
      const patchRes = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${targetShot.id}`, {
        headers: directorHeaders,
        body: { negativePrompt: '避免水印、文字和低清晰度', visualPrompt: '霓虹雨夜中的特写镜头' },
      });
      expect(patchRes.status).toBe(200);

      const genRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/shots/${targetShot.id}/generate-frame`,
        { headers: directorHeaders, body: { frame: 'start' } },
      );
      expect(genRes.status).toBe(200);
      expect(genRes.body.engine).toBe('remote');
      expect(genRes.body.fallbackReason).toBeUndefined();
      expect(genRes.body.imageUrl).toMatch(/^\/media\/.+\.png$/);
      expect(genRes.body.compiledPrompt.numericSeed).toBeGreaterThan(0);
      expect(genRes.body.compiledPrompt.negativePrompt.length).toBeGreaterThan(0);
      expect(
        genRes.body.shot.mediaHistory.some(
          (take: any) => take.url === genRes.body.imageUrl && take.engine === 'remote',
        ),
      ).toBe(true);

      // Reference images trigger an /images/edits multipart attempt first.
      expect(mock.requests.some((req) => req.url === '/images/edits')).toBe(true);
      const generationRequests = mock.requests.filter(
        (req) => req.method === 'POST' && req.url === '/images/generations',
      );
      expect(generationRequests).toHaveLength(1);
      expect(generationRequests[0]!.headers.authorization).toBe('Bearer image-secret-key');
      const sent = JSON.parse(generationRequests[0]!.body.toString('utf8'));
      expect(sent.size).toBe('1024x1536');
      expect(sent.seed).toBe(genRes.body.compiledPrompt.numericSeed);
      expect(sent.negative_prompt).toBe(genRes.body.compiledPrompt.negativePrompt);
      expect(Array.isArray(sent.reference_images)).toBe(true);
      expect(sent.reference_images.length).toBeGreaterThan(0);
      expect(sent.response_format).toBe('b64_json');

      // Asset cards map character/prop to 3:4.
      const character = assets.find((asset: any) => asset.type === 'character') ?? assets[0];
      const assetRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/assets/${character.id}/generate-image`,
        { headers: directorHeaders, body: {} },
      );
      expect(assetRes.status).toBe(200);
      expect(assetRes.body.imageUrl).toMatch(/^\/media\/.+\.png$/);
      const allGenerationRequests = mock.requests.filter(
        (req) => req.method === 'POST' && req.url === '/images/generations',
      );
      const assetPayload = JSON.parse(
        allGenerationRequests[allGenerationRequests.length - 1]!.body.toString('utf8'),
      );
      expect(assetPayload.size).toBe('1024x1365');

      // Remote failure must surface a fallback reason instead of silent SVG fallback.
      imageMode = 'failure';
      const fallbackRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/shots/${targetShot.id}/generate-frame`,
        { headers: directorHeaders, body: { frame: 'start' } },
      );
      expect(fallbackRes.status).toBe(200);
      expect(fallbackRes.body.engine).toBe('local_studio');
      expect(fallbackRes.body.fallbackReason).toContain('远程生图失败');
      expect(fallbackRes.body.imageUrl).toMatch(/^\/media\/.+\.png$/);
      const fallbackPng = inspectPng(
        readFileSync(mediaFilePath(t, fallbackRes.body.imageUrl)),
        'fallback local frame',
      );
      expect({ width: fallbackPng.width, height: fallbackPng.height }).toEqual({
        width: 540,
        height: 960,
      });
      expect(
        fallbackRes.body.shot.mediaHistory.some(
          (take: any) => take.url === fallbackRes.body.imageUrl && take.engine === 'local_studio',
        ),
      ).toBe(true);
    } finally {
      await mock.close();
      await resetLocalSettings();
    }
  });

  it('external video provider submits async jobs, polls them and stores the take history', async () => {
    let pollCount = 0;
    let mockUrl = '';
    const mock = await startMockServer((req, res) => {
      if (req.method === 'POST' && req.url === '/video/generations') {
        jsonResponse(res, 202, { id: 'vid-task-42', status: 'queued' });
        return;
      }
      if (req.method === 'GET' && req.url === '/video/tasks/vid-task-42') {
        pollCount += 1;
        if (pollCount === 1) {
          jsonResponse(res, 200, { id: 'vid-task-42', status: 'processing', progress: 46 });
          return;
        }
        jsonResponse(res, 200, {
          id: 'vid-task-42',
          status: 'completed',
          progress: 100,
          video_url: `${mockUrl}/files/result.mp4`,
        });
        return;
      }
      if (req.method === 'GET' && req.url === '/files/result.mp4') {
        res.writeHead(200, {
          'content-type': 'video/mp4',
          'content-length': sampleMp4.length,
        });
        res.end(sampleMp4);
        return;
      }
      jsonResponse(res, 404, { error: 'not found' });
    });
    mockUrl = mock.url;
    try {
      await saveProviderSettings(
        mockProviderSettings(mock.url, 'hybrid', {
          videoModel: 'sora-2',
          videoAsyncMode: 'auto',
          videoPollPath: '/video/tasks/{id}',
        }),
      );
      const videoShot = shots[0];
      const res = await api<any>(t.baseUrl, 'POST', `/api/shots/${videoShot.id}/generate-video`, {
        headers: directorHeaders,
        body: {},
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.engine).toBe('remote');
      expect(res.body.fallbackReason).toBeUndefined();
      expect(res.body.videoUrl).toMatch(/^\/media\/.+\.mp4$/);
      expect(res.body.shot.videoUrl).toBe(res.body.videoUrl);
      expect(res.body.job.type).toBe('shot_video');
      expect(res.body.job.shotId).toBe(videoShot.id);
      expect(res.body.job.status).toBe('completed');
      expect(res.body.job.progress).toBe(100);
      expect(res.body.job.outputUrl).toBe(res.body.videoUrl);
      expect(
        res.body.shot.mediaHistory.some(
          (take: any) =>
            take.kind === 'video' &&
            take.url === res.body.videoUrl &&
            take.engine === 'remote',
        ),
      ).toBe(true);

      const submit = mock.requests.find(
        (req) => req.method === 'POST' && req.url === '/video/generations',
      );
      expect(submit).toBeDefined();
      expect(submit!.headers.authorization).toBe('Bearer video-secret-key');
      const sent = JSON.parse(submit!.body.toString('utf8'));
      expect(sent.model).toBe('sora-2');
      expect(sent.aspect_ratio).toBe('9:16');
      expect(sent.prompt.length).toBeGreaterThan(20);
      expect(sent.duration).toBeGreaterThan(0);
      expect(sent.camera_move).toBeTruthy();
      expect(typeof sent.seed).toBe('number');
      expect(String(sent.image)).toMatch(/^data:image\/png;base64,/);
      expect(String(sent.first_frame_image)).toBe(sent.image);
      expect(pollCount).toBeGreaterThanOrEqual(2);
      expect(
        mock.requests.filter((req) => req.method === 'GET' && req.url.startsWith('/video/tasks/vid-task-42')).length,
      ).toBeGreaterThanOrEqual(2);

      const savedPath = mediaFilePath(t, res.body.videoUrl);
      expect(readFileSync(savedPath).equals(sampleMp4)).toBe(true);
      const probe = probeMedia(savedPath);
      const videoStream = probe.streams.find((stream: any) => stream.codec_type === 'video');
      expect(videoStream.codec_name).toBe('h264');
    } finally {
      await mock.close();
      await resetLocalSettings();
    }
  });

  it('remote TTS is skipped in local_studio mode and uses resolved character voices in hybrid mode', async () => {
    const mock = await startMockServer((req, res) => {
      if (req.method === 'POST' && req.url === '/audio/speech') {
        res.writeHead(200, {
          'content-type': 'audio/wav',
          'content-length': sampleWav.length,
        });
        res.end(sampleWav);
        return;
      }
      jsonResponse(res, 404, { error: 'not found' });
    });
    try {
      const femaleCharacter =
        assets.find(
          (asset: any) =>
            asset.type === 'character' && /女声|女性|少女|御姐/.test(asset.voiceProfile ?? ''),
        ) ?? assets.find((asset: any) => asset.type === 'character') ?? assets[0];
      const voiceShot = shots.find((shot: any) => shot.dialogue.trim().length > 0) ?? shots[0];
      const dialogue = '你终于来了，今晚的雨比预想中更大。';
      const patchRes = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${voiceShot.id}`, {
        headers: directorHeaders,
        body: {
          dialogue,
          speakerAssetId: femaleCharacter.id,
          boundAssetIds: Array.from(new Set([...(voiceShot.boundAssetIds ?? []), femaleCharacter.id])),
        },
      });
      expect(patchRes.status).toBe(200);

      // local_studio mode with TTS configured: never calls the remote endpoint.
      const localWithTts = mockProviderSettings(mock.url, 'hybrid', { defaultVoice: 'alloy' });
      localWithTts.mode = 'local_studio';
      await saveProviderSettings(localWithTts);
      const localRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/shots/${voiceShot.id}/generate-audio`,
        { headers: directorHeaders, body: {} },
      );
      expect(localRes.status).toBe(200);
      expect(mock.requests).toHaveLength(0);
      expect(localRes.body.engine).not.toBe('remote');
      expect(['say', 'synth']).toContain(localRes.body.engine);
      expect(localRes.body.fallbackReason).toBeUndefined();
      expect(localRes.body.audioUrl).toMatch(/^\/media\/.+\.(wav|mp3)$/);

      // hybrid mode: voiceProfile resolves to a provider preset (not the raw Chinese text).
      await saveProviderSettings(
        mockProviderSettings(mock.url, 'hybrid', { defaultVoice: 'alloy' }),
      );
      const remoteRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/shots/${voiceShot.id}/generate-audio`,
        { headers: directorHeaders, body: {} },
      );
      expect(remoteRes.status).toBe(200);
      expect(remoteRes.body.engine).toBe('remote');
      expect(remoteRes.body.fallbackReason).toBeUndefined();
      expect(remoteRes.body.audioUrl).toMatch(/^\/media\/.+\.wav$/);
      expect(
        remoteRes.body.shot.mediaHistory.some(
          (take: any) =>
            take.kind === 'audio' && take.url === remoteRes.body.audioUrl && take.engine === 'remote',
        ),
      ).toBe(true);
      const speechRequests = mock.requests.filter((req) => req.url === '/audio/speech');
      expect(speechRequests).toHaveLength(1);
      expect(speechRequests[0]!.headers.authorization).toBe('Bearer tts-secret-key');
      const sent = JSON.parse(speechRequests[0]!.body.toString('utf8'));
      expect(sent.model).toBe('tts-1');
      expect(sent.input).toContain('今晚的雨');
      expect(sent.response_format).toBe('mp3');
      // The seeded female character profile resolves to OpenAI's 'nova' voice.
      expect(sent.voice).toBe('nova');
      expect(
        readFileSync(mediaFilePath(t, remoteRes.body.audioUrl)).equals(sampleWav),
      ).toBe(true);
    } finally {
      await mock.close();
      await resetLocalSettings();
    }
  });

  it('PUT /api/settings/providers clears saved api keys and preserves video async config', async () => {
    const initial = mockProviderSettings('https://provider.example.test', 'hybrid', {
      videoAsyncMode: 'async',
      videoPollPath: '/custom/tasks/{id}',
      defaultVoice: 'shimmer',
    });
    const first = await saveProviderSettings(initial);
    expect(first.body.image.hasApiKey).toBe(true);
    expect(first.body.image.apiKeyMasked).toContain('••••');
    expect(first.body.video.hasApiKey).toBe(true);
    expect(first.body.video.asyncMode).toBe('async');
    expect(first.body.video.pollPath).toBe('/custom/tasks/{id}');
    expect(first.body.tts.hasApiKey).toBe(true);
    expect(first.body.tts.defaultVoice).toBe('shimmer');

    const cleared = {
      ...initial,
      image: { ...initial.image, enabled: false, baseUrl: 'https://images.example.test', apiKey: '', clearApiKey: true },
      video: {
        ...initial.video,
        enabled: false,
        apiKey: '',
        clearApiKey: true,
        asyncMode: 'auto',
        pollPath: '/v2/poll/{id}',
      },
      tts: { ...initial.tts, apiKey: '', clearApiKey: true },
    };
    const second = await saveProviderSettings(cleared);
    expect(second.body.image.hasApiKey).toBe(false);
    expect(second.body.image.apiKeyMasked).toBe('');
    expect(second.body.image.baseUrl).toBe('https://images.example.test');
    expect(second.body.video.hasApiKey).toBe(false);
    expect(second.body.video.asyncMode).toBe('auto');
    expect(second.body.video.pollPath).toBe('/v2/poll/{id}');
    expect(second.body.tts.hasApiKey).toBe(false);
    expect(second.body.tts.defaultVoice).toBe('shimmer');

    const fetched = await api<any>(t.baseUrl, 'GET', '/api/settings/providers');
    expect(fetched.status).toBe(200);
    expect(fetched.body.image.hasApiKey).toBe(false);
    expect(fetched.body.video.hasApiKey).toBe(false);
    expect(fetched.body.video.asyncMode).toBe('auto');
    expect(fetched.body.video.pollPath).toBe('/v2/poll/{id}');
    expect(fetched.body.tts.hasApiKey).toBe(false);

    await resetLocalSettings();
  });

  it('switch active media takes through POST /api/shots/:shotId/takes/select', async () => {
    await resetLocalSettings();
    const targetShot = shots[1] ?? shots[0];
    const firstRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${targetShot.id}/generate-frame`,
      { headers: directorHeaders, body: { frame: 'start' } },
    );
    expect(firstRes.status).toBe(200);
    const firstTakes = firstRes.body.shot.mediaHistory.filter(
      (take: any) => take.kind === 'start_frame',
    );
    const takeOne = firstTakes[firstTakes.length - 1];
    expect(takeOne).toBeDefined();

    const secondRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${targetShot.id}/generate-frame`,
      { headers: directorHeaders, body: { frame: 'start' } },
    );
    expect(secondRes.status).toBe(200);
    const secondTakes = secondRes.body.shot.mediaHistory.filter(
      (take: any) => take.kind === 'start_frame',
    );
    const takeTwo = secondTakes[secondTakes.length - 1];
    expect(takeTwo.id).not.toBe(takeOne.id);
    expect(takeTwo.url).not.toBe(takeOne.url);
    expect(secondRes.body.shot.startFrameUrl).toBe(takeTwo.url);

    const selected = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${targetShot.id}/takes/select`,
      { headers: directorHeaders, body: { kind: 'start_frame', takeId: takeOne.id } },
    );
    expect(selected.status).toBe(200);
    expect(selected.body.shot.startFrameUrl).toBe(takeOne.url);
    expect(selected.body.shot.version).toBe(secondRes.body.shot.version + 1);
    expect(selected.body.revision).toBeGreaterThan(secondRes.body.revision);
    expect(
      selected.body.shot.mediaHistory.filter((take: any) => take.kind === 'start_frame').length,
    ).toBeGreaterThanOrEqual(2);

    const reselected = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${targetShot.id}/takes/select`,
      { headers: directorHeaders, body: { kind: 'start_frame', takeId: takeTwo.id } },
    );
    expect(reselected.status).toBe(200);
    expect(reselected.body.shot.startFrameUrl).toBe(takeTwo.url);

    const bad = await api<any>(
      t.baseUrl,
      'POST',
      `/api/shots/${targetShot.id}/takes/select`,
      { headers: directorHeaders, body: { kind: 'start_frame', takeId: 'take_missing' } },
    );
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_TAKE');
  });

  it('runs batch shot and batch asset generation jobs to completion', async () => {
    await resetLocalSettings();
    const beforeCounts = new Map<string, number>();
    for (const shot of shots.slice(0, 2)) {
      const current = t.instance.store.getShot(shot.id);
      beforeCounts.set(
        shot.id,
        (current?.mediaHistory ?? []).filter((take) => take.kind === 'start_frame').length,
      );
    }

    const batchRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episodeId}/batch-generate`,
      {
        headers: directorHeaders,
        body: {
          target: 'start_frame',
          shotIds: shots.slice(0, 2).map((shot) => shot.id),
          onlyMissing: false,
        },
      },
    );
    expect(batchRes.status).toBe(202);
    expect(batchRes.body.job.type).toBe('batch_frames');
    expect(batchRes.body.job.totalItems).toBe(2);
    expect(batchRes.body.job.completedItems).toBe(0);
    const completedJob = await waitForJob(batchRes.body.job.id, 60_000);
    expect(completedJob.status).toBe('completed');
    expect(completedJob.progress).toBe(100);
    expect(completedJob.completedItems).toBe(2);
    expect(completedJob.totalItems).toBe(2);

    for (const shot of shots.slice(0, 2)) {
      const updated = t.instance.store.getShot(shot.id);
      expect(updated).toBeTruthy();
      const nextCount = (updated?.mediaHistory ?? []).filter(
        (take) => take.kind === 'start_frame',
      ).length;
      expect(nextCount).toBeGreaterThan(beforeCounts.get(shot.id) ?? 0);
      expect(updated?.startFrameUrl).toMatch(/^\/media\/.+\.png$/);
    }

    const targetAsset = assets[0];
    const beforeAsset = t.instance.store.getAsset(targetAsset.id);
    const assetBatchRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${projectId}/assets/batch-generate`,
      {
        headers: directorHeaders,
        body: { assetIds: [targetAsset.id], onlyMissing: false },
      },
    );
    expect(assetBatchRes.status).toBe(202);
    expect(assetBatchRes.body.job.type).toBe('batch_assets');
    expect(assetBatchRes.body.job.totalItems).toBe(1);
    const assetJob = await waitForJob(assetBatchRes.body.job.id, 60_000);
    expect(assetJob.status).toBe('completed');
    expect(assetJob.progress).toBe(100);
    expect(assetJob.completedItems).toBe(1);
    const updatedAsset = t.instance.store.getAsset(targetAsset.id);
    expect(updatedAsset?.referenceImageUrl).toMatch(/^\/media\/.+\.png$/);
    expect(updatedAsset?.referenceImageUrl).not.toBe(beforeAsset?.referenceImageUrl);
    inspectPng(
      readFileSync(mediaFilePath(t, updatedAsset!.referenceImageUrl)),
      'batch generated asset card',
    );

    const jobsRes = await api<any>(t.baseUrl, 'GET', `/api/episodes/${episodeId}/jobs`);
    expect(jobsRes.status).toBe(200);
    expect(jobsRes.body.jobs.some((job: any) => job.id === batchRes.body.job.id)).toBe(true);
  });

  it('exports 1080p/30fps MP4 with BGM, subtitles, transitions and reports episode jobs', async () => {
    await resetLocalSettings();

    const transitionPlan = ['dissolve', 'wipe', 'whip_pan'];
    for (let index = 0; index < Math.min(transitionPlan.length, shots.length); index += 1) {
      const patchRes = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${shots[index].id}`, {
        headers: directorHeaders,
        body: { transition: transitionPlan[index] },
      });
      expect(patchRes.status).toBe(200);
    }
    // Guarantee at least one dialogue line so the SRT contains subtitle cues.
    if (!shots[0].dialogue || !shots[0].dialogue.trim()) {
      const patchRes = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${shots[0].id}`, {
        headers: directorHeaders,
        body: { dialogue: '雨夜里的契约，从这一刻开始生效。' },
      });
      expect(patchRes.status).toBe(200);
    }

    const bgm = synthesizeSoftVoiceWav('轻缓的背景配乐旋律循环测试', { sampleRate: 22050 });
    const savedBgm = t.instance.media.saveBuffer(bgm.buffer, '.wav', 'bgm-');
    const episodePatch = await api<any>(t.baseUrl, 'PATCH', `/api/episodes/${episodeId}`, {
      headers: directorHeaders,
      body: { bgmUrl: savedBgm.url, bgmName: '雨夜配乐.wav', bgmVolume: 0.45 },
    });
    expect(episodePatch.status).toBe(200);
    expect(episodePatch.body.episode.bgmUrl).toBe(savedBgm.url);
    expect(episodePatch.body.episode.bgmName).toBe('雨夜配乐.wav');
    expect(episodePatch.body.episode.bgmVolume).toBe(0.45);

    const exportRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episodeId}/export/mp4`,
      {
        headers: directorHeaders,
        body: {
          resolution: '1080p',
          fps: 30,
          burnSubtitles: true,
          includeBgm: true,
          bgmDucking: true,
          audioOverflow: 'extend',
        },
      },
    );
    expect(exportRes.status).toBe(202);
    expect(exportRes.body.job.type).toBe('episode_mp4');
    const job = await waitForJob(exportRes.body.job.id, 180_000);
    expect(job.status, job.error).toBe('completed');
    expect(job.progress).toBe(100);
    expect(job.outputUrl).toMatch(/^\/media\/.+\.mp4$/);
    expect(job.stage).toContain('成片导出完成');

    const outputPath = mediaFilePath(t, job.outputUrl);
    const probe = probeMedia(outputPath);
    const videoStream = probe.streams.find((stream: any) => stream.codec_type === 'video');
    const audioStream = probe.streams.find((stream: any) => stream.codec_type === 'audio');
    expect(videoStream.codec_name).toBe('h264');
    expect(videoStream.width).toBe(1080);
    expect(videoStream.height).toBe(1920);
    const rateText = String(videoStream.avg_frame_rate || videoStream.r_frame_rate || '0/1');
    const [rateNum, rateDen] = rateText.split('/').map((part: string) => Number(part));
    const actualFps = rateDen ? rateNum / rateDen : rateNum;
    expect(Math.abs(actualFps - 30)).toBeLessThan(0.6);
    expect(audioStream).toBeDefined();
    const duration = Number(probe.format.duration);
    expect(duration).toBeGreaterThan(2);

    const subtitleStream = probe.streams.find((stream: any) => stream.codec_type === 'subtitle');
    if (await supportsSubtitlesFilter()) {
      // libass present: subtitles either burned into video or degraded to mov_text.
      if (subtitleStream) expect(subtitleStream.codec_name).toBe('mov_text');
    } else {
      // No libass: must degrade gracefully to a soft mov_text track.
      expect(subtitleStream).toBeDefined();
      expect(subtitleStream.codec_name).toBe('mov_text');
    }

    const jobsRes = await api<any>(t.baseUrl, 'GET', `/api/episodes/${episodeId}/jobs`);
    expect(jobsRes.status).toBe(200);
    expect(Array.isArray(jobsRes.body.jobs)).toBe(true);
    expect(
      jobsRes.body.jobs.some((item: any) => item.id === exportRes.body.job.id && item.status === 'completed'),
    ).toBe(true);
  });

  it('escapes pin XSS in storyboard HTML and blocks CSV formula injection', async () => {
    const payload = '<script>alert("xss")</script>';
    const existingPin = bundle.pins[0];
    let pinId: string;
    if (existingPin) {
      const pinRes = await api<any>(t.baseUrl, 'PATCH', `/api/pins/${existingPin.id}`, {
        headers: directorHeaders,
        body: { content: payload },
      });
      expect(pinRes.status).toBe(200);
      expect(pinRes.body.pin.content).toBe(payload);
      pinId = existingPin.id;
    } else {
      const pinRes = await api<any>(
        t.baseUrl,
        'POST',
        `/api/shots/${shots[0].id}/pins`,
        {
          headers: directorHeaders,
          body: { frameTarget: 'start', xPercent: 12, yPercent: 24, content: payload },
        },
      );
      expect(pinRes.status).toBe(201);
      pinId = pinRes.body.pin.id;
    }
    expect(pinId).toBeTruthy();

    const patchShot = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${shots[shots.length - 1].id}`, {
      headers: directorHeaders,
      body: { title: '=CMD()', dialogue: '+SUM(1,2)' },
    });
    expect(patchShot.status).toBe(200);

    const htmlRes = await api<any>(
      t.baseUrl,
      'GET',
      `/api/episodes/${episodeId}/export/storyboard-html`,
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(htmlRes.text).not.toContain(payload);
    expect(htmlRes.text).not.toContain('<script>alert');
    expect(htmlRes.text).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');

    const csvRes = await api<any>(
      t.baseUrl,
      'GET',
      `/api/episodes/${episodeId}/export/shotlist`,
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = csvRes.text.replace(/^\uFEFF/, '');
    const formulaRow = csvText
      .split(/\r?\n/)
      .find((line: string) => line.includes('CMD'));
    expect(formulaRow).toBeDefined();
    expect(formulaRow).toContain("'=CMD()");
    expect(formulaRow).not.toContain(',=CMD(),');
    expect(formulaRow).toContain("\"'+SUM(1,2)\"");
  });
});
