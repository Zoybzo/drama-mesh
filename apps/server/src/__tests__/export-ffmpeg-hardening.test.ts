import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Shot } from '@drama-mesh/shared';
import {
  assembleClipsWithTransition,
  buildTimelineSrt,
  buildTransitionFilterGraph,
  computeEffectiveShotDuration,
  computeEpisodeTimeline,
  computePlannedShotDuration,
  resolveBoundaryTransition,
} from '../engines/ffmpeg-pipeline.js';
import type { Actor } from '../lib/common.js';
import { ExportManager } from '../services/export-manager.js';
import { api, actorHeaders, makeTestApp, pollUntil, type TestApp } from './helpers.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DIRECTOR: Actor = { name: '总导演·林', role: 'director', color: '#F59E0B' };
const hasFfmpeg = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).status === 0;

const apps: TestApp[] = [];
const managers: ExportManager[] = [];

afterEach(async () => {
  for (const manager of managers.splice(0)) {
    await manager.shutdown().catch(() => undefined);
  }
  for (const t of apps.splice(0)) {
    await t.cleanup();
  }
});

async function setupApp(seed: boolean): Promise<TestApp> {
  const t = await makeTestApp({ seed });
  apps.push(t);
  return t;
}

function trackManager(manager: ExportManager): ExportManager {
  managers.push(manager);
  return manager;
}

function makeShot(overrides: Record<string, unknown>): Shot {
  return {
    id: 'shot-hardening',
    episodeId: 'episode-hardening',
    orderIndex: 0,
    title: '测试镜头',
    dialogue: '',
    durationSec: 3,
    cameraMove: 'static',
    transition: 'cut',
    boundAssetIds: [],
    ...overrides,
  } as unknown as Shot;
}

async function createProjectFixture(
  t: TestApp,
  headers: Record<string, string>,
): Promise<{ project: any; episode: any }> {
  const res = await api<any>(t.baseUrl, 'POST', '/api/projects', {
    headers,
    body: {
      title: '硬化测试项目',
      logline: '测试项目',
      genre: '测试',
      visualStyle: 'cyberpunk-neon-noir',
      aspectRatio: '9:16',
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { project: res.body.project, episode: res.body.bundle.episodes[0] };
}

async function createShotFixture(
  t: TestApp,
  headers: Record<string, string>,
  episodeId: string,
  body: Record<string, unknown>,
): Promise<any> {
  const res = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episodeId}/shots`, {
    headers,
    body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.shot;
}

async function saveLocalProviders(t: TestApp, headers: Record<string, string>): Promise<void> {
  const res = await api(t.baseUrl, 'PUT', '/api/settings/providers', {
    headers,
    body: {
      mode: 'local_studio',
      llm: { enabled: false, baseUrl: '', apiKey: '', model: '' },
      image: { enabled: false, baseUrl: '', apiKey: '', model: '' },
      video: {
        enabled: false,
        baseUrl: '',
        apiKey: '',
        model: '',
        asyncMode: 'auto',
        pollPath: '',
      },
      tts: { enabled: false, baseUrl: '', apiKey: '', model: '', defaultVoice: '' },
    },
  });
  expect(res.status).toBe(200);
}

async function waitForJob(
  t: TestApp,
  jobId: string,
  timeoutMs = 120_000,
): Promise<any> {
  return pollUntil(
    async () => {
      const job = t.instance.store.getJob(jobId);
      if (!job) return undefined;
      return job.status === 'completed' || job.status === 'failed' ? job : undefined;
    },
    { timeoutMs, intervalMs: 100, label: `job ${jobId}` },
  );
}

function createTinyClip(outputPath: string, color: string): void {
  const result = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=160x90:r=30:d=0.6`,
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=0.6',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-shortest',
      outputPath,
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  expect(result.status, `ffmpeg clip fixture failed: ${result.stderr}`).toBe(0);
}

describe('ExportManager persistence, FFmpeg timeline sync and async media uploads', () => {
  it('computes subtitle cues from trimmed, audio-extended and xfade-overlapped clips', () => {
    const shots = [
      makeShot({
        id: 'shot-srt-1',
        orderIndex: 0,
        dialogue: '第一句\n第二句',
        durationSec: 4,
        trimStartSec: 1,
        trimEndSec: 3.5,
        transition: 'dissolve',
      }),
      makeShot({
        id: 'shot-srt-2',
        orderIndex: 1,
        dialogue: '第二镜台词',
        durationSec: 2,
        trimStartSec: 0.5,
        trimEndSec: 1.5,
        transition: 'cut',
      }),
      makeShot({
        id: 'shot-srt-3',
        orderIndex: 2,
        dialogue: '第三镜台词',
        durationSec: 3,
        trimEndSec: 2,
        transition: 'cut',
      }),
    ];

    const planned = shots.map((shot) => computePlannedShotDuration(shot));
    expect(planned).toEqual([2.5, 1, 2]);

    const audioDurations = [3.2, 0.5, 2.8];
    const effective = planned.map((duration, index) =>
      computeEffectiveShotDuration(duration, audioDurations[index]!, 'extend'),
    );
    expect(effective).toEqual([3.5, 1, 3.1]);
    expect(computeEffectiveShotDuration(planned[0]!, audioDurations[0]!, 'trim')).toBe(2.5);

    const transitions = shots.slice(1).map((_, index) => resolveBoundaryTransition(shots, index + 1));
    expect(transitions).toEqual(['fade', null]);

    const timeline = computeEpisodeTimeline(effective, transitions);
    expect(timeline).toHaveLength(3);
    expect(timeline[0]!.startSec).toBeCloseTo(0, 6);
    expect(timeline[0]!.durationSec).toBeCloseTo(3.5, 6);
    expect(timeline[1]!.startSec).toBeCloseTo(3.5 - 1 / 3, 6);
    expect(timeline[1]!.durationSec).toBeCloseTo(1, 6);
    expect(timeline[2]!.startSec).toBeCloseTo(3.5 - 1 / 3 + 1, 6);
    expect(timeline[2]!.durationSec).toBeCloseTo(3.1, 6);

    const srt = buildTimelineSrt(
      shots.map((shot, index) => ({
        dialogue: shot.dialogue,
        startSec: timeline[index]!.startSec,
        durationSec: timeline[index]!.durationSec,
      })),
    );
    expect(srt).toBe(
      [
        '1\n00:00:00,000 --> 00:00:01,750\n第一句\n',
        '2\n00:00:01,750 --> 00:00:03,500\n第二句\n',
        '3\n00:00:03,167 --> 00:00:04,167\n第二镜台词\n',
        '4\n00:00:04,167 --> 00:00:07,267\n第三镜台词\n',
      ].join('\n'),
    );

    // The xfade offset in the filtergraph must agree with the SRT start time.
    const graph = buildTransitionFilterGraph(3, effective, transitions, 30);
    expect(graph.filter).toContain(
      '[v0n][v1n]xfade=transition=fade:duration=0.333:offset=3.167[v1]',
    );
    expect(graph.timelineSec).toBeCloseTo(3.5 + 1 - 1 / 3 + 3.1, 3);
  });

  it('normalizes timebase in mixed cut and xfade transition filtergraphs', () => {
    const graph = buildTransitionFilterGraph(3, [1, 1, 1], ['fade', null], 30);
    expect(graph.filter).toContain('[0:v]fps=30,settb=AVTB[v0n]');
    expect(graph.filter).toContain('[1:v]fps=30,settb=AVTB[v1n]');
    expect(graph.filter).toContain('[2:v]fps=30,settb=AVTB[v2n]');
    expect(graph.filter).toContain(
      '[v0n][v1n]xfade=transition=fade:duration=0.333:offset=0.667[v1]',
    );
    expect(graph.filter).toContain(
      '[a0n][a1n]acrossfade=d=0.333:c1=tri:c2=tri[a1]',
    );
    expect(graph.filter).toContain('[v1][v2n]concat=n=2:v=1:a=0,settb=AVTB[v2]');
    expect(graph.filter).toContain('[a1][a2n]concat=n=2:v=0:a=1[a2]');
    expect(graph.videoLabel).toBe('[v2]');
    expect(graph.audioLabel).toBe('[a2]');
    expect(graph.timelineSec).toBeCloseTo(1 + 1 - 1 / 3 + 1, 5);
  });

  it.skipIf(!hasFfmpeg)(
    'assembles real clips mixing dissolve and cut transitions without timebase failures',
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), 'dramamesh-mixed-xfade-'));
      try {
        const clips = [path.join(dir, 'clip-0.mp4'), path.join(dir, 'clip-1.mp4'), path.join(dir, 'clip-2.mp4')];
        createTinyClip(clips[0]!, 'red');
        createTinyClip(clips[1]!, 'green');
        createTinyClip(clips[2]!, 'blue');
        const shots = [
          makeShot({ id: 'mix-0', orderIndex: 0, transition: 'dissolve' }),
          makeShot({ id: 'mix-1', orderIndex: 1, transition: 'cut' }),
          makeShot({ id: 'mix-2', orderIndex: 2, transition: 'cut' }),
        ];
        const outputPath = path.join(dir, 'mixed.mp4');
        const assembled = await assembleClipsWithTransition(
          clips,
          [0.6, 0.6, 0.6],
          shots,
          outputPath,
          30,
          AbortSignal.timeout(30_000),
        );
        expect(assembled.usedTransition).toBe(true);
        expect(assembled.durationSec).toBeCloseTo(0.6 + 0.6 - 0.2 + 0.6, 2);
        expect(existsSync(outputPath)).toBe(true);
        const info = await stat(outputPath);
        expect(info.size).toBeGreaterThan(1000);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  );

  it('retries failed batch items from persisted SQLite state after an ExportManager restart', async () => {
    const t = await setupApp(false);
    const headers = actorHeaders('重启验收导演', 'director', '#F59E0B', 'hardening-restart');
    await saveLocalProviders(t, headers);
    const { episode } = await createProjectFixture(t, headers);
    const shotA = await createShotFixture(t, headers, episode.id, {
      title: '空台词镜头',
      dialogue: '',
      durationSec: 1,
    });
    const shotB = await createShotFixture(t, headers, episode.id, {
      title: '有效台词镜头',
      dialogue: '重启测试有效台词。',
      durationSec: 1,
    });

    const clearRes = await api(t.baseUrl, 'PATCH', `/api/shots/${shotA.id}`, {
      headers,
      body: { dialogue: '   ' },
    });
    expect(clearRes.status).toBe(200);
    const dialogueRes = await api(t.baseUrl, 'PATCH', `/api/shots/${shotB.id}`, {
      headers,
      body: { dialogue: '重启测试有效台词。' },
    });
    expect(dialogueRes.status).toBe(200);

    const batchRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episode.id}/batch-generate`,
      {
        headers,
        body: { target: 'audio', shotIds: [shotA.id, shotB.id], onlyMissing: false },
      },
    );
    expect(batchRes.status).toBe(202);
    const originalJobId = batchRes.body.job.id as string;
    const originalJob = await waitForJob(t, originalJobId);
    expect(originalJob.status).toBe('completed');
    expect(originalJob.failedItemIds).toEqual([shotA.id]);
    expect(t.instance.store.getJob(originalJobId)?.failedItemIds).toEqual([shotA.id]);

    const jobApiRes = await api<any>(t.baseUrl, 'GET', `/api/jobs/${originalJobId}`);
    expect(jobApiRes.status).toBe(200);
    expect(jobApiRes.body.job.failedItemIds).toEqual([shotA.id]);

    const shotBAudio = t.instance.store.getShot(shotB.id)?.audioUrl;
    expect(shotBAudio).toBeTruthy();

    const fixRes = await api(t.baseUrl, 'PATCH', `/api/shots/${shotA.id}`, {
      headers,
      body: { dialogue: '重启后补录的台词。' },
    });
    expect(fixRes.status).toBe(200);

    // Brand new manager instance: the in-memory retry caches are empty.
    const restarted = trackManager(
      new ExportManager({
        store: t.instance.store,
        media: t.instance.media,
        hub: t.instance.hub,
        ffmpegAvailable: t.instance.ffmpegAvailable,
      }),
    );
    expect(restarted.getJobFailedItemIds(originalJobId)).toEqual([shotA.id]);

    const retryJob = restarted.retryFailedJob(originalJobId, DIRECTOR);
    expect(retryJob).not.toBeNull();
    expect(retryJob!.type).toBe('batch_audio');
    expect(retryJob!.totalItems).toBe(1);
    expect(retryJob!.completedItems).toBe(0);

    const completedRetry = await waitForJob(t, retryJob!.id);
    expect(completedRetry.status).toBe('completed');
    expect(completedRetry.completedItems).toBe(1);
    expect(completedRetry.failedItemIds ?? []).toEqual([]);

    const shotAAfter = t.instance.store.getShot(shotA.id);
    expect(shotAAfter?.audioUrl).toBeTruthy();
    expect(t.instance.store.getShot(shotB.id)?.audioUrl).toBe(shotBAudio);
  });

  it('preserves non-zero progress when jobs abort mid-flight', async () => {
    const t = await setupApp(false);
    const headers = actorHeaders('总导演·林', 'director', '#F59E0B', 'hardening-progress');
    const { project, episode } = await createProjectFixture(t, headers);
    const shots = [
      await createShotFixture(t, headers, episode.id, {
        title: '进度镜头一',
        dialogue: '进度测试台词一。',
        durationSec: 1,
      }),
      await createShotFixture(t, headers, episode.id, {
        title: '进度镜头二',
        dialogue: '进度测试台词二。',
        durationSec: 1,
      }),
    ];
    const fakeAsset = { id: 'ast_progress_test', projectId: project.id, name: '进度测试资产' } as any;
    const store = t.instance.store;
    const manager = trackManager(
      new ExportManager({
        store,
        media: t.instance.media,
        hub: t.instance.hub,
        ffmpegAvailable: true,
      }),
    );

    const episodeJob = store.createJob({
      projectId: project.id,
      episodeId: episode.id,
      type: 'episode_mp4',
      totalItems: 1,
      completedItems: 0,
    });
    manager.startEpisodeExport(episodeJob, episode, {});

    const shotsJob = store.createJob({
      projectId: project.id,
      episodeId: episode.id,
      type: 'batch_audio',
      totalItems: Math.min(2, shots.length),
      completedItems: 0,
    });
    manager.startBatchShotsJob(
      shotsJob,
      project,
      episode,
      shots.slice(0, 2),
      'audio',
      DIRECTOR,
    );

    const assetsJob = store.createJob({
      projectId: project.id,
      episodeId: '',
      type: 'batch_assets',
      totalItems: 1,
      completedItems: 0,
    });
    manager.startBatchAssetsJob(assetsJob, project, [fakeAsset], DIRECTOR);

    await manager.shutdown();

    for (const jobId of [episodeJob.id, shotsJob.id, assetsJob.id]) {
      const persisted = store.getJob(jobId);
      expect(persisted, `job ${jobId} exists`).toBeTruthy();
      expect(persisted!.status).toBe('failed');
      expect(persisted!.progress, `job ${jobId} progress preserved`).toBeGreaterThanOrEqual(1);
      expect(persisted!.progress, `job ${jobId} progress capped below 100`).toBeLessThanOrEqual(99);
    }
  });

  it('persists an auto-generated start frame when a batch video item has none', async () => {
    const t = await setupApp(false);
    const headers = actorHeaders('总导演·林', 'director', '#F59E0B', 'hardening-batch-video');
    await saveLocalProviders(t, headers);
    const { episode } = await createProjectFixture(t, headers);

    const created = await createShotFixture(t, headers, episode.id, {
      title: '临时自动补帧镜头',
      durationSec: 0.5,
      cameraMove: 'static',
      transition: 'cut',
      dialogue: '',
      boundAssetIds: [],
    });
    expect(created.startFrameUrl ?? '').toBe('');

    const batchRes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episode.id}/batch-generate`,
      {
        headers,
        body: { target: 'video', shotIds: [created.id], onlyMissing: false },
      },
    );
    expect(batchRes.status).toBe(202);
    const job = await waitForJob(t, batchRes.body.job.id, 120_000);
    expect(job.status, job.error ?? 'batch video job should complete').toBe('completed');

    const updated = t.instance.store.getShot(created.id);
    expect(updated).toBeTruthy();
    expect(updated!.startFrameUrl).toMatch(/^\/media\/.+\.png$/);
    expect(
      (updated!.mediaHistory ?? []).some(
        (take: any) => take.kind === 'start_frame' && take.url === updated!.startFrameUrl,
      ),
    ).toBe(true);
    expect(updated!.videoUrl).toMatch(/^\/media\/.+\.mp4$/);

    const framePath = path.join(t.dataDir, 'media', updated!.startFrameUrl!.slice('/media/'.length));
    expect(existsSync(framePath)).toBe(true);
    const frameBytes = await readFile(framePath);
    expect(frameBytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  });

  it('uploads media asynchronously through <dataDir>/tmp and cleans temp files on errors', async () => {
    const t = await setupApp(false);
    const uploadTmpDir = path.join(t.dataDir, 'tmp');
    expect(existsSync(uploadTmpDir)).toBe(true);

    const validPng = Buffer.concat([PNG_SIGNATURE, Buffer.from('hardening-async-upload-payload')]);
    const form = new FormData();
    form.append('file', new Blob([validPng], { type: 'image/png' }), 'poster.png');
    const okRes = await api<any>(t.baseUrl, 'POST', '/api/upload', { body: form });
    expect(okRes.status, JSON.stringify(okRes.body)).toBe(201);
    expect(okRes.body.url).toMatch(/^\/media\/upload-.+\.png$/);
    expect(okRes.body.size).toBe(validPng.length);
    const storedPath = path.join(t.dataDir, 'media', okRes.body.filename);
    expect(existsSync(storedPath)).toBe(true);
    expect((await stat(storedPath)).size).toBe(validPng.length);
    await expect(readdir(uploadTmpDir)).resolves.toEqual([]);

    const download = await fetch(`${t.baseUrl}${okRes.body.url}`);
    expect(download.status).toBe(200);
    expect(Buffer.from(await download.arrayBuffer()).equals(validPng)).toBe(true);

    const badMagicForm = new FormData();
    badMagicForm.append(
      'file',
      new Blob([Buffer.from('plain text that is not a png')], { type: 'image/png' }),
      'fake.png',
    );
    const badMagicRes = await api<any>(t.baseUrl, 'POST', '/api/upload', {
      body: badMagicForm,
    });
    expect(badMagicRes.status).toBe(400);
    expect(badMagicRes.body.error?.code ?? badMagicRes.body.code).toBe('INVALID_FILE_CONTENT');
    await expect(readdir(uploadTmpDir)).resolves.toEqual([]);

    const badExtForm = new FormData();
    badExtForm.append(
      'file',
      new Blob([Buffer.from('unsupported')], { type: 'application/octet-stream' }),
      'malware.exe',
    );
    const badExtRes = await api<any>(t.baseUrl, 'POST', '/api/upload', {
      body: badExtForm,
    });
    expect(badExtRes.status).toBe(400);
    await expect(readdir(uploadTmpDir)).resolves.toEqual([]);
  });
});
