import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  parseClientWsMessage,
  type ActivityLog,
  type ActorInfo,
  type ChatMessage,
  type ClientWsMessage,
  type EntityLock,
  type EntityType,
  type PeerPresence,
  type ProjectEventMessage,
  type ProjectEventType,
  type RenderJob,
  type ServerWsMessage,
  type StudioRole,
  type StudioTab,
} from '@drama-mesh/shared';
import { nowIso } from '../lib/common.js';
import type { StudioStore } from '../db/store.js';
import { PinRateLimiter, isAllowedLanOrigin, requestSourceIp } from '../routes/context.js';

export interface CollabHubOptions {
  /** Lock TTL: locks expire automatically if not refreshed (default 30s). */
  lockTtlMs?: number;
  /** WebSocket heartbeat ping interval. */
  heartbeatMs?: number;
  /** How often expired locks are swept. */
  sweepIntervalMs?: number;
  /** Shared per-IP PIN failure limiter (defaults to an instance-local limiter). */
  pinRateLimiter?: PinRateLimiter;
}

interface HubClient {
  ws: WebSocket;
  ip: string;
  clientId?: string;
  projectId?: string;
  actor?: ActorInfo;
  alive: boolean;
}

interface PresenceEntry {
  presence: PeerPresence;
  ws: WebSocket;
}

interface InternalLock {
  lock: EntityLock;
  projectId: string;
}

interface AttachOptions {
  pinProvider?: () => string | null;
  pinVerifier?: (candidate: string) => boolean;
  pinRateLimiter?: PinRateLimiter;
}

function pinsEqual(expected: string, supplied: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseQuery(url: string | undefined): URLSearchParams {
  try {
    return new URL(url ?? '', 'http://localhost').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

export class CollabHub {
  readonly wss: WebSocketServer;
  private readonly clients = new Map<WebSocket, HubClient>();
  private readonly presence = new Map<string, PresenceEntry>();
  private readonly presenceSockets = new Map<string, Set<WebSocket>>();
  private readonly locks = new Map<string, InternalLock>();
  private readonly projectRevisions = new Map<string, number>();
  private readonly lockTtlMs: number;
  private readonly heartbeatMs: number;
  private readonly sweepIntervalMs: number;
  private readonly pinRateLimiter: PinRateLimiter;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;
  private upgradeHandler: ((req: IncomingMessage, socket: Duplex, head: Buffer) => void) | null = null;
  private attachedServer: HttpServer | null = null;
  private closed = false;

  constructor(
    private readonly store: StudioStore,
    options: CollabHubOptions = {},
  ) {
    this.lockTtlMs = Math.max(50, options.lockTtlMs ?? 30_000);
    this.heartbeatMs = Math.max(100, options.heartbeatMs ?? 15_000);
    this.sweepIntervalMs = Math.max(
      25,
      options.sweepIntervalMs ?? Math.min(5_000, Math.max(100, Math.floor(this.lockTtlMs / 2))),
    );
    this.pinRateLimiter = options.pinRateLimiter ?? new PinRateLimiter();
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));
  }

  /* --------------------------- HTTP server binding ------------------------ */

  attach(server: HttpServer, options: AttachOptions = {}): void {
    if (this.upgradeHandler) this.detach();
    this.attachedServer = server;
    this.upgradeHandler = (req, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      } catch {
        pathname = '';
      }
      if (pathname !== '/ws' && pathname !== '/ws/') {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!isAllowedLanOrigin(req.headers.origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        socket.destroy();
        return;
      }
      const pin = options.pinProvider?.() ?? null;
      if (pin) {
        const limiter = options.pinRateLimiter ?? this.pinRateLimiter;
        const sourceIp = requestSourceIp(req);
        if (!limiter.check(sourceIp)) {
          socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
          socket.destroy();
          return;
        }
        const query = parseQuery(req.url);
        const headerPin = req.headers['x-room-pin'];
        const headerValue = (Array.isArray(headerPin) ? headerPin[0] : headerPin) ?? '';
        const queryValue = query.get('pin')?.trim() ?? '';
        const supplied = (queryValue || headerValue).trim();
        const valid = options.pinVerifier ? options.pinVerifier(supplied) : pinsEqual(pin, supplied);
        if (!valid) {
          limiter.recordFailure(sourceIp);
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
          socket.destroy();
          return;
        }
        limiter.reset(sourceIp);
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    };
    server.on('upgrade', this.upgradeHandler);
    this.startTimers();
  }

  private detach(): void {
    if (this.attachedServer && this.upgradeHandler) {
      this.attachedServer.off('upgrade', this.upgradeHandler);
    }
    this.attachedServer = null;
    this.upgradeHandler = null;
  }

  private startTimers(): void {
    if (this.closed) return;
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        for (const [ws, client] of this.clients) {
          if (ws.readyState !== WebSocket.OPEN) continue;
          if (!client.alive) {
            try {
              ws.terminate();
            } catch {
              // ignore
            }
            continue;
          }
          client.alive = false;
          try {
            ws.ping();
          } catch {
            // ignore
          }
        }
      }, this.heartbeatMs);
      this.heartbeatTimer.unref?.();
    }
    if (!this.sweepTimer) {
      this.sweepTimer = setInterval(() => this.sweepExpiredLocks(), this.sweepIntervalMs);
      this.sweepTimer.unref?.();
    }
  }

  /* ----------------------------- Connection ------------------------------- */

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    const client: HubClient = { ws, ip: requestSourceIp(req), alive: true };
    this.clients.set(ws, client);
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (data) => {
      this.handleMessage(client, data);
    });
    ws.on('close', () => this.handleClose(client));
    ws.on('error', () => {
      // 'close' will follow and clean up.
    });
  }

  private send(ws: WebSocket, message: ServerWsMessage | Record<string, unknown>): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Socket may be closing; ignore write errors.
    }
  }

  private sendToClient(client: HubClient, message: ServerWsMessage | Record<string, unknown>): void {
    this.send(client.ws, message);
  }

  private broadcast(projectId: string, message: ServerWsMessage | Record<string, unknown>): void {
    const encoded = JSON.stringify(message);
    for (const client of this.clients.values()) {
      if (client.projectId !== projectId) continue;
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      try {
        client.ws.send(encoded);
      } catch {
        // ignore
      }
    }
  }

  /* ----------------------------- Message routing -------------------------- */

  private handleMessage(client: HubClient, raw: unknown): void {
    const message = parseClientWsMessage(raw);
    if (!message) {
      this.sendToClient(client, {
        type: 'error',
        payload: { code: 'INVALID_MESSAGE', message: 'Malformed WebSocket message' },
      });
      return;
    }
    switch (message.type) {
      case 'presence:join':
        this.handleJoin(client, message);
        break;
      case 'presence:update':
        this.handlePresenceUpdate(client, message);
        break;
      case 'lock:acquire':
        this.handleLockAcquire(client, message.payload.entityType, message.payload.entityId, message.payload.force === true);
        break;
      case 'lock:release':
        this.handleLockRelease(client, message.payload.entityType, message.payload.entityId);
        break;
      case 'chat:send':
        this.handleChatSend(client, message.payload.content, message.payload.shotRefId ?? null);
        break;
      case 'sync:ping':
        this.sendToClient(client, {
          type: 'sync:pong',
          payload: { ts: message.payload.ts, serverTs: Date.now() },
        });
        break;
    }
  }

  private handleJoin(client: HubClient, message: Extract<ClientWsMessage, { type: 'presence:join' }>): void {
    const { payload } = message;
    if (!this.store.getProject(payload.projectId)) {
      this.sendToClient(client, {
        type: 'error',
        payload: { code: 'PROJECT_NOT_FOUND', message: `Project not found: ${payload.projectId}` },
      });
      return;
    }
    // Leaving a previous project room on the same socket.
    if (client.projectId && client.clientId && (client.projectId !== payload.projectId || client.clientId !== payload.clientId)) {
      this.removePresence(client);
    }
    const ts = nowIso();
    const presence: PeerPresence = {
      clientId: payload.clientId,
      projectId: payload.projectId,
      name: payload.name,
      role: payload.role,
      color: payload.color,
      activeTab: payload.activeTab,
      activeEpisodeId: payload.activeEpisodeId ?? null,
      ip: client.ip,
      joinedAt: ts,
      lastSeenAt: ts,
    };
    client.clientId = payload.clientId;
    client.projectId = payload.projectId;
    client.actor = {
      clientId: payload.clientId,
      name: payload.name,
      role: payload.role,
      color: payload.color,
    };
    const key = this.presenceKey(payload.projectId, payload.clientId);
    const existing = this.presence.get(key);
    // Preserve original join timestamp on reconnect of the same identity.
    if (existing && existing.presence.projectId === payload.projectId) {
      presence.joinedAt = existing.presence.joinedAt;
    }
    const sockets = this.presenceSockets.get(key) ?? new Set<WebSocket>();
    sockets.add(client.ws);
    this.presenceSockets.set(key, sockets);
    this.presence.set(key, { presence, ws: client.ws });
    this.sweepExpiredLocks();
    this.sendPresenceState(payload.projectId);
  }

  private handlePresenceUpdate(
    client: HubClient,
    message: Extract<ClientWsMessage, { type: 'presence:update' }>,
  ): void {
    if (!client.projectId || !client.clientId) return;
    const key = this.presenceKey(client.projectId, client.clientId);
    const entry = this.presence.get(key);
    const sockets = this.presenceSockets.get(key);
    if (!entry || !sockets || !sockets.has(client.ws)) return;
    entry.ws = client.ws;
    const { activeTab, activeEpisodeId, activeEntityType, activeEntityId } = message.payload;
    const presence = entry.presence;
    presence.activeTab = activeTab as StudioTab;
    presence.lastSeenAt = nowIso();
    if (activeEpisodeId !== undefined) presence.activeEpisodeId = activeEpisodeId;
    if (activeEntityType !== undefined) {
      if (activeEntityType === null) delete presence.activeEntityType;
      else presence.activeEntityType = activeEntityType;
    }
    if (activeEntityId !== undefined) {
      if (activeEntityId === null) delete presence.activeEntityId;
      else presence.activeEntityId = activeEntityId;
    }
    this.sendPresenceState(client.projectId);
  }

  /* -------------------------------- Locks --------------------------------- */

  private lockKey(entityType: EntityType, entityId: string): string {
    return `${entityType}:${entityId}`;
  }

  private resolveEntityProject(entityType: EntityType, entityId: string): string | null {
    try {
      if (entityType === 'shot') return this.store.getShotContext(entityId)?.projectId ?? null;
      if (entityType === 'scene') return this.store.getSceneContext(entityId)?.projectId ?? null;
      if (entityType === 'asset') return this.store.getAsset(entityId)?.projectId ?? null;
    } catch {
      return null;
    }
    return null;
  }

  private sweepExpiredLocks(): void {
    if (this.locks.size === 0) return;
    const now = Date.now();
    const affectedProjects = new Set<string>();
    for (const [key, entry] of this.locks) {
      const expires = Date.parse(entry.lock.expiresAt);
      if (!Number.isFinite(expires) || expires <= now) {
        this.locks.delete(key);
        affectedProjects.add(entry.projectId);
      }
    }
    for (const projectId of affectedProjects) {
      this.sendPresenceState(projectId);
    }
  }

  private handleLockAcquire(
    client: HubClient,
    entityType: EntityType,
    entityId: string,
    force: boolean,
  ): void {
    this.sweepExpiredLocks();
    const holderFailure = (holder?: EntityLock): void => {
      const payload: Record<string, unknown> = { ok: false, entityType, entityId };
      if (holder) payload.holder = holder;
      this.sendToClient(client, { type: 'lock:result', payload });
    };
    if (!client.projectId || !client.clientId || !client.actor) {
      holderFailure();
      return;
    }
    const projectId = this.resolveEntityProject(entityType, entityId);
    if (!projectId || projectId !== client.projectId) {
      holderFailure();
      return;
    }
    const key = this.lockKey(entityType, entityId);
    const existing = this.locks.get(key);
    const now = Date.now();
    if (existing) {
      if (existing.lock.clientId === client.clientId) {
        // Refresh own lock (idempotent acquisition).
        existing.lock.expiresAt = new Date(now + this.lockTtlMs).toISOString();
        this.sendToClient(client, { type: 'lock:result', payload: { ok: true, entityType, entityId, holder: existing.lock } });
        this.sendPresenceState(projectId);
        return;
      }
      if (!(force && client.actor.role === 'director')) {
        holderFailure(existing.lock);
        return;
      }
      // Director force takeover: notify all previous holder sockets and replace.
      const takeover: EntityLock = {
        entityType,
        entityId,
        clientId: client.clientId,
        holderName: client.actor.name,
        holderRole: client.actor.role as StudioRole,
        holderColor: client.actor.color,
        acquiredAt: new Date(now).toISOString(),
        expiresAt: new Date(now + this.lockTtlMs).toISOString(),
      };
      this.locks.set(key, { lock: takeover, projectId });
      this.notifyLockLost(projectId, existing.lock.clientId, entityType, entityId, {
        holder: takeover,
        exclude: client.ws,
      });
      this.sendToClient(client, { type: 'lock:result', payload: { ok: true, entityType, entityId, holder: takeover } });
      this.sendPresenceState(projectId);
      return;
    }
    const lock: EntityLock = {
      entityType,
      entityId,
      clientId: client.clientId,
      holderName: client.actor.name,
      holderRole: client.actor.role as StudioRole,
      holderColor: client.actor.color,
      acquiredAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.lockTtlMs).toISOString(),
    };
    this.locks.set(key, { lock, projectId });
    this.sendToClient(client, { type: 'lock:result', payload: { ok: true, entityType, entityId, holder: lock } });
    this.sendPresenceState(projectId);
  }

  private handleLockRelease(client: HubClient, entityType: EntityType, entityId: string): void {
    this.sweepExpiredLocks();
    const key = this.lockKey(entityType, entityId);
    const existing = this.locks.get(key);
    if (!existing) {
      this.sendToClient(client, { type: 'lock:result', payload: { ok: true, entityType, entityId } });
      return;
    }
    if (existing.projectId !== client.projectId) {
      this.sendToClient(client, {
        type: 'lock:result',
        payload: { ok: false, entityType, entityId },
      });
      return;
    }
    const isOwner = client.clientId === existing.lock.clientId;
    const isDirector = client.actor?.role === 'director';
    if (!isOwner && !isDirector) {
      this.sendToClient(client, {
        type: 'lock:result',
        payload: { ok: false, entityType, entityId, holder: existing.lock },
      });
      return;
    }
    this.locks.delete(key);
    this.sendToClient(client, { type: 'lock:result', payload: { ok: true, entityType, entityId } });
    if (!isOwner && isDirector) {
      this.notifyLockLost(existing.projectId, existing.lock.clientId, entityType, entityId);
    }
    this.sendPresenceState(existing.projectId);
  }

  private findClientSockets(projectId: string, clientId: string): WebSocket[] {
    const result = new Set<WebSocket>();
    for (const [ws, client] of this.clients) {
      if (client.projectId === projectId && client.clientId === clientId && ws.readyState === WebSocket.OPEN) {
        result.add(ws);
      }
    }
    const sockets = this.presenceSockets.get(this.presenceKey(projectId, clientId));
    if (sockets) {
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN && this.clients.has(ws)) result.add(ws);
      }
    }
    return [...result];
  }

  private notifyLockLost(
    projectId: string,
    clientId: string,
    entityType: EntityType,
    entityId: string,
    options: { holder?: EntityLock; exclude?: WebSocket } = {},
  ): void {
    for (const ws of this.findClientSockets(projectId, clientId)) {
      if (ws === options.exclude) continue;
      const payload: Record<string, unknown> = { ok: false, entityType, entityId };
      if (options.holder) payload.holder = options.holder;
      this.send(ws, { type: 'lock:result', payload });
    }
  }

  /* -------------------------------- Chat ---------------------------------- */

  private handleChatSend(client: HubClient, content: string, shotRefId: string | null): void {
    if (!client.projectId || !client.actor) return;
    const project = this.store.getProject(client.projectId);
    if (!project) return;
    const actor = client.actor;
    let message: ChatMessage;
    try {
      message = this.store.addChat({
        projectId: client.projectId,
        actor: {
          clientId: actor.clientId,
          name: actor.name,
          role: actor.role,
          color: actor.color,
        },
        content,
        shotRefId: shotRefId ?? undefined,
      });
    } catch {
      return;
    }
    const payloadMessage = { ...message, clientId: client.clientId };
    this.broadcast(client.projectId, { type: 'chat:message', payload: { message: payloadMessage } });
  }

  /* ------------------------------ Presence -------------------------------- */

  private presenceKey(projectId: string, clientId: string): string {
    return `${projectId}\u0000${clientId}`;
  }

  private peersFor(projectId: string): PeerPresence[] {
    const peers: PeerPresence[] = [];
    for (const entry of this.presence.values()) {
      if (entry.presence.projectId === projectId) peers.push(entry.presence);
    }
    return peers;
  }

  private locksFor(projectId: string): EntityLock[] {
    const locks: EntityLock[] = [];
    for (const entry of this.locks.values()) {
      if (entry.projectId === projectId) locks.push(entry.lock);
    }
    return locks;
  }

  private sendPresenceState(projectId: string): void {
    const project = this.store.getProject(projectId);
    const payload = {
      peers: this.peersFor(projectId),
      locks: this.locksFor(projectId),
      serverRevision: project?.revision ?? 0,
    };
    this.broadcast(projectId, { type: 'presence:state', payload });
  }

  private removePresence(client: HubClient): void {
    if (!client.projectId || !client.clientId) return;
    const projectId = client.projectId;
    const clientId = client.clientId;
    const key = this.presenceKey(projectId, clientId);
    const hadPresence = this.presence.has(key);
    const sockets = this.presenceSockets.get(key);
    if (sockets) {
      sockets.delete(client.ws);
      const remaining = [...sockets].filter(
        (ws) => ws !== client.ws && this.clients.has(ws) && ws.readyState === WebSocket.OPEN,
      );
      if (remaining.length > 0) {
        this.presenceSockets.set(key, new Set(remaining));
        const entry = this.presence.get(key);
        if (entry && !remaining.includes(entry.ws)) {
          this.presence.set(key, { presence: entry.presence, ws: remaining[0]! });
        }
        // Another tab with the same clientId is still alive: keep presence and locks.
        if (hadPresence) this.sendPresenceState(projectId);
        return;
      }
      this.presenceSockets.delete(key);
    }
    this.presence.delete(key);
    let locksChanged = false;
    for (const [lockKey, lockEntry] of this.locks) {
      if (lockEntry.projectId === projectId && lockEntry.lock.clientId === clientId) {
        this.locks.delete(lockKey);
        locksChanged = true;
      }
    }
    if (hadPresence || locksChanged) {
      this.sendPresenceState(projectId);
    }
  }

  private handleClose(client: HubClient): void {
    this.clients.delete(client.ws);
    if (client.projectId && client.clientId) {
      this.removePresence(client);
    }
  }

  /* --------------------------- Route broadcast API ------------------------ */

  /** Broadcast a `project:event` after a successful REST mutation. */
  broadcastProjectEvent(
    projectId: string,
    eventType: ProjectEventType,
    payload: unknown,
    actor: ActorInfo,
    revision: number,
  ): void {
    const actorPayload: ActorInfo = { ...actor };
    if (!actorPayload.clientId) delete actorPayload.clientId;
    this.projectRevisions.set(projectId, revision);
    const message: ProjectEventMessage = {
      type: 'project:event',
      payload: {
        revision,
        eventType,
        actor: actorPayload,
        payload,
        timestamp: nowIso(),
      },
    };
    this.broadcast(projectId, message);
  }

  /** Broadcast project deletion, then tear down all room presence and locks. */
  closeProjectRoom(projectId: string, actor: ActorInfo): void {
    const revision = this.projectRevisions.get(projectId) ?? this.store.getProject(projectId)?.revision ?? 0;
    const actorPayload: ActorInfo = { ...actor };
    if (!actorPayload.clientId) delete actorPayload.clientId;
    const message = {
      type: 'project:event',
      payload: {
        revision,
        eventType: 'project:deleted' as ProjectEventType,
        actor: actorPayload,
        payload: { projectId, deletedId: projectId },
        timestamp: nowIso(),
      },
    } as ProjectEventMessage;
    this.broadcast(projectId, message);
    for (const [key, entry] of this.locks) {
      if (entry.projectId === projectId) this.locks.delete(key);
    }
    for (const [key, entry] of this.presence) {
      if (entry.presence.projectId === projectId) this.presence.delete(key);
    }
    const keyPrefix = `${projectId}\u0000`;
    for (const key of [...this.presenceSockets.keys()]) {
      if (key.startsWith(keyPrefix)) this.presenceSockets.delete(key);
    }
    this.projectRevisions.delete(projectId);
    this.sendPresenceState(projectId);
    for (const client of this.clients.values()) {
      if (client.projectId === projectId) {
        client.projectId = undefined;
        client.clientId = undefined;
        client.actor = undefined;
      }
    }
  }

  /** Broadcast a persisted chat message to every collaborator in the room. */
  broadcastChat(projectId: string, message: ChatMessage): void {
    this.broadcast(projectId, { type: 'chat:message', payload: { message } });
  }

  /** Broadcast async render progress (FFmpeg jobs, frame/video generation). */
  broadcastRenderProgress(projectId: string, job: RenderJob): void {
    this.broadcast(projectId, { type: 'render:progress', payload: { job } });
  }

  /** Push a project activity log entry through the canonical project:event channel. */
  broadcastActivity(projectId: string, activity: ActivityLog): void {
    const actor: ActorInfo = {
      name: activity.actorName,
      role: activity.actorRole,
      color: activity.actorColor,
    };
    const revision = this.store.getProject(projectId)?.revision ?? this.projectRevisions.get(projectId) ?? 0;
    this.broadcastProjectEvent(projectId, 'activity:created', { activity }, actor, revision);
  }

  /* ------------------------------ Introspection --------------------------- */

  getConnectedClients(projectId?: string): number {
    let count = 0;
    for (const client of this.clients.values()) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (projectId && client.projectId !== projectId) continue;
      count += 1;
    }
    return count;
  }

  getPeers(projectId: string): PeerPresence[] {
    this.sweepExpiredLocks();
    return this.peersFor(projectId);
  }

  getLocks(projectId: string): EntityLock[] {
    this.sweepExpiredLocks();
    return this.locksFor(projectId);
  }

  getEntityLock(entityType: EntityType, entityId: string): EntityLock | undefined {
    this.sweepExpiredLocks();
    return this.locks.get(this.lockKey(entityType, entityId))?.lock;
  }

  evictEntityLock(entityType: EntityType, entityId: string): void {
    const key = this.lockKey(entityType, entityId);
    const existing = this.locks.get(key);
    if (!existing) return;
    this.locks.delete(key);
    this.notifyLockLost(existing.projectId, existing.lock.clientId, entityType, entityId);
    this.sendPresenceState(existing.projectId);
  }

  /** Close every active WebSocket so clients must re-authenticate with the new PIN. */
  disconnectAllForPinChange(): void {
    const sockets = new Set<WebSocket>();
    for (const ws of this.clients.keys()) sockets.add(ws);
    for (const ws of this.wss.clients) sockets.add(ws);
    for (const ws of sockets) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(4401, 'PIN_UPDATED');
        } else if (ws.readyState !== WebSocket.CLOSED) {
          ws.terminate();
        }
      } catch {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
    }
  }

  /* -------------------------------- Shutdown ------------------------------ */

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.heartbeatTimer = null;
    this.sweepTimer = null;
    this.detach();
    for (const ws of this.wss.clients) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    for (const ws of this.clients.keys()) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    this.presence.clear();
    this.presenceSockets.clear();
    this.locks.clear();
    this.projectRevisions.clear();
    await new Promise<void>((resolve) => {
      try {
        this.wss.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}

export function formatWsPinError(): string {
  return 'Room PIN required';
}
