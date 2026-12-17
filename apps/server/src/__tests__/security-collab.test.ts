import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../app.js';
import { PinRateLimiter } from '../routes/context.js';
import {
  actorHeaders,
  api,
  connectWs,
  makeTestApp,
  pollUntil,
  sleep,
  type TestApp,
  type TestWsClient,
} from './helpers.js';

/** Resolve a real non-loopback IPv4 interface so LAN-only guards can be exercised. */
function findNonLoopbackIpv4(): string | undefined {
  const fallback: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || entry.address.startsWith('169.254.')) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address)) return entry.address;
      fallback.push(entry.address);
    }
  }
  return fallback[0];
}

function waitForSocketClose(ws: WebSocket, timeoutMs = 4000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    if (ws.readyState === WebSocket.CLOSED) {
      reject(new Error('Socket was already closed before waiting for close event'));
      return;
    }
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WebSocket close')), timeoutMs);
    ws.once('close', (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

interface UpgradeAttemptOptions {
  clientId: string;
  pin?: string;
  name?: string;
  role?: string;
}

type UpgradeAttemptResult =
  | { opened: true; ws: WebSocket }
  | { opened: false; status: number };

/** Perform a raw WS handshake, reporting HTTP rejection status instead of throwing. */
function attemptWsUpgrade(
  wsUrl: string,
  projectId: string,
  options: UpgradeAttemptOptions,
): Promise<UpgradeAttemptResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      'x-client-id': options.clientId,
      'x-actor-name': encodeURIComponent(options.name ?? options.clientId),
      'x-actor-role': options.role ?? 'artist',
      'x-actor-color': '#F472B6',
    };
    if (options.pin !== undefined) headers['x-room-pin'] = options.pin;
    const ws = new WebSocket(`${wsUrl}?projectId=${encodeURIComponent(projectId)}`, {
      headers,
      handshakeTimeout: 3000,
    });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error('Timed out during WS upgrade attempt'));
    }, 5000);
    const finish = (value: UpgradeAttemptResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    ws.once('open', () => finish({ opened: true, ws }));
    ws.once('unexpected-response', (_req, res) => {
      res.resume();
      finish({ opened: false, status: res.statusCode ?? 0 });
    });
    ws.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Send an Upgrade request to an arbitrary path and wait until the server closes the TCP socket. */
function rawUpgrade(
  host: string,
  port: number,
  requestPath: string,
): Promise<{ response: string; closed: boolean }> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let response = '';
    let closed = false;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Raw upgrade to ${requestPath} stayed open; response=${JSON.stringify(response)}`));
    }, 4000);
    socket.once('connect', () => {
      socket.write(
        `GET ${requestPath} HTTP/1.1\r\n` +
          `Host: ${host}:${port}\r\n` +
          'Connection: Upgrade\r\n' +
          'Upgrade: websocket\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Version: 13\r\n\r\n',
      );
    });
    socket.on('data', (chunk) => {
      response += chunk.toString('utf8');
    });
    socket.once('close', () => {
      closed = true;
      clearTimeout(timer);
      resolve({ response, closed });
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      if (closed) resolve({ response, closed: true });
      else reject(error);
    });
  });
}

function waitForServerStartup(child: ChildProcess, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Server startup timed out after ${timeoutMs}ms. Output:\n${output}`));
    }, timeoutMs);
    const onData = (chunk: Buffer | string) => {
      output += chunk.toString();
      if (!settled && /Local\s*:\s*http:\/\/localhost:\d+/.test(output)) {
        settled = true;
        clearTimeout(timer);
        resolve(output);
      }
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Server exited before startup (code=${code}, signal=${signal}). Output:\n${output}`));
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', onExit);
  });
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  await Promise.race([exited, sleep(4000)]);
  if (child.exitCode === null) {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2000)]);
  }
}

describe('security hardening and CollabHub boundaries', () => {
  let t: TestApp;
  let projectId: string;
  let sceneId: string;
  let shotId: string;
  let assetId: string;
  const openClients = new Set<TestWsClient>();

  async function connectTracked(
    options: Parameters<typeof connectWs>[1],
  ): Promise<TestWsClient> {
    const client = await connectWs(t.wsUrl, options);
    openClients.add(client);
    return client;
  }

  async function settle(client: TestWsClient): Promise<void> {
    client.send({ type: 'sync:ping', payload: { ts: Date.now() } });
    await client.waitForType('sync:pong');
  }

  beforeAll(async () => {
    t = await makeTestApp({ seed: true, lockTtlMs: 30_000, heartbeatMs: 10_000 });
    const projectsRes = await api<any>(t.baseUrl, 'GET', '/api/projects');
    const seed =
      projectsRes.body.projects.find((project: any) => String(project.title).includes('霓虹回响')) ??
      projectsRes.body.projects[0];
    projectId = seed.id;
    const bundle = (await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`)).body;
    sceneId = bundle.scenes[0].id;
    shotId = bundle.shots[0].id;
    assetId = bundle.assets[0].id;
  }, 60_000);

  afterEach(async () => {
    for (const client of [...openClients]) {
      try {
        await client.close();
      } catch {
        // Ignore cleanup failures for already closed sockets.
      }
    }
    openClients.clear();
    try {
      t.instance.hub.evictEntityLock('shot', shotId);
      t.instance.hub.evictEntityLock('asset', assetId);
      t.instance.hub.evictEntityLock('scene', sceneId);
    } catch {
      // App may already be closed for a failing hook.
    }
    t.instance.roomPin.setPin(null);
    t.instance.pinRateLimiter.reset('127.0.0.1');
  });

  afterAll(async () => {
    await t?.cleanup();
  });

  it('PinRateLimiter enforces sliding windows, prunes expired buckets and stays per-instance', () => {
    const limiter = new PinRateLimiter({ windowMs: 1000, maxFailures: 3 });
    expect(limiter.check('10.0.0.1', 0)).toBe(true);
    limiter.recordFailure('10.0.0.1', 100);
    limiter.recordFailure('10.0.0.1', 200);
    limiter.recordFailure('10.0.0.1', 300);
    expect(limiter.check('10.0.0.1', 350)).toBe(false);
    expect(limiter.check('10.0.0.1', 1101)).toBe(true);

    limiter.recordFailure('10.0.0.2', 0);
    limiter.recordFailure('10.0.0.3', 100);
    const raw = limiter as unknown as { failures: Map<string, number[]> };
    expect(raw.failures.size).toBeGreaterThan(0);
    limiter.pruneExpired(1500);
    expect(raw.failures.size).toBe(0);

    limiter.recordFailure('10.0.0.4', 2000);
    expect(limiter.check('10.0.0.4', 2100)).toBe(true);
    limiter.reset('10.0.0.4');
    expect(raw.failures.size).toBe(0);

    const first = new PinRateLimiter({ windowMs: 60_000, maxFailures: 1 });
    const second = new PinRateLimiter({ windowMs: 60_000, maxFailures: 1 });
    first.recordFailure('192.168.1.50', 0);
    expect(first.check('192.168.1.50', 1)).toBe(false);
    expect(second.check('192.168.1.50', 1)).toBe(true);
  });

  it('normalizes case and trailing slashes for PIN gating and never SPA-falls back unknown API paths', async () => {
    const unknown = await api<any>(t.baseUrl, 'GET', '/API/nonexistent');
    expect(unknown.status).toBe(404);
    expect(unknown.body.code).toBe('NOT_FOUND');
    expect(unknown.text.toLowerCase()).not.toContain('<!doctype html');

    const setPin = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: actorHeaders('Director', 'director', '#F59E0B', 'pin-setter'),
      body: { pin: '2468' },
    });
    expect(setPin.status).toBe(200);
    expect(setPin.body.roomPinEnabled).toBe(true);

    const attackerHeaders = actorHeaders('Attacker', 'director', '#F59E0B', 'pin-attacker');
    const bypassAttempts: Array<{ method: string; route: string; body?: unknown }> = [
      { method: 'GET', route: '/API/projects' },
      { method: 'GET', route: '/api/projects/' },
      { method: 'GET', route: '/API/projects///' },
      { method: 'PUT', route: `/API/projects/${projectId}`, body: { title: 'hijacked' } },
      { method: 'PUT', route: '/API/settings/providers', body: {} },
      { method: 'GET', route: '/MEDIA/does-not-exist.png' },
      { method: 'GET', route: '/Media/does-not-exist.png/' },
      { method: 'GET', route: '/API/nonexistent' },
      { method: 'POST', route: '/API/network/pin', body: { pin: '9999' } },
    ];
    for (const attempt of bypassAttempts) {
      const res = await api<any>(t.baseUrl, attempt.method, attempt.route, {
        headers: attackerHeaders,
        body: attempt.body,
      });
      expect(res.status, `${attempt.method} ${attempt.route}`).toBe(401);
      expect(res.body.code, `${attempt.method} ${attempt.route}`).toBe('PIN_REQUIRED');
    }

    const authedHeaders = { ...attackerHeaders, 'x-room-pin': '2468' };
    const projects = await api<any>(t.baseUrl, 'GET', '/API/projects', { headers: authedHeaders });
    expect(projects.status).toBe(200);
    expect(Array.isArray(projects.body.projects)).toBe(true);

    const queryPin = await api<any>(t.baseUrl, 'GET', '/api/projects?pin=2468');
    expect(queryPin.status).toBe(200);

    const media = await api<any>(t.baseUrl, 'GET', '/MEDIA/does-not-exist.png', {
      headers: authedHeaders,
    });
    expect(media.status).toBe(404);
    expect(media.body.code).toBe('MEDIA_NOT_FOUND');

    const unknownAuthed = await api<any>(t.baseUrl, 'GET', '/API/nonexistent', {
      headers: authedHeaders,
    });
    expect(unknownAuthed.status).toBe(404);
    expect(unknownAuthed.body.code).toBe('NOT_FOUND');
    expect(unknownAuthed.text.toLowerCase()).not.toContain('<!doctype html');

    const clearPin = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: authedHeaders,
      body: { pin: null },
    });
    expect(clearPin.status).toBe(200);
    expect(clearPin.body.roomPinEnabled).toBe(false);
  });

  it('applies soft locks to case/trailing-slash variants and write subroutes', async () => {
    const holder = await connectTracked({
      projectId,
      name: 'Lock Holder',
      role: 'artist',
      color: '#F472B6',
      clientId: 'lock-holder',
    });
    await holder.waitFor(
      (message) =>
        message.type === 'presence:state' &&
        message.payload.peers.some((peer: any) => peer.clientId === 'lock-holder'),
    );

    holder.send({
      type: 'lock:acquire',
      payload: { entityType: 'shot', entityId: shotId },
    });
    await holder.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );

    const otherHeaders = actorHeaders('Other Artist', 'artist', '#60A5FA', 'other-artist');

    const lockedRequests: Array<{ method: string; route: string; body?: unknown }> = [
      { method: 'PATCH', route: `/api/shots/${shotId}`, body: { status: 'draft' } },
      { method: 'PATCH', route: `/API/shots/${shotId}`, body: { status: 'draft' } },
      { method: 'PATCH', route: `/api/shots/${shotId}/`, body: { status: 'draft' } },
      { method: 'PATCH', route: `/API/SHOTS/${shotId}/`, body: { status: 'draft' } },
      { method: 'DELETE', route: `/API/shots/${shotId}` },
      {
        method: 'POST',
        route: `/api/shots/${shotId}/claim`,
        body: { assigneeName: 'Other Artist', assigneeRole: 'artist' },
      },
      { method: 'POST', route: `/API/Shots/${shotId}/Generate-Frame/`, body: {} },
      { method: 'POST', route: `/api/shots/${shotId}/generate-video`, body: {} },
      { method: 'POST', route: `/api/shots/${shotId}/generate-audio`, body: {} },
      { method: 'POST', route: `/api/shots/${shotId}/takes/select`, body: {} },
      { method: 'POST', route: `/api/shots/${shotId}/extract-last-frame`, body: {} },
    ];
    for (const request of lockedRequests) {
      const res = await api<any>(t.baseUrl, request.method, request.route, {
        headers: otherHeaders,
        body: request.body,
      });
      expect(res.status, `${request.method} ${request.route}`).toBe(423);
      expect(res.body.code, `${request.method} ${request.route}`).toBe('ENTITY_LOCKED');
    }

    const readOnly = await api<any>(t.baseUrl, 'GET', `/api/projects/${projectId}`, {
      headers: otherHeaders,
    });
    expect(readOnly.status).toBe(200);

    const ownerUpdate = await api<any>(t.baseUrl, 'PATCH', `/API/shots/${shotId}`, {
      headers: actorHeaders('Lock Holder', 'artist', '#F472B6', 'lock-holder'),
      body: { status: 'draft' },
    });
    expect(ownerUpdate.status).toBe(200);

    holder.send({
      type: 'lock:acquire',
      payload: { entityType: 'asset', entityId: assetId },
    });
    await holder.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityType === 'asset' &&
        message.payload.entityId === assetId &&
        message.payload.ok === true,
    );

    const lockedAssetRequests: Array<{ route: string; body: unknown }> = [
      { route: `/api/assets/${assetId}/generate-image`, body: {} },
      { route: `/API/Assets/${assetId}/Generate-View/`, body: {} },
    ];
    for (const request of lockedAssetRequests) {
      const res = await api<any>(t.baseUrl, 'POST', request.route, {
        headers: otherHeaders,
        body: request.body,
      });
      expect(res.status, `POST ${request.route}`).toBe(423);
      expect(res.body.code, `POST ${request.route}`).toBe('ENTITY_LOCKED');
    }
  });

  it('closes non-/ws upgrade connections with a 404 instead of leaking the TCP socket', async () => {
    const port = Number(new URL(t.baseUrl).port);
    for (const requestPath of ['/not-ws', '/ws/extra', '/socket.io/']) {
      const result = await rawUpgrade('127.0.0.1', port, requestPath);
      expect(result.closed, requestPath).toBe(true);
      expect(result.response.startsWith('HTTP/1.1 404 Not Found'), requestPath).toBe(true);
      expect(result.response).toContain('Connection: close');
    }
  });

  it('rejects presence:join for a missing project without creating a ghost room', async () => {
    const missingProjectId = 'missing-project-security-test';
    const ghost = await connectTracked({
      projectId: missingProjectId,
      name: 'Ghost Member',
      role: 'artist',
      color: '#60A5FA',
      clientId: 'ghost-client',
    });
    const errorMessage = await ghost.waitFor(
      (message) => message.type === 'error' && message.payload?.code === 'PROJECT_NOT_FOUND',
    );
    expect(errorMessage.payload.message).toContain(missingProjectId);
    expect(t.instance.hub.getPeers(missingProjectId)).toEqual([]);
    expect(t.instance.hub.getConnectedClients(missingProjectId)).toBe(0);
  });

  it('notifies every active socket for a clientId on force takeover, director release and HTTP eviction', async () => {
    const tab1 = await connectTracked({
      projectId,
      name: 'Multi Artist',
      role: 'artist',
      color: '#F472B6',
      clientId: 'multi-artist',
    });
    await settle(tab1);
    const tab2 = await connectTracked({
      projectId,
      name: 'Multi Artist',
      role: 'artist',
      color: '#F472B6',
      clientId: 'multi-artist',
    });
    await settle(tab2);
    const director = await connectTracked({
      projectId,
      name: 'Notify Director',
      role: 'director',
      color: '#F59E0B',
      clientId: 'notify-director',
    });
    await settle(director);

    // 1) Director force takeover notifies all sockets of the displaced clientId.
    tab1.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: shotId } });
    await tab1.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );
    tab1.clearMessages();
    tab2.clearMessages();
    director.clearMessages();
    director.send({
      type: 'lock:acquire',
      payload: { entityType: 'shot', entityId: shotId, force: true },
    });
    await director.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );
    for (const tab of [tab1, tab2]) {
      const notice = await tab.waitFor(
        (message) =>
          message.type === 'lock:result' &&
          message.payload.entityId === shotId &&
          message.payload.ok === false,
      );
      expect(notice.payload.holder.clientId).toBe('notify-director');
    }

    // Release the director's lock, then acquire again as the multi-tab client.
    director.clearMessages();
    director.send({ type: 'lock:release', payload: { entityType: 'shot', entityId: shotId } });
    await director.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );
    tab1.clearMessages();
    tab2.clearMessages();
    director.clearMessages();

    // 2) Director manually releasing somebody else's lock notifies all their sockets.
    tab1.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: shotId } });
    await tab1.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );
    tab1.clearMessages();
    tab2.clearMessages();
    director.clearMessages();
    director.send({ type: 'lock:release', payload: { entityType: 'shot', entityId: shotId } });
    await director.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );
    for (const tab of [tab1, tab2]) {
      const notice = await tab.waitFor(
        (message) =>
          message.type === 'lock:result' &&
          message.payload.entityId === shotId &&
          message.payload.ok === false,
      );
      expect(notice.payload.ok).toBe(false);
    }
    expect(t.instance.hub.getEntityLock('shot', shotId)).toBeUndefined();

    // 3) HTTP x-lock-force eviction notifies all sockets of the previous holder.
    tab1.clearMessages();
    tab2.clearMessages();
    tab1.send({ type: 'lock:acquire', payload: { entityType: 'shot', entityId: shotId } });
    await tab1.waitFor(
      (message) =>
        message.type === 'lock:result' &&
        message.payload.entityId === shotId &&
        message.payload.ok === true,
    );
    tab1.clearMessages();
    tab2.clearMessages();
    const httpForce = await api<any>(t.baseUrl, 'PATCH', `/api/shots/${shotId}`, {
      headers: {
        ...actorHeaders('HTTP Force Director', 'director', '#F59E0B', 'http-force-director'),
        'x-lock-force': '1',
      },
      body: { status: 'draft' },
    });
    expect(httpForce.status).toBe(200);
    for (const tab of [tab1, tab2]) {
      const notice = await tab.waitFor(
        (message) =>
          message.type === 'lock:result' &&
          message.payload.entityId === shotId &&
          message.payload.ok === false,
      );
      expect(notice.payload.ok).toBe(false);
    }
    expect(t.instance.hub.getEntityLock('shot', shotId)).toBeUndefined();
  });

  it('disconnects existing WebSockets with 4401 PIN_UPDATED when the PIN is enabled or rotated', async () => {
    const beforePin = await connectTracked({
      projectId,
      name: 'Before PIN',
      role: 'artist',
      color: '#60A5FA',
      clientId: 'before-pin',
    });
    await settle(beforePin);
    const closedOnEnable = waitForSocketClose(beforePin.ws);

    const enableRes = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: actorHeaders('Director', 'director', '#F59E0B', 'pin-rotator'),
      body: { pin: '1357' },
    });
    expect(enableRes.status).toBe(200);
    await expect(closedOnEnable).resolves.toEqual({ code: 4401, reason: 'PIN_UPDATED' });
    await pollUntil(
      async () => (t.instance.hub.getConnectedClients(projectId) === 0 ? true : undefined),
      { timeoutMs: 2000, intervalMs: 20, label: 'all WS clients disconnected after PIN enable' },
    );

    const withFirstPin = await connectTracked({
      projectId,
      name: 'With PIN',
      role: 'artist',
      color: '#60A5FA',
      clientId: 'with-pin',
      pin: '1357',
    });
    await settle(withFirstPin);
    const closedOnRotate = waitForSocketClose(withFirstPin.ws);

    const rotateRes = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: {
        ...actorHeaders('Director', 'director', '#F59E0B', 'pin-rotator'),
        'x-room-pin': '1357',
      },
      body: { pin: '2468' },
    });
    expect(rotateRes.status).toBe(200);
    await expect(closedOnRotate).resolves.toEqual({ code: 4401, reason: 'PIN_UPDATED' });

    const oldPinVerify = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
      body: { pin: '1357' },
    });
    expect(oldPinVerify.status).toBe(401);
    expect(oldPinVerify.body.ok).toBe(false);

    const newPinVerify = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
      body: { pin: '2468' },
    });
    expect(newPinVerify.status).toBe(200);
    expect(newPinVerify.body.ok).toBe(true);

    const clearRes = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: {
        ...actorHeaders('Director', 'director', '#F59E0B', 'pin-rotator'),
        'x-room-pin': '2468',
      },
      body: { pin: null },
    });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.roomPinEnabled).toBe(false);
  });

  it('shares one PIN failure limiter across verify-pin and the HTTP PIN middleware', async () => {
    const setRes = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: actorHeaders('Director', 'director', '#F59E0B', 'rate-director'),
      body: { pin: '8642' },
    });
    expect(setRes.status).toBe(200);
    t.instance.pinRateLimiter.reset('127.0.0.1');

    for (let i = 0; i < 6; i += 1) {
      const verify = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
        body: { pin: '0000' },
      });
      expect(verify.status).toBe(401);
    }
    for (let i = 0; i < 6; i += 1) {
      const gated = await api<any>(t.baseUrl, 'GET', '/api/projects', {
        headers: { ...actorHeaders('Rate Tester', 'artist'), 'x-room-pin': '0000' },
      });
      expect(gated.status).toBe(401);
    }
    const blocked = await api<any>(t.baseUrl, 'GET', '/api/projects', {
      headers: { ...actorHeaders('Rate Tester', 'artist'), 'x-room-pin': '8642' },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');

    t.instance.pinRateLimiter.reset('127.0.0.1');
    const allowed = await api<any>(t.baseUrl, 'GET', '/api/projects', {
      headers: { ...actorHeaders('Rate Tester', 'artist'), 'x-room-pin': '8642' },
    });
    expect(allowed.status).toBe(200);

    const otherApp = await makeTestApp({ seed: false });
    try {
      const otherPin = await api<any>(otherApp.baseUrl, 'POST', '/api/network/pin', {
        headers: actorHeaders('Other Director', 'director', '#F59E0B', 'other-director'),
        body: { pin: '1111' },
      });
      expect(otherPin.status).toBe(200);
      for (let i = 0; i < 12; i += 1) {
        t.instance.pinRateLimiter.recordFailure('127.0.0.1');
      }
      const gatewayBlocked = await api<any>(t.baseUrl, 'POST', '/api/network/verify-pin', {
        body: { pin: '8642' },
      });
      expect(gatewayBlocked.status).toBe(429);
      const otherVerify = await api<any>(otherApp.baseUrl, 'POST', '/api/network/verify-pin', {
        body: { pin: '1111' },
      });
      expect(otherVerify.status).toBe(200);
    } finally {
      await otherApp.cleanup();
    }
  });

  it('rate limits WS upgrade PIN failures with 401/429 and resets after a successful upgrade', async () => {
    const setRes = await api<any>(t.baseUrl, 'POST', '/api/network/pin', {
      headers: actorHeaders('Director', 'director', '#F59E0B', 'ws-rate-director'),
      body: { pin: '9753' },
    });
    expect(setRes.status).toBe(200);
    t.instance.pinRateLimiter.reset('127.0.0.1');

    for (let i = 0; i < 12; i += 1) {
      const attempt = await attemptWsUpgrade(t.wsUrl, projectId, {
        clientId: `ws-bad-${i}`,
        pin: '0000',
        name: `Bad WS ${i}`,
      });
      expect(attempt.opened).toBe(false);
      if (!attempt.opened) expect(attempt.status).toBe(401);
    }

    const blocked = await attemptWsUpgrade(t.wsUrl, projectId, {
      clientId: 'ws-blocked-correct',
      pin: '9753',
      name: 'Blocked Correct',
    });
    expect(blocked.opened).toBe(false);
    if (!blocked.opened) expect(blocked.status).toBe(429);

    t.instance.pinRateLimiter.reset('127.0.0.1');
    const success = await attemptWsUpgrade(t.wsUrl, projectId, {
      clientId: 'ws-success',
      pin: '9753',
      name: 'Successful WS',
    });
    expect(success.opened).toBe(true);
    if (success.opened) {
      await new Promise<void>((resolve) => {
        success.ws.once('close', () => resolve());
        success.ws.terminate();
      });
    }
  });
});

const lanIp = findNonLoopbackIpv4();

describe('LAN Room PIN hardening', () => {
  it.runIf(Boolean(lanIp))(
    'rejects non-loopback PIN set/change/clear even with a spoofed director header',
    async () => {
      const dataDir = await mkdtemp(path.join(tmpdir(), 'dramamesh-lan-security-'));
      const instance = await createApp({ dataDir, seed: false });
      try {
        const started = await instance.start(0, '0.0.0.0');
        const localBase = `http://127.0.0.1:${started.port}`;
        const lanBase = `http://${lanIp}:${started.port}`;
        const lanDirectorHeaders = actorHeaders(
          'Spoofed LAN Director',
          'director',
          '#F59E0B',
          'lan-attacker',
        );

        const setFromLan = await api<any>(lanBase, 'POST', '/api/network/pin', {
          headers: lanDirectorHeaders,
          body: { pin: '4321' },
        });
        expect(setFromLan.status).toBe(403);
        expect(setFromLan.body.code).toBe('PIN_LOOPBACK_ONLY');
        expect(instance.roomPin.isEnabled()).toBe(false);

        const setFromLoopback = await api<any>(localBase, 'POST', '/api/network/pin', {
          headers: actorHeaders('Local Director', 'director', '#F59E0B', 'local-director'),
          body: { pin: '1234' },
        });
        expect(setFromLoopback.status).toBe(200);
        expect(instance.roomPin.getPin()).toBe('1234');

        const changeFromLan = await api<any>(lanBase, 'POST', '/api/network/pin', {
          headers: { ...lanDirectorHeaders, 'x-room-pin': '1234' },
          body: { pin: '9999' },
        });
        expect(changeFromLan.status).toBe(403);
        expect(changeFromLan.body.code).toBe('PIN_LOOPBACK_ONLY');
        expect(instance.roomPin.getPin()).toBe('1234');

        const clearFromLan = await api<any>(lanBase, 'POST', '/api/network/pin', {
          headers: { ...lanDirectorHeaders, 'x-room-pin': '1234' },
          body: { pin: null },
        });
        expect(clearFromLan.status).toBe(403);
        expect(clearFromLan.body.code).toBe('PIN_LOOPBACK_ONLY');
        expect(instance.roomPin.getPin()).toBe('1234');
      } finally {
        await instance.close();
        await rm(dataDir, { recursive: true, force: true });
      }
    },
  );
});

describe('server entrypoint PORT parsing', () => {
  it('treats PORT="" as unset and binds the default 3456 port', async () => {
    const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const dataDir = await mkdtemp(path.join(tmpdir(), 'dramamesh-port-empty-'));
    let child: ChildProcess | null = null;
    try {
      child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
        cwd: serverDir,
        env: {
          ...process.env,
          PORT: '',
          HOST: '127.0.0.1',
          DRAMA_MESH_DATA_DIR: dataDir,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const output = await waitForServerStartup(child, 60_000);
      const localMatch = output.match(/Local\s*:\s*http:\/\/localhost:(\d+)/);
      expect(localMatch?.[1]).toBe('3456');
      expect(output).not.toContain('http://localhost:0');

      const health = await api<any>('http://127.0.0.1:3456', 'GET', '/api/health');
      expect(health.status).toBe(200);
    } finally {
      if (child) await stopChild(child);
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 90_000);
});
