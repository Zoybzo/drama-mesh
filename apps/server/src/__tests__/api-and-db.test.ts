import { utimesSync } from 'node:fs';
import { describe, expect, it, afterAll, beforeAll } from 'vitest';
import { api, actorHeaders, makeTestApp, type TestApp } from './helpers.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function fetchMedia(baseUrl: string, url: string): Promise<{ buffer: Buffer; contentType: string }> {
  const response = await fetch(`${baseUrl}${url}`);
  expect(response.status).toBe(200);
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, contentType: response.headers.get('content-type') ?? '' };
}

function expectPng(buffer: Buffer, minBytes = 5000): void {
  expect(buffer.length).toBeGreaterThan(minBytes);
  expect([...buffer.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
}

describe('REST API + SQLite persistence + LAN network + PIN gate', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await makeTestApp({ seed: true });
  }, 60_000);

  afterAll(async () => {
    await t?.cleanup();
  });

  it('auto-seeds the showcase project on first boot with real generated PNG assets', async () => {
    const projects = await api<any>(t.baseUrl, 'GET', '/api/projects');
    expect(projects.status).toBe(200);
    expect(projects.body.projects.length).toBeGreaterThanOrEqual(1);
    const seed = projects.body.projects.find((p: any) => p.title.includes('霓虹回响'));
    expect(seed).toBeTruthy();
    expect(seed.shotCount).toBeGreaterThanOrEqual(6);
    expect(seed.assetCount).toBeGreaterThanOrEqual(8);
    expect(seed.coverImageUrl).toMatch(/^\/media\/.+\.png$/);

    const bundleRes = await api<any>(t.baseUrl, 'GET', `/api/projects/${seed.id}`);
    expect(bundleRes.status).toBe(200);
    const bundle = bundleRes.body;
    for (const key of ['project', 'episodes', 'scenes', 'assets', 'shots', 'pins', 'activities', 'chatMessages']) {
      expect(bundle).toHaveProperty(key);
    }
    expect(bundle.episodes).toHaveLength(1);
    expect(bundle.scenes.length).toBe(3);
    expect(bundle.assets.filter((a: any) => a.type === 'character')).toHaveLength(3);
    expect(bundle.assets.filter((a: any) => a.type === 'scene').length).toBeGreaterThanOrEqual(3);
    expect(bundle.assets.filter((a: any) => a.type === 'prop').length).toBeGreaterThanOrEqual(2);
    expect(bundle.assets.some((a: any) => a.wardrobes.length >= 2)).toBe(true);
    expect(bundle.shots).toHaveLength(6);
    expect(bundle.pins.length).toBeGreaterThanOrEqual(2);
    expect(bundle.chatMessages.length).toBeGreaterThanOrEqual(1);
    expect(bundle.activities.length).toBeGreaterThanOrEqual(1);

    // Seeded first frames and character reference cards must be real PNGs.
    const frameShot = bundle.shots.find((s: any) => s.startFrameUrl);
    expect(frameShot).toBeTruthy();
    const frame = await fetchMedia(t.baseUrl, frameShot.startFrameUrl);
    expect(frame.contentType).toContain('image/png');
    expectPng(frame.buffer);
    const cardAsset = bundle.assets.find((a: any) => a.referenceImageUrl);
    expect(cardAsset).toBeTruthy();
    const card = await fetchMedia(t.baseUrl, cardAsset.referenceImageUrl);
    expectPng(card.buffer);

    // Seeded shots already have staged collaboration metadata.
    expect(bundle.shots.some((s: any) => s.status === 'approved')).toBe(true);
  });

  it('reports health, LAN info, offline QR SVG and actor identity', async () => {
    const health = await api<any>(t.baseUrl, 'GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ ok: true, version: '0.1.0' });
    expect(typeof health.body.ffmpegAvailable).toBe('boolean');

    const net = await api<any>(t.baseUrl, 'GET', '/api/network/info');
    expect(net.status).toBe(200);
    expect(net.body.port).toBeGreaterThan(0);
    expect(Array.isArray(net.body.addresses)).toBe(true);
    for (const addr of net.body.addresses) {
      expect(addr).toHaveProperty('name');
      expect(addr).toHaveProperty('address');
      expect(addr.url).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/);
    }
    expect(net.body.preferredUrl).toMatch(/^http:\/\/.+:\d+$/);
    expect(net.body.qrSvgDataUrl).toMatch(/^data:image\/svg\+xml/);
    const decoded = Buffer.from(
      net.body.qrSvgDataUrl.split(',')[1] ?? '',
      net.body.qrSvgDataUrl.includes(';base64') ? 'base64' : 'utf8',
    ).toString('utf8');
    expect(decoded).toContain('<svg');
    expect(net.body.roomPinEnabled).toBe(false);
    expect(typeof net.body.connectedClients).toBe('number');
  });

  it('supports the full Project → Episode → Scene → Asset → Shot → Pin CRUD flow with monotonic revision', async () => {
    const director = actorHeaders('导演·小周', 'director', '#F59E0B');
    const created = await api<any>(t.baseUrl, 'POST', '/api/projects', {
      headers: director,
      body: {
        title: '测试短剧：雾港来信',
        logline: '一封来自雾港的旧信，让两名陌生人被迫联手。',
        genre: '悬疑',
        visualStyle: 'modern-urban-cinematic',
        aspectRatio: '9:16',
      },
    });
    expect(created.status).toBe(201);
    const project = created.body.project;
    const bundle = created.body.bundle;
    expect(project.title).toBe('测试短剧：雾港来信');
    expect(project.revision).toBe(1);
    expect(bundle.episodes).toHaveLength(1);
    expect(bundle.episodes[0].episodeNumber).toBe(1);

    let lastRevision = project.revision;
    const expectRevision = (rev: number): void => {
      expect(rev).toBeGreaterThan(lastRevision);
      lastRevision = rev;
    };

    // PATCH project
    const patchedProject = await api<any>(t.baseUrl, 'PATCH', `/api/projects/${project.id}`, {
      headers: director,
      body: { logline: '更新后的故事梗概', visualStyle: 'retro-hongkong-film' },
    });
    expect(patchedProject.status).toBe(200);
    expect(patchedProject.body.project.logline).toBe('更新后的故事梗概');
    expect(patchedProject.body.project.visualStyle).toBe('retro-hongkong-film');

    // Episode CRUD
    const episodeRes = await api<any>(t.baseUrl, 'POST', `/api/projects/${project.id}/episodes`, {
      headers: director,
      body: { title: '第02集 · 雾中信号', synopsis: '新角色登场', bgmVolume: 0.65 },
    });
    expect(episodeRes.status).toBe(201);
    const episode = episodeRes.body.episode;
    expect(episode.title).toBe('第02集 · 雾中信号');
    expect(episode.episodeNumber).toBe(2);
    expectRevision(episodeRes.body.revision);

    const patchedEpisode = await api<any>(t.baseUrl, 'PATCH', `/api/episodes/${episode.id}`, {
      headers: director,
      body: { title: '第02集 · 雾中信号（修订）', synopsis: '修订梗概' },
    });
    expect(patchedEpisode.status).toBe(200);
    expect(patchedEpisode.body.episode.title).toBe('第02集 · 雾中信号（修订）');
    expectRevision(patchedEpisode.body.revision);

    // Scene CRUD + reorder
    const sceneA = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episode.id}/scenes`, {
      headers: director,
      body: {
        heading: '第1场 内景 雾港邮局 夜',
        location: '雾港邮局',
        timeOfDay: '夜',
        action: '昏黄吊灯下，一封没有邮戳的信静静躺在柜台。',
        dialogueLines: [{ speaker: '沈雾', emotion: '警惕', text: '这封信是谁送来的？' }],
      },
    });
    expect(sceneA.status).toBe(201);
    expect(sceneA.body.scene.orderIndex).toBe(0);
    expect(sceneA.body.scene.dialogueLines[0].speaker).toBe('沈雾');
    expectRevision(sceneA.body.revision);

    const sceneB = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episode.id}/scenes`, {
      headers: director,
      body: {
        heading: '第2场 外景 雾港码头 夜',
        location: '雾港码头',
        timeOfDay: '夜',
        action: '浓雾中汽笛长鸣，江面灯光摇曳。',
      },
    });
    expect(sceneB.status).toBe(201);
    expectRevision(sceneB.body.revision);

    const scenePatch = await api<any>(t.baseUrl, 'PATCH', `/api/scenes/${sceneA.body.scene.id}`, {
      headers: director,
      body: { action: '昏黄吊灯下，信封上的火漆印开始渗出血色。', hookTag: '火漆印' },
    });
    expect(scenePatch.status).toBe(200);
    expect(scenePatch.body.scene.hookTag).toBe('火漆印');
    expectRevision(scenePatch.body.revision);

    const reorderedScenes = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episode.id}/scenes/reorder`,
      {
        headers: director,
        body: { ids: [sceneB.body.scene.id, sceneA.body.scene.id] },
      },
    );
    expect(reorderedScenes.status).toBe(200);
    expect(reorderedScenes.body.scenes.map((s: any) => s.id)).toEqual([
      sceneB.body.scene.id,
      sceneA.body.scene.id,
    ]);
    expect(reorderedScenes.body.scenes[0].orderIndex).toBe(0);
    expectRevision(reorderedScenes.body.revision);

    // Asset CRUD + generate-image
    const assetRes = await api<any>(t.baseUrl, 'POST', `/api/projects/${project.id}/assets`, {
      headers: director,
      body: {
        type: 'character',
        name: '沈雾',
        summary: '雾港邮局夜班局长',
        appearancePrompt: '四十岁内敛男性，深灰长呢大衣，银框眼镜',
        voiceProfile: '低沉平静的成熟男声',
        wardrobes: [{ name: '夜班大衣', description: '深灰长呢大衣 + 黄铜纽扣' }],
        tags: ['主角'],
      },
    });
    expect(assetRes.status).toBe(201);
    const asset = assetRes.body.asset;
    expect(asset.updatedBy).toBe('导演·小周');
    expect(asset.consistencySeed.length).toBeGreaterThan(0);
    expectRevision(assetRes.body.revision);

    const patchedAsset = await api<any>(t.baseUrl, 'PATCH', `/api/assets/${asset.id}`, {
      headers: director,
      body: { summary: '雾港邮局夜班局长 · 神秘失踪者', tags: ['主角', '修订'] },
    });
    expect(patchedAsset.status).toBe(200);
    expect(patchedAsset.body.asset.summary).toContain('神秘失踪者');
    expectRevision(patchedAsset.body.revision);

    const imgRes = await api<any>(t.baseUrl, 'POST', `/api/assets/${asset.id}/generate-image`, {
      headers: director,
    });
    expect(imgRes.status).toBe(200);
    expect(imgRes.body.asset.referenceImageUrl).toBe(imgRes.body.imageUrl);
    expect(imgRes.body.imageUrl).toMatch(/^\/media\/.*\.png$/);
    expectRevision(imgRes.body.revision);
    const card = await fetchMedia(t.baseUrl, imgRes.body.imageUrl);
    expectPng(card.buffer, 8000);

    // Shot CRUD + claim + reorder
    const shotDraft = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episode.id}/shots`, {
      headers: director,
      body: {
        sceneId: sceneA.body.scene.id,
        title: '柜台前的血色火漆',
        shotSize: 'MS',
        cameraMove: 'push_in',
        durationSec: 3.2,
        visualPrompt: '昏暗邮局柜台，沈雾低头凝视渗出血色的火漆印',
        dialogue: '这封信……不是寄给我的。',
        emotion: '警惕',
        boundAssetIds: [asset.id],
      },
    });
    expect(shotDraft.status).toBe(201);
    const shot = shotDraft.body.shot;
    expect(shot.status).toBe('draft');
    expect(shot.version).toBe(1);
    expectRevision(shotDraft.body.revision);

    const patchedShot = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${shot.id}`, {
      headers: director,
      body: { visualPrompt: '昏暗邮局柜台，沈雾推了推眼镜，火漆印在灯下泛着血光' },
    });
    expect(patchedShot.status).toBe(200);
    expect(patchedShot.body.shot.version).toBe(2);
    expectRevision(patchedShot.body.revision);

    const claimed = await api<any>(t.baseUrl, 'POST', `/api/shots/${shot.id}/claim`, {
      headers: director,
      body: { assigneeName: '分镜师·阿树', assigneeRole: 'storyboard' },
    });
    expect(claimed.status).toBe(200);
    expect(claimed.body.shot.status).toBe('in_progress');
    expect(claimed.body.shot.assigneeName).toBe('分镜师·阿树');
    expect(claimed.body.shot.assigneeRole).toBe('storyboard');
    expect(claimed.body.shot.version).toBe(3);
    expectRevision(claimed.body.revision);

    const shotSecond = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episode.id}/shots`, {
      headers: director,
      body: { sceneId: sceneB.body.scene.id, title: '雾港码头远景', shotSize: 'EWS', durationSec: 2.5 },
    });
    expect(shotSecond.status).toBe(201);
    const reorderedShots = await api<any>(
      t.baseUrl,
      'POST',
      `/api/episodes/${episode.id}/shots/reorder`,
      {
        headers: director,
        body: { ids: [shotSecond.body.shot.id, shot.id] },
      },
    );
    expect(reorderedShots.status).toBe(200);
    expect(reorderedShots.body.shots.map((s: any) => s.id)).toEqual([
      shotSecond.body.shot.id,
      shot.id,
    ]);
    expectRevision(reorderedShots.body.revision);

    // Pin CRUD
    const pinRes = await api<any>(t.baseUrl, 'POST', `/api/shots/${shot.id}/pins`, {
      headers: director,
      body: {
        frameTarget: 'start',
        xPercent: 46,
        yPercent: 33,
        content: '火漆印颜色需更暗，避免抢焦',
      },
    });
    expect(pinRes.status).toBe(201);
    const pin = pinRes.body.pin;
    expect(pin.shotId).toBe(shot.id);
    expect(pin.resolved).toBe(false);
    expectRevision(pinRes.body.revision);

    const updatedPin = await api<any>(t.baseUrl, 'PATCH', `/api/pins/${pin.id}`, {
      headers: director,
      body: { resolved: true, content: '已加深火漆印色彩' },
    });
    expect(updatedPin.status).toBe(200);
    expect(updatedPin.body.pin.resolved).toBe(true);
    expectRevision(updatedPin.body.revision);

    const deletedPin = await api<any>(t.baseUrl, 'DELETE', `/api/pins/${pin.id}`, {
      headers: director,
    });
    expect(deletedPin.status).toBe(200);
    expect(deletedPin.body).toMatchObject({ ok: true, deletedId: pin.id });
    expectRevision(deletedPin.body.revision);

    // Deletions
    const delShot = await api<any>(t.baseUrl, 'DELETE', `/api/shots/${shotSecond.body.shot.id}`, {
      headers: director,
    });
    expect(delShot.status).toBe(200);
    expect(delShot.body).toMatchObject({ ok: true, deletedId: shotSecond.body.shot.id });
    expectRevision(delShot.body.revision);

    const delScene = await api<any>(t.baseUrl, 'DELETE', `/api/scenes/${sceneB.body.scene.id}`, {
      headers: director,
    });
    expect(delScene.status).toBe(200);
    expectRevision(delScene.body.revision);

    const delAsset = await api<any>(t.baseUrl, 'DELETE', `/api/assets/${asset.id}`, {
      headers: director,
    });
    expect(delAsset.status).toBe(200);
    expectRevision(delAsset.body.revision);

    const storedProject = await api<any>(t.baseUrl, 'GET', `/api/projects/${project.id}`);
    expect(storedProject.status).toBe(200);
    expect(storedProject.body.project.revision).toBe(lastRevision);

    const delEpisode = await api<any>(t.baseUrl, 'DELETE', `/api/episodes/${episode.id}`, {
      headers: director,
    });
    expect(delEpisode.status).toBe(200);
    expect(delEpisode.body).toMatchObject({ ok: true, deletedId: episode.id });
    expectRevision(delEpisode.body.revision);

    const delProject = await api<any>(t.baseUrl, 'DELETE', `/api/projects/${project.id}`, {
      headers: director,
    });
    expect(delProject.status).toBe(200);
    expect(delProject.body).toEqual({ ok: true, deletedId: project.id });
    const missing = await api<any>(t.baseUrl, 'GET', `/api/projects/${project.id}`);
    expect(missing.status).toBe(404);
  }, 60_000);

  it('validates payloads with shared Zod schemas and decodes URI-encoded Chinese actor headers', async () => {
    const invalid = await api<any>(t.baseUrl, 'POST', '/api/projects', {
      headers: actorHeaders('编剧·小满', 'writer', '#38BDF8'),
      body: { title: '' },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.code).toBe('VALIDATION_ERROR');

    const ok = await api<any>(t.baseUrl, 'POST', '/api/projects', {
      headers: actorHeaders('编剧·小满', 'writer', '#38BDF8'),
      body: { title: '演员头解码测试', aspectRatio: '16:9' },
    });
    expect(ok.status).toBe(201);
    const projectId = ok.body.project.id;
    const asset = await api<any>(t.baseUrl, 'POST', `/api/projects/${projectId}/assets`, {
      headers: actorHeaders('美术·阿青', 'artist', '#F472B6'),
      body: { type: 'prop', name: '旧怀表' },
    });
    expect(asset.status).toBe(201);
    expect(asset.body.asset.updatedBy).toBe('美术·阿青');
    expect(asset.body.asset.consistencySeed.length).toBeGreaterThan(0);
    await api(t.baseUrl, 'DELETE', `/api/projects/${projectId}`);
  });

  it('runs offline AI script breakdown + polish and generates real start-frame PNGs', async () => {
    const created = await api<any>(t.baseUrl, 'POST', '/api/projects', {
      headers: actorHeaders('总导演·林', 'director'),
      body: { title: 'AI拆解测试', visualStyle: 'anime-cel-shaded', aspectRatio: '16:9' },
    });
    const projectId = created.body.project.id;
    const script = `第1场 内景 旧城当铺 夜
暴雨敲打玻璃。林晚站在柜台后擦拭一枚银色记忆晶片。
林晚：（低声）这枚晶片，不该出现在这里。
陆沉推门而入，收起黑伞，雨水顺着风衣滴落。
陆沉：把它交给我，我可以告诉你十年前的真相。

第2场 外景 霓虹天桥 夜
雨幕中霓虹闪烁，林晚握着黑伞和记忆晶片快步走上天桥。
陆沉：别动——把记忆晶片交出来。
林晚：除非你先把契约给我。`;

    const breakdown = await api<any>(t.baseUrl, 'POST', `/api/projects/${projectId}/ai/breakdown`, {
      headers: actorHeaders('总导演·林', 'director'),
      body: {
        scriptText: script,
        episodeTitle: '第01集 · 雨夜契约',
        autoCreateAssets: true,
        autoCreateShots: true,
      },
    });
    expect(breakdown.status).toBe(200);
    const result = breakdown.body;
    expect(result.engine).toBe('local_studio');
    expect(result.episode.title).toBe('第01集 · 雨夜契约');
    expect(result.scenes.length).toBeGreaterThanOrEqual(2);
    expect(result.scenes[0].dialogueLines.length).toBeGreaterThanOrEqual(1);
    const names = result.createdAssets.map((a: any) => a.name);
    expect(names).toContain('林晚');
    expect(names).toContain('陆沉');
    expect(names).toContain('记忆晶片');
    expect(result.createdShots.length).toBeGreaterThanOrEqual(4);
    expect(result.revision).toBeGreaterThan(1);

    for (const shot of result.createdShots) {
      expect(shot.startFrameUrl).toMatch(/^\/media\/.*\.png$/);
      expect(shot.version).toBe(2);
      expect(shot.boundAssetIds.length).toBeGreaterThan(0);
      expect(shot.shotSize).toBeTruthy();
      expect(shot.cameraMove).toBeTruthy();
    }
    const firstShot = result.createdShots[0];
    const frame = await fetchMedia(t.baseUrl, firstShot.startFrameUrl);
    expectPng(frame.buffer, 6000);

    // Re-running with ?episodeId= replaces scenes/shots of that episode.
    const episodeId = result.episode.id;
    const rerun = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${projectId}/ai/breakdown?episodeId=${episodeId}`,
      {
        headers: actorHeaders('总导演·林', 'director'),
        body: {
          scriptText:
            '第1场 内景 旧城当铺 夜\n林晚：（低声）这枚晶片，不该出现在这里。\n陆沉：把它交给我。',
          autoCreateAssets: true,
          autoCreateShots: true,
        },
      },
    );
    expect(rerun.status).toBe(200);
    expect(rerun.body.episode.id).toBe(episodeId);
    expect(rerun.body.createdAssets).toHaveLength(0);
    expect(rerun.body.scenes.length).toBeGreaterThanOrEqual(1);
    expect(rerun.body.createdShots.length).toBeGreaterThanOrEqual(1);

    const bundle = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    expect(bundle.body.scenes).toHaveLength(rerun.body.scenes.length);
    expect(bundle.body.shots).toHaveLength(rerun.body.createdShots.length);
    expect(bundle.body.project.revision).toBe(rerun.body.revision);

    const polish = await api<any>(
      t.baseUrl,
      'POST',
      `/api/projects/${projectId}/ai/polish-script`,
      {
        headers: actorHeaders('总导演·林', 'director'),
        body: { text: script, instruction: '增强节奏与画面感' },
      },
    );
    expect(polish.status).toBe(200);
    expect(polish.body.engine).toBe('local_studio');
    expect(polish.body.polishedText.length).toBeGreaterThan(script.length / 2);
    expect(Array.isArray(polish.body.highlights)).toBe(true);
    expect(polish.body.highlights.length).toBeGreaterThan(0);

    await api(t.baseUrl, 'DELETE', `/api/projects/${projectId}`);
  }, 60_000);

  it('handles multipart upload, safe media serving and HTTP Range 206', async () => {
    const png = Buffer.from(
      // 1x1 transparent PNG
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), '测试封面.png');
    const upload = await api<any>(t.baseUrl, 'POST', '/api/upload', { body: form });
    expect(upload.status).toBe(201);
    expect(upload.body.url).toMatch(/^\/media\/.+\.png$/);
    expect(upload.body.filename).toBeTruthy();
    expect(upload.body.mimeType).toBe('image/png');
    expect(upload.body.size).toBe(png.length);

    const full = await fetch(`${t.baseUrl}${upload.body.url}`);
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await full.arrayBuffer()).equals(png)).toBe(true);

    const partial = await fetch(`${t.baseUrl}${upload.body.url}`, {
      headers: { Range: 'bytes=0-9' },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(`bytes 0-9/${png.length}`);
    expect(partial.headers.get('content-length')).toBe('10');
    const partialBytes = Buffer.from(await partial.arrayBuffer());
    expect(partialBytes.equals(png.subarray(0, 10))).toBe(true);

    const suffix = await fetch(`${t.baseUrl}${upload.body.url}`, {
      headers: { Range: 'bytes=-5' },
    });
    expect(suffix.status).toBe(206);
    expect(Buffer.from(await suffix.arrayBuffer()).equals(png.subarray(png.length - 5))).toBe(true);

    const unsatisfied = await fetch(`${t.baseUrl}${upload.body.url}`, {
      headers: { Range: `bytes=${png.length + 10}-` },
    });
    expect(unsatisfied.status).toBe(416);
    expect(unsatisfied.headers.get('content-range')).toBe(`bytes */${png.length}`);

    // Reject unsafe extension and traversal attempts.
    const badForm = new FormData();
    badForm.append('file', new Blob(['<script>alert(1)</script>']), 'evil.html');
    const badUpload = await api<any>(t.baseUrl, 'POST', '/api/upload', { body: badForm });
    expect(badUpload.status).toBe(400);
    expect(badUpload.body.code).toBe('UNSUPPORTED_FILE_TYPE');

    const traversal = await api<any>(t.baseUrl, 'GET', '/media/..%2Fpackage.json');
    expect([400, 404]).toContain(traversal.status);

    const missing = await api<any>(t.baseUrl, 'GET', '/media/not-found-file.png');
    expect(missing.status).toBe(404);
  });

  it('gates API + media behind an optional room PIN and allows verify/exempt routes', async () => {
    const set = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      body: { pin: '2580' },
    });
    expect(set.status).toBe(200);
    expect(set.body).toEqual({ ok: true, roomPinEnabled: true });

    // Exempt routes stay open.
    expect((await api<any>(t.baseUrl, 'GET', '/api/health')).status).toBe(200);
    const info = await api<any>(t.baseUrl, 'GET', '/api/network/info');
    expect(info.status).toBe(200);
    expect(info.body.roomPinEnabled).toBe(true);
    const verifyOk = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
      body: { pin: '2580' },
    });
    expect(verifyOk.status).toBe(200);
    expect(verifyOk.body).toEqual({ ok: true });
    const verifyBad = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
      body: { pin: '0000' },
    });
    expect(verifyBad.status).toBe(401);
    expect(verifyBad.body).toEqual({ ok: false, error: 'PIN 码错误' });

    // Gated routes reject missing or wrong PIN.
    const blocked = await api<any>(t.baseUrl, 'GET', '/api/projects');
    expect(blocked.status).toBe(401);
    expect(blocked.body).toEqual({ error: 'Room PIN required', code: 'PIN_REQUIRED' });
    const wrong = await api<any>(t.baseUrl, 'GET', '/api/projects', {
      headers: { 'x-room-pin': '9999' },
    });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('PIN_REQUIRED');

    // Header and query string both work.
    const withHeader = await api<any>(t.baseUrl, 'GET', '/api/projects', {
      headers: { 'x-room-pin': '2580' },
    });
    expect(withHeader.status).toBe(200);
    const withQuery = await api<any>(t.baseUrl, 'GET', '/api/projects?pin=2580');
    expect(withQuery.status).toBe(200);
    const mediaBlocked = await api<any>(t.baseUrl, 'GET', '/media/none.png');
    expect(mediaBlocked.status).toBe(401);

    // Invalid PIN format is rejected by shared schema (with valid current PIN).
    const badFormat = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: { 'x-room-pin': '2580' },
      body: { pin: 'abc' },
    });
    expect(badFormat.status).toBe(400);

    // Disable the gate again.
    const disable = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: { 'x-room-pin': '2580' },
      body: { pin: null },
    });
    expect(disable.status).toBe(200);
    expect(disable.body).toEqual({ ok: true, roomPinEnabled: false });
    expect((await api<any>(t.baseUrl, 'GET', '/api/projects')).status).toBe(200);
    const verifyWhenDisabled = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
      body: { pin: '0000' },
    });
    expect(verifyWhenDisabled.status).toBe(200);
    expect(verifyWhenDisabled.body).toEqual({ ok: true });
  });

  it('masks provider API keys, preserves saved secrets on empty input and tests endpoints locally', async () => {
    const defaults = await api<any>(t.baseUrl, 'GET', '/api/settings/providers');
    expect(defaults.status).toBe(200);
    expect(defaults.body.mode).toBe('local_studio');
    for (const kind of ['llm', 'image', 'video', 'tts']) {
      expect(defaults.body[kind]).toMatchObject({
        enabled: false,
        apiKeyMasked: '',
        hasApiKey: false,
      });
      expect(typeof defaults.body[kind].baseUrl).toBe('string');
      expect(typeof defaults.body[kind].model).toBe('string');
    }

    const secret = 'sk-test-secret-1234567890';
    const updated = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      body: {
        mode: 'hybrid',
        llm: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: secret },
        image: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        video: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        tts: { enabled: true, baseUrl: 'https://tts.example.com/v1', model: 'tts-1', apiKey: 'tts-secret-abcdef', defaultVoice: 'alloy' },
      },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.mode).toBe('hybrid');
    expect(updated.body.llm.hasApiKey).toBe(true);
    expect(updated.body.llm.apiKeyMasked).toBeTruthy();
    expect(updated.body.llm.apiKeyMasked).not.toBe(secret);
    expect(updated.text).not.toContain(secret);
    expect(updated.body.tts.hasApiKey).toBe(true);
    expect(updated.body.tts.apiKeyMasked).not.toBe('tts-secret-abcdef');
    const firstMask = updated.body.llm.apiKeyMasked;

    // PUT again with empty apiKey keeps the stored secret.
    const kept = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      body: {
        mode: 'hybrid',
        llm: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', apiKey: '' },
        image: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        video: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        tts: { enabled: true, baseUrl: 'https://tts.example.com/v1', model: 'tts-1', apiKey: '', defaultVoice: 'nova' },
      },
    });
    expect(kept.status).toBe(200);
    expect(kept.body.llm.hasApiKey).toBe(true);
    expect(kept.body.llm.apiKeyMasked).toBe(firstMask);
    expect(kept.body.tts.hasApiKey).toBe(true);
    expect(kept.body.tts.apiKeyMasked).not.toBe('');
    expect(kept.body.tts.defaultVoice).toBe('nova');

    // Test local fallback for a disabled provider kind.
    const localTest = await api<any>(t.baseUrl, 'POST', '/api/settings/providers/test', {
      body: { kind: 'image' },
    });
    expect(localTest.status).toBe(200);
    expect(localTest.body.ok).toBe(true);
    expect(typeof localTest.body.message).toBe('string');
    expect(typeof localTest.body.latencyMs).toBe('number');

    // Invalid base URL fails cleanly without outbound call.
    const invalidUrl = await api<any>(t.baseUrl, 'PUT', '/api/settings/providers', {
      body: {
        mode: 'hybrid',
        llm: { enabled: true, baseUrl: 'ftp://bad-url', model: 'x', apiKey: '' },
        image: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        video: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        tts: { enabled: false, baseUrl: '', model: '', apiKey: '', defaultVoice: '' },
      },
    });
    expect(invalidUrl.status).toBe(200);
    const badTest = await api<any>(t.baseUrl, 'POST', '/api/settings/providers/test', {
      body: { kind: 'llm' },
    });
    expect(badTest.status).toBe(200);
    expect(badTest.body.ok).toBe(false);
    expect(badTest.body.message).toContain('Base URL');

    const badKind = await api<any>(t.baseUrl, 'POST', '/api/settings/providers/test', {
      body: { kind: 'unknown' },
    });
    expect(badKind.status).toBe(400);

    // Reset for any following tests.
    await api(t.baseUrl, 'PUT', '/api/settings/providers', {
      body: {
        mode: 'local_studio',
        llm: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        image: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        video: { enabled: false, baseUrl: '', model: '', apiKey: '' },
        tts: { enabled: false, baseUrl: '', model: '', apiKey: '', defaultVoice: '' },
      },
    });
  });

  it('enforces LAN-only CORS, rejects forged uploads, handles zero-byte Range and prunes orphan media', async () => {
    const evil = await fetch(`${t.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evil.status).toBe(200);
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();

    const lan = await fetch(`${t.baseUrl}/api/health`, {
      headers: { Origin: 'http://192.168.1.50:3456' },
    });
    expect(lan.status).toBe(200);
    expect(lan.headers.get('access-control-allow-origin')).toBe('http://192.168.1.50:3456');

    const preflight = await fetch(`${t.baseUrl}/api/assets/example`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://192.168.1.50:3456',
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'content-type,x-lock-force,x-actor-id,x-actor-name,x-actor-role',
      },
    });
    expect([200, 204]).toContain(preflight.status);
    expect((preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase()).toContain('x-lock-force');

    // Forged PNG (text content with .png extension) must fail magic-byte validation.
    const forgedForm = new FormData();
    forgedForm.append('file', new Blob(['<html>not a png</html>'], { type: 'image/png' }), 'fake.png');
    const forged = await api<any>(t.baseUrl, 'POST', '/api/upload', { body: forgedForm });
    expect(forged.status).toBe(400);
    expect(forged.body.code).toBe('INVALID_FILE_CONTENT');

    // Zero-byte file with suffix range must return 416 instead of throwing ERR_OUT_OF_RANGE.
    const empty = t.instance.media.saveBuffer(Buffer.alloc(0), '.png', 'empty-');
    try {
      const zeroRange = await fetch(`${t.baseUrl}${empty.url}`, {
        headers: { Range: 'bytes=-10' },
      });
      expect(zeroRange.status).toBe(416);
      expect(zeroRange.headers.get('content-range')).toBe('bytes */0');
      const stillAlive = await api<any>(t.baseUrl, 'GET', '/api/health');
      expect(stillAlive.status).toBe(200);
    } finally {
      t.instance.media.deleteByFilename(empty.filename);
    }

    // GC removes old orphan files but protects fresh uploads unless forced.
    const oldOrphan = t.instance.media.saveBuffer(Buffer.from('old orphan'), '.png', 'orphan-old-');
    const freshOrphan = t.instance.media.saveBuffer(Buffer.from('fresh orphan'), '.png', 'orphan-fresh-');
    const oldTime = new Date(Date.now() - 60 * 60 * 1000);
    utimesSync(oldOrphan.filePath, oldTime, oldTime);

    // GC must also protect Wave 2A media: episode BGM, wardrobe images, historical takes.
    const projectsRes = await api<any>(t.baseUrl, 'GET', '/api/projects');
    const seededProject = projectsRes.body.projects[0];
    const seededBundleRes = await api<any>(t.baseUrl, 'GET', `/api/projects/${seededProject.id}`);
    const seededBundle = seededBundleRes.body;
    const gcEpisode = seededBundle.episodes[0];
    const gcAsset = seededBundle.assets[0];
    const gcShot = seededBundle.shots[0];
    const gcHeaders = actorHeaders('导演·小周');
    const protectedBgm = t.instance.media.saveBuffer(Buffer.from('protected bgm'), '.mp3', 'bgm-');
    const protectedWardrobe = t.instance.media.saveBuffer(
      Buffer.from('protected wardrobe'),
      '.png',
      'wardrobe-',
    );
    const protectedTake = t.instance.media.saveBuffer(Buffer.from('protected take'), '.png', 'take-');
    const bgmPatch = await api<any>(t.baseUrl, 'PATCH', `/api/episodes/${gcEpisode.id}`, {
      headers: gcHeaders,
      body: { bgmUrl: protectedBgm.url },
    });
    expect(bgmPatch.status).toBe(200);
    const wardrobePatch = await api<any>(t.baseUrl, 'PATCH', `/api/assets/${gcAsset.id}`, {
      headers: gcHeaders,
      body: {
        wardrobes: [{ name: 'GC 保护造型', description: '', imageUrl: protectedWardrobe.url }],
      },
    });
    expect(wardrobePatch.status).toBe(200);
    t.instance.store.appendShotMediaTake(
      gcShot.id,
      { kind: 'video', url: protectedTake.url, engine: 'local_studio' },
      '导演·小周',
    );
    const clearCurrentTake = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${gcShot.id}`, {
      headers: gcHeaders,
      body: { videoUrl: null },
    });
    expect(clearCurrentTake.status).toBe(200);
    expect(clearCurrentTake.body.shot.videoUrl).toBeUndefined();
    expect(
      clearCurrentTake.body.shot.mediaHistory.some((take: any) => take.url === protectedTake.url),
    ).toBe(true);

    const gcDefault = await api<any>(t.baseUrl, 'POST', '/api/system/media/gc');
    expect(gcDefault.status).toBe(200);
    expect(gcDefault.body.removedCount).toBeGreaterThanOrEqual(1);
    expect(gcDefault.body.freedBytes).toBeGreaterThanOrEqual(Buffer.byteLength('old orphan'));
    expect(t.instance.media.existsForUrl(oldOrphan.url)).toBe(false);
    expect(t.instance.media.existsForUrl(freshOrphan.url)).toBe(true);

    const gcAll = await api<any>(t.baseUrl, 'POST', '/api/system/media/gc', {
      body: { minAgeMs: 0 },
    });
    expect(gcAll.status).toBe(200);
    expect(t.instance.media.existsForUrl(freshOrphan.url)).toBe(false);
    expect(t.instance.media.existsForUrl(protectedBgm.url)).toBe(true);
    expect(t.instance.media.existsForUrl(protectedWardrobe.url)).toBe(true);
    expect(t.instance.media.existsForUrl(protectedTake.url)).toBe(true);
  });

  it('rate limits repeated verify-pin failures per source IP', async () => {
    const rateApp = await makeTestApp({ seed: false });
    try {
      const set = await api<any>(rateApp.baseUrl, 'POST', '/api/network/pin', {
        body: { pin: '2580' },
      });
      expect(set.status).toBe(200);

      for (let i = 0; i < 12; i += 1) {
        const wrong = await api<any>(rateApp.baseUrl, 'POST', '/api/network/verify-pin', {
          body: { pin: '0000' },
        });
        expect(wrong.status).toBe(401);
      }
      const blocked = await api<any>(rateApp.baseUrl, 'POST', '/api/network/verify-pin', {
        body: { pin: '2580' },
      });
      expect(blocked.status).toBe(429);
      expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');
    } finally {
      await rateApp.cleanup();
    }
  });
});
