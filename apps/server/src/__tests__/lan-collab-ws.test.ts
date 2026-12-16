import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  actorHeaders,
  connectWs,
  makeTestApp,
  sleep,
  type TestApp,
  type TestWsClient,
} from './helpers.js';

describe('LAN realtime collaboration hub (WebSocket) + HTTP event broadcasting', () => {
  let t: TestApp;
  let projectId: string;
  let episodeId: string;
  let sceneId: string;
  let shotId: string;
  let assetId: string;
  let initialRevision: number;

  const DIRECTOR_ID = 'dir-ws-1';
  const ARTIST_ID = 'art-ws-1';
  const directorHeaders = actorHeaders('总导演·林', 'director', '#F59E0B', DIRECTOR_ID);
  const artistHeaders = actorHeaders('美术·阿青', 'artist', '#F472B6', ARTIST_ID);

  let director: TestWsClient;
  let artist: TestWsClient;

  beforeAll(async () => {
    t = await makeTestApp({ seed: true, lockTtlMs: 450, heartbeatMs: 10_000 });
    const projectsRes = await api<any>(t.baseUrl, 'GET', '/api/projects');
    const seed = projectsRes.body.projects.find((p: any) => p.title.includes('霓虹回响')) ?? projectsRes.body.projects[0];
    projectId = seed.id;
    const bundleRes = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    const bundle = bundleRes.body;
    initialRevision = bundle.project.revision;
    episodeId = bundle.episodes[0].id;
    sceneId = bundle.scenes[0].id;
    shotId = bundle.shots[0].id;
    assetId = bundle.assets[0].id;

    director = await connectWs(t.wsUrl, {
      projectId,
      name: '总导演·林',
      role: 'director',
      color: '#F59E0B',
      clientId: DIRECTOR_ID,
    });
    await director.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.peers.length === 1 &&
        m.payload.peers[0].clientId === DIRECTOR_ID,
    );

    artist = await connectWs(t.wsUrl, {
      projectId,
      name: '美术·阿青',
      role: 'artist',
      color: '#F472B6',
      clientId: ARTIST_ID,
    });
    await director.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.peers.length === 2 &&
        m.payload.peers.some((p: any) => p.clientId === ARTIST_ID),
    );
    await artist.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.peers.length === 2 &&
        m.payload.peers.some((p: any) => p.clientId === DIRECTOR_ID),
    );
  }, 60_000);

  afterAll(async () => {
    await Promise.allSettled([director?.close(), artist?.close()]);
    await t?.cleanup();
  });

  it('synchronizes presence:state to all peers and propagates presence:update', async () => {
    const state = await artist.waitFor(
      (m) => m.type === 'presence:state' && m.payload.peers.length === 2,
    );
    const dirPeer = state.payload.peers.find((p: any) => p.clientId === DIRECTOR_ID);
    const artPeer = state.payload.peers.find((p: any) => p.clientId === ARTIST_ID);
    expect(dirPeer).toMatchObject({ name: '总导演·林', role: 'director', color: '#F59E0B' });
    expect(artPeer).toMatchObject({ name: '美术·阿青', role: 'artist', color: '#F472B6' });
    expect(state.payload.locks).toEqual([]);
    expect(state.payload.serverRevision).toBe(initialRevision);

    director.clearMessages();
    artist.clearMessages();
    director.send({
      type: 'presence:update',
      payload: {
        activeTab: 'storyboard',
        activeEpisodeId: episodeId,
        activeEntityType: 'shot',
        activeEntityId: shotId,
      },
    });
    for (const client of [director, artist]) {
      const updated = await client.waitFor(
        (m) =>
          m.type === 'presence:state' &&
          m.payload.peers.some(
            (p: any) =>
              p.clientId === DIRECTOR_ID &&
              p.activeTab === 'storyboard' &&
              p.activeEntityType === 'shot' &&
              p.activeEntityId === shotId &&
              p.activeEpisodeId === episodeId,
          ),
      );
      expect(updated.payload.peers).toHaveLength(2);
    }
  });

  it('enforces exclusive soft locks, supports director force takeover and manual release', async () => {
    director.clearMessages();
    artist.clearMessages();

    // Artist acquires the shot lock.
    artist.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: shotId } });
    const acquired = await artist.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === shotId && m.payload.ok === true,
    );
    expect(acquired.payload.holder).toMatchObject({
      entityType: 'shot',
      entityId: shotId,
      clientId: ARTIST_ID,
      holderName: '美术·阿青',
      holderRole: 'artist',
    });
    expect(Date.parse(acquired.payload.holder.expiresAt)).toBeGreaterThan(Date.now());

    // Presence broadcasts the lock to both peers (including the acquirer).
    for (const client of [director, artist]) {
      await client.waitFor(
        (m) =>
          m.type === 'presence:state' &&
          m.payload.locks.some((l: any) => l.entityType === 'shot' && l.entityId === shotId && l.clientId === ARTIST_ID),
      );
    }

    // Director without `force` is rejected with the current holder.
    director.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: shotId } });
    const denied = await director.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === shotId && m.payload.ok === false,
    );
    expect(denied.payload.holder.clientId).toBe(ARTIST_ID);

    // Director with `force` takes over; previous holder is notified.
    artist.clearMessages();
    director.clearMessages();
    director.send({
      type: 'lock:acquire',
      payload: { entityType: 'shot', entityId: shotId, force: true },
    });
    const forced = await director.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === shotId && m.payload.ok === true,
    );
    expect(forced.payload.holder).toMatchObject({
      clientId: DIRECTOR_ID,
      holderName: '总导演·林',
      holderRole: 'director',
    });
    const takeoverNotice = await artist.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === shotId && m.payload.ok === false,
    );
    expect(takeoverNotice.payload.holder.clientId).toBe(DIRECTOR_ID);
    await artist.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.locks.some((l: any) => l.entityId === shotId && l.clientId === DIRECTOR_ID) &&
        !m.payload.locks.some((l: any) => l.entityId === shotId && l.clientId === ARTIST_ID),
    );

    // Non-owner, non-director cannot release somebody else's lock.
    artist.clearMessages();
    artist.send({ type: 'lock:release', payload: { entityType: 'shot', entityId: shotId } });
    const releaseDenied = await artist.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === shotId,
    );
    expect(releaseDenied.payload.ok).toBe(false);

    // Owner releases; presence reflects the empty lock table.
    director.clearMessages();
    artist.clearMessages();
    director.send({ type: 'lock:release', payload: { entityType: 'shot', entityId: shotId } });
    const released = await director.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === shotId && m.payload.ok === true,
    );
    expect(released.payload.holder).toBeUndefined();
    for (const client of [director, artist]) {
      await client.waitFor(
        (m) =>
          m.type === 'presence:state' &&
          !m.payload.locks.some((l: any) => l.entityId === shotId),
      );
    }
  });

  it('expires idle locks automatically after the TTL', async () => {
    director.clearMessages();
    artist.clearMessages();
    artist.send({ type: 'lock:acquire', payload: { entityType: 'asset', entityId: assetId } });
    await artist.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === assetId && m.payload.ok === true,
    );
    await director.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.locks.some((l: any) => l.entityType === 'asset' && l.entityId === assetId),
    );

    // Clear the snapshot containing the lock and wait for the TTL expiry sweep.
    director.clearMessages();
    const expired = await director.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        !m.payload.locks.some((l: any) => l.entityType === 'asset' && l.entityId === assetId),
      { timeout: 4000 },
    );
    expect(expired.payload.locks).toEqual([]);

    // The expired lock can now be acquired by someone else without force.
    director.clearMessages();
    director.send({ type: 'lock:acquire', payload: { entityType: 'asset', entityId: assetId } });
    const reacquired = await director.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === assetId && m.payload.ok === true,
    );
    expect(reacquired.payload.holder.clientId).toBe(DIRECTOR_ID);
    director.send({ type: 'lock:release', payload: { entityType: 'asset', entityId: assetId } });
    await director.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === assetId && m.payload.ok === true,
    );
    director.clearMessages();
    await sleep(50);
  });

  it('releases locks and removes presence automatically when a client disconnects', async () => {
    const temp = await connectWs(t.wsUrl, {
      projectId,
      name: '美术·临时',
      role: 'artist',
      color: '#22D3EE',
      clientId: 'art-temp',
    });
    await temp.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.peers.some((p: any) => p.clientId === 'art-temp'),
    );
    director.clearMessages();
    temp.send({ type: 'lock:acquire', payload: { entityType: 'asset', entityId: assetId } });
    await temp.waitFor(
      (m) => m.type === 'lock:result' && m.payload.entityId === assetId && m.payload.ok === true,
    );
    await director.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        m.payload.locks.some((l: any) => l.clientId === 'art-temp') &&
        m.payload.peers.some((p: any) => p.clientId === 'art-temp'),
    );

    director.clearMessages();
    await temp.close();
    const afterClose = await director.waitFor(
      (m) =>
        m.type === 'presence:state' &&
        !m.payload.peers.some((p: any) => p.clientId === 'art-temp') &&
        !m.payload.locks.some((l: any) => l.clientId === 'art-temp'),
    );
    expect(afterClose.payload.peers.map((p: any) => p.clientId).sort()).toEqual([ARTIST_ID, DIRECTOR_ID].sort());
    expect(afterClose.payload.locks).toEqual([]);
  });

  it('broadcasts canonical project:event payloads for REST writes with monotonic revisions', async () => {
    let lastRevision = initialRevision;
    const stats = { events: 0 };

    const waitEvent = async (
      eventType: string,
      expectedActor: { clientId: string; name: string; role: string } = {
        clientId: DIRECTOR_ID,
        name: '总导演·林',
        role: 'director',
      },
    ) => {
      const [d, a] = await Promise.all([
        director.waitFor((m) => m.type === 'project:event' && m.payload.eventType === eventType),
        artist.waitFor((m) => m.type === 'project:event' && m.payload.eventType === eventType),
      ]);
      expect(a.payload.revision).toBe(d.payload.revision);
      expect(d.payload.eventType).toBe(eventType);
      expect(d.payload.revision).toBeGreaterThan(lastRevision);
      expect(d.payload.actor).toMatchObject(expectedActor);
      expect(typeof d.payload.timestamp).toBe('string');
      lastRevision = d.payload.revision;
      stats.events += 1;
      return d.payload;
    };

    const clear = () => {
      director.clearMessages();
      artist.clearMessages();
    };

    // scene:created
    clear();
    const sceneRes = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episodeId}/scenes`, {
      headers: directorHeaders,
      body: {
        heading: '第4场 内景 天台机房 夜',
        location: '天台机房',
        timeOfDay: '夜',
        action: '雨点敲击铁皮屋顶，服务器指示灯在黑暗中闪烁。',
        dialogueLines: [{ speaker: '林晚', emotion: '冷静', text: '还有七分钟。' }],
      },
    });
    expect(sceneRes.status).toBe(201);
    const createdSceneId = sceneRes.body.scene.id;
    let event = await waitEvent('scene:created');
    expect(event.revision).toBe(sceneRes.body.revision);
    expect(event.payload.scene.id).toBe(createdSceneId);

    // scene:updated
    clear();
    await api<any>(t.baseUrl, 'PATCH', `/api/scenes/${createdSceneId}`, {
      headers: directorHeaders,
      body: { action: '雨点敲击铁皮屋顶，服务器指示灯骤然全部熄灭。' },
    });
    event = await waitEvent('scene:updated');
    expect(event.payload.scene.id).toBe(createdSceneId);
    expect(event.payload.scene.action).toContain('骤然全部熄灭');

    // scene:reordered
    clear();
    const currentBundle = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    const currentSceneIds = currentBundle.body.scenes.filter((s: any) => s.episodeId === episodeId).map((s: any) => s.id);
    const reversedIds = [...currentSceneIds].reverse();
    const reorderRes = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episodeId}/scenes/reorder`, {
      headers: directorHeaders,
      body: { ids: reversedIds },
    });
    expect(reorderRes.status).toBe(200);
    event = await waitEvent('scene:reordered');
    expect(event.payload.episodeId).toBe(episodeId);
    expect(event.payload.scenes.map((s: any) => s.id)).toEqual(reversedIds);

    // asset:updated
    clear();
    const assetRes = await api<any>(t.baseUrl, 'PATCH', `/api/assets/${assetId}`, {
      headers: directorHeaders,
      body: { tags: ['主角', '第01集'] },
    });
    expect(assetRes.status).toBe(200);
    event = await waitEvent('asset:updated');
    expect(event.payload.asset.id).toBe(assetId);
    expect(event.payload.asset.updatedBy).toBe('总导演·林');

    // shot:created
    clear();
    const shotRes = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episodeId}/shots`, {
      headers: directorHeaders,
      body: {
        sceneId: createdSceneId,
        title: '天台机房的最后七分钟',
        shotSize: 'MS',
        cameraMove: 'push_in',
        durationSec: 3,
        visualPrompt: '闪烁的服务器机柜前，林晚握紧记忆晶片',
        dialogue: '还有七分钟——必须在断电前完成上传。',
        emotion: '紧张',
        boundAssetIds: [assetId],
      },
    });
    expect(shotRes.status).toBe(201);
    const createdShotId = shotRes.body.shot.id;
    event = await waitEvent('shot:created');
    expect(event.payload.shot.id).toBe(createdShotId);
    expect(event.payload.shot.version).toBe(1);

    // shot:updated
    clear();
    await api<any>(t.baseUrl, 'POST', `/api/shots/${createdShotId}/claim`, {
      headers: artistHeaders,
      body: { assigneeName: '美术·阿青', assigneeRole: 'storyboard' },
    });
    event = await waitEvent('shot:updated', { clientId: ARTIST_ID, name: '美术·阿青', role: 'artist' });
    expect(event.payload.shot.assigneeName).toBe('美术·阿青');
    expect(event.payload.shot.status).toBe('in_progress');
    expect(event.payload.shot.version).toBe(2);

    // pin:created / pin:updated / pin:deleted
    clear();
    const pinRes = await api<any>(t.baseUrl, 'POST', `/api/shots/${createdShotId}/pins`, {
      headers: directorHeaders,
      body: { frameTarget: 'start', xPercent: 42, yPercent: 61, content: '机柜指示灯再暗一点，突出晶片辉光' },
    });
    expect(pinRes.status).toBe(201);
    const pinId = pinRes.body.pin.id;
    event = await waitEvent('pin:created');
    expect(event.payload.pin.id).toBe(pinId);

    clear();
    await api<any>(t.baseUrl, 'PATCH', `/api/pins/${pinId}`, {
      headers: artistHeaders,
      body: { resolved: true, content: '已压暗机柜灯光' },
    });
    event = await waitEvent('pin:updated', { clientId: ARTIST_ID, name: '美术·阿青', role: 'artist' });
    expect(event.payload.pin.id).toBe(pinId);
    expect(event.payload.pin.resolved).toBe(true);

    clear();
    const pinDelete = await api<any>(t.baseUrl, 'DELETE', `/api/pins/${pinId}`, {
      headers: directorHeaders,
    });
    expect(pinDelete.status).toBe(200);
    event = await waitEvent('pin:deleted');
    expect(event.payload).toEqual({ pinId, shotId: createdShotId });

    // shot:reordered
    clear();
    const shotsBundle = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    const episodeShotIds = shotsBundle.body.shots.filter((s: any) => s.episodeId === episodeId).map((s: any) => s.id);
    const reversedShotIds = [...episodeShotIds].reverse();
    const shotReorder = await api<any>(t.baseUrl, 'POST', `/api/episodes/${episodeId}/shots/reorder`, {
      headers: directorHeaders,
      body: { ids: reversedShotIds },
    });
    expect(shotReorder.status).toBe(200);
    event = await waitEvent('shot:reordered');
    expect(event.payload.episodeId).toBe(episodeId);
    expect(event.payload.shots.map((s: any) => s.id)).toEqual(reversedShotIds);

    // shot:deleted
    clear();
    const shotDelete = await api<any>(t.baseUrl, 'DELETE', `/api/shots/${createdShotId}`, {
      headers: directorHeaders,
    });
    expect(shotDelete.status).toBe(200);
    event = await waitEvent('shot:deleted');
    expect(event.payload).toEqual({ shotId: createdShotId, episodeId });

    // project:updated
    clear();
    const projectPatch = await api<any>(t.baseUrl, 'PATCH', `/api/projects/${projectId}`, {
      headers: directorHeaders,
      body: { logline: '雨夜契约：一枚记忆晶片牵出十年前的真相。' },
    });
    expect(projectPatch.status).toBe(200);
    event = await waitEvent('project:updated');
    expect(event.payload.project.id).toBe(projectId);
    expect(event.payload.project.logline).toContain('十年前的真相');
    expect(event.revision).toBe(projectPatch.body.project.revision);

    // episode:created
    clear();
    const epRes = await api<any>(t.baseUrl, 'POST', `/api/projects/${projectId}/episodes`, {
      headers: directorHeaders,
      body: { title: '第02集 · 霓虹追迹' },
    });
    expect(epRes.status).toBe(201);
    event = await waitEvent('episode:created');
    expect(event.payload.episode.id).toBe(epRes.body.episode.id);
    expect(event.revision).toBe(epRes.body.revision);

    // cleanup created episode triggers episode:deleted payload
    clear();
    await api<any>(t.baseUrl, 'DELETE', `/api/episodes/${epRes.body.episode.id}`, {
      headers: directorHeaders,
    });
    event = await waitEvent('episode:deleted');
    expect(event.payload).toEqual({ episodeId: epRes.body.episode.id });

    expect(stats.events).toBe(14);
    // Final DB revision agrees with the last broadcast revision.
    const finalBundle = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    expect(finalBundle.body.project.revision).toBe(lastRevision);
  }, 30_000);

  it('persists and broadcasts chat messages; answers sync:ping and rejects malformed payloads', async () => {
    director.clearMessages();
    artist.clearMessages();
    const content = '火漆印的特写我来补一版，注意别挡住对白。';
    artist.send({ type: 'chat:send', payload: { content, shotRefId: shotId } });
    const [dMsg, aMsg] = await Promise.all([
      director.waitFor((m) => m.type === 'chat:message' && m.payload.message.content === content),
      artist.waitFor((m) => m.type === 'chat:message' && m.payload.message.content === content),
    ]);
    expect(dMsg.payload.message).toMatchObject({
      projectId,
      actorName: '美术·阿青',
      actorRole: 'artist',
      actorColor: '#F472B6',
      content,
      shotRefId: shotId,
    });
    expect(aMsg.payload.message.id).toBe(dMsg.payload.message.id);

    // Persisted in SQLite and returned by GET bundle.
    const bundle = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`);
    expect(bundle.body.chatMessages.some((m: any) => m.id === dMsg.payload.message.id)).toBe(true);

    // Empty chat messages are rejected by shared schema.
    director.clearMessages();
    director.send({ type: 'chat:send', payload: { content: '   ' } });
    const err = await director.waitFor((m) => m.type === 'error');
    expect(err.payload.code).toBe('INVALID_MESSAGE');

    // Unknown message type also rejected without killing the socket.
    director.clearMessages();
    director.send({ type: 'bogus:type', payload: {} });
    const err2 = await director.waitFor((m) => m.type === 'error');
    expect(err2.payload.code).toBe('INVALID_MESSAGE');

    // sync:ping → sync:pong echoes ts and provides serverTs.
    director.clearMessages();
    director.send({ type: 'sync:ping', payload: { ts: 1_700_000_000_123 } });
    const pong = await director.waitFor((m) => m.type === 'sync:pong');
    expect(pong.payload.ts).toBe(1_700_000_000_123);
    expect(typeof pong.payload.serverTs).toBe('number');
    expect(pong.payload.serverTs).toBeGreaterThan(0);
  });

  it('enforces the room PIN on WebSocket upgrades and allows authenticated peers', async () => {
    const setPin = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      body: { pin: '2580' },
    });
    expect(setPin.body).toEqual({ ok: true, roomPinEnabled: true });

    await expect(
      connectWs(t.wsUrl, {
        projectId,
        name: '访客·无PIN',
        role: 'editor',
        color: '#94A3B8',
        clientId: 'ws-no-pin',
      }),
    ).rejects.toThrow();

    const auth = await connectWs(t.wsUrl, {
      projectId,
      name: '掌镜·K',
      role: 'storyboard',
      color: '#38BDF8',
      clientId: 'ws-with-pin',
      pin: '2580',
    });
    try {
      const state = await auth.waitFor(
        (m) => m.type === 'presence:state' && m.payload.peers.some((p: any) => p.clientId === 'ws-with-pin'),
      );
      expect(state.payload.peers.length).toBeGreaterThanOrEqual(3);
    } finally {
      await auth.close();
    }

    const disabled = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: { 'x-room-pin': '2580' },
      body: { pin: null },
    });
    expect(disabled.body).toEqual({ ok: true, roomPinEnabled: false });

    // Restore presence count by confirming the two long-lived clients are still connected.
    director.clearMessages();
    director.send({ type: 'sync:ping', payload: { ts: 42 } });
    const pong = await director.waitFor((m) => m.type === 'sync:pong');
    expect(pong.payload.ts).toBe(42);
  });
});
