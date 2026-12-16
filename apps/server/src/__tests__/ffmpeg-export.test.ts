import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isValidWav, synthesizeSoftVoiceWav } from '../engines/audio-engine.js';
import {
  FRAME_DIMENSIONS,
  listVisualStyleKeys,
  renderShotFrame,
} from '../engines/visual-renderer.js';
import { api, actorHeaders, makeTestApp, sleep, type TestApp } from './helpers.js';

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
    expect(videoStream.width).toBe(720);
    expect(videoStream.height).toBe(1280);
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
    expect(videoStream.width).toBe(720);
    expect(videoStream.height).toBe(1280);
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
