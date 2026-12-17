import {
  parseServerWsMessage,
  type ClientWsMessage,
  type EntityType,
  type PresenceJoinMessage,
  type PresenceUpdateMessage,
  type ServerWsMessage,
} from '@drama-mesh/shared';

export type WsStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface WsClientCallbacks {
  onStatus?: (status: WsStatus) => void;
  onMessage?: (message: ServerWsMessage) => void;
  onRtt?: (rttMs: number) => void;
  /** Fired once when the server rejects the socket with an auth close code (PIN changed / revoked). */
  onAuthRequired?: () => void;
}

const HEARTBEAT_INTERVAL_MS = 3000;
const MAX_RECONNECT_DELAY_MS = 15000;
const BASE_RECONNECT_DELAY_MS = 700;
/** Server close code signalling PIN updated / auth failure; do not auto-reconnect on this. */
const AUTH_FAILURE_CLOSE_CODE = 4401;
/** Cap consecutive handshake failures that never reached `onopen` (e.g. 401 upgrade loops). */
const MAX_CONNECT_FAILURES = 6;

/**
 * Resilient LAN collaboration WebSocket client.
 * - Builds the `/ws` URL from the current window location (works both through
 *   the Vite dev proxy and the production single-port server).
 * - Exponential backoff reconnect with jitter.
 * - Periodic `sync:ping` heartbeats to measure LAN round-trip latency.
 */
export class StudioWsClient {
  private callbacks: WsClientCallbacks;
  private ws: WebSocket | null = null;
  private projectId: string | null = null;
  private pin: string | null = null;
  private manualClose = true;
  private attempts = 0;
  /** True once the current `connect()` cycle has seen an `onopen`. */
  private openedOnce = false;
  /** Consecutive failures before the first successful `onopen` of the current `connect()` cycle. */
  private consecutiveConnectFailures = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private status: WsStatus = 'idle';

  constructor(callbacks: WsClientCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getStatus(): WsStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  connect(projectId: string, pin: string | null = null): void {
    this.teardown();
    this.projectId = projectId;
    this.pin = pin && pin.trim() ? pin.trim() : null;
    this.manualClose = false;
    this.attempts = 0;
    this.openedOnce = false;
    this.consecutiveConnectFailures = 0;
    this.openSocket();
  }

  disconnect(): void {
    this.manualClose = true;
    this.projectId = null;
    this.pin = null;
    this.teardown();
    this.emitStatus('idle');
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private teardown(): void {
    this.clearReconnectTimer();
    this.stopHeartbeat();
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      try {
        socket.close();
      } catch {
        // ignore
      }
    }
  }

  private buildUrl(): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const project = this.projectId ?? '';
    let url = `${protocol}//${window.location.host}/ws?projectId=${encodeURIComponent(project)}`;
    if (this.pin) {
      url += `&pin=${encodeURIComponent(this.pin)}`;
    }
    return url;
  }

  private emitStatus(status: WsStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.callbacks.onStatus?.(status);
  }

  /**
   * Records a failed connection handshake. Returns `false` when the pre-open
   * failure budget is exhausted and auto-reconnect must stop.
   */
  private markConnectFailure(): boolean {
    if (this.openedOnce) return true;
    this.consecutiveConnectFailures += 1;
    if (this.consecutiveConnectFailures >= MAX_CONNECT_FAILURES) {
      this.emitStatus('disconnected');
      return false;
    }
    return true;
  }

  private openSocket(): void {
    if (!this.projectId || this.manualClose) return;
    this.emitStatus(this.attempts > 0 ? 'reconnecting' : 'connecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.buildUrl());
    } catch {
      if (!this.markConnectFailure()) return;
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.attempts = 0;
      this.openedOnce = true;
      this.consecutiveConnectFailures = 0;
      this.emitStatus('connected');
      this.startHeartbeat();
    };

    socket.onmessage = (event: MessageEvent) => {
      if (this.ws !== socket) return;
      const message = parseServerWsMessage(event.data as unknown);
      if (!message) return;
      if (message.type === 'sync:pong') {
        const rtt = Math.max(0, Math.round(Date.now() - message.payload.ts));
        if (Number.isFinite(rtt) && rtt < 60_000) {
          this.callbacks.onRtt?.(rtt);
        }
      }
      this.callbacks.onMessage?.(message);
    };

    socket.onerror = () => {
      // Browsers follow `error` with `close`; reconnect is scheduled there.
    };

    socket.onclose = (event: CloseEvent) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopHeartbeat();
      if (this.manualClose) {
        this.emitStatus('idle');
        return;
      }
      if (event.code === AUTH_FAILURE_CLOSE_CODE) {
        this.manualClose = true;
        this.clearReconnectTimer();
        this.emitStatus('disconnected');
        this.callbacks.onAuthRequired?.();
        return;
      }
      if (!this.markConnectFailure()) return;
      this.emitStatus('reconnecting');
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.reconnectTimer !== null) return;
    const exponential = Math.min(
      MAX_RECONNECT_DELAY_MS,
      BASE_RECONNECT_DELAY_MS * 2 ** Math.min(this.attempts, 5),
    );
    const jitter = Math.floor(Math.random() * 300);
    const delay = exponential + jitter;
    this.attempts = Math.min(this.attempts + 1, 6);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose && this.projectId) {
        this.openSocket();
      }
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.sendPing();
    this.heartbeatTimer = window.setInterval(() => {
      this.sendPing();
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  send(message: ClientWsMessage): boolean {
    const socket = this.ws;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  sendPing(): boolean {
    return this.send({ type: 'sync:ping', payload: { ts: Date.now() } });
  }

  sendPresenceJoin(payload: PresenceJoinMessage['payload']): boolean {
    return this.send({ type: 'presence:join', payload });
  }

  sendPresenceUpdate(payload: PresenceUpdateMessage['payload']): boolean {
    return this.send({ type: 'presence:update', payload });
  }

  sendLockAcquire(entityType: EntityType, entityId: string, force = false): boolean {
    return this.send({
      type: 'lock:acquire',
      payload: force ? { entityType, entityId, force: true } : { entityType, entityId },
    });
  }

  sendLockRelease(entityType: EntityType, entityId: string): boolean {
    return this.send({ type: 'lock:release', payload: { entityType, entityId } });
  }

  sendChat(content: string, shotRefId?: string | null): boolean {
    const payload: { content: string; shotRefId?: string | null } = { content };
    if (shotRefId) payload.shotRefId = shotRefId;
    return this.send({ type: 'chat:send', payload });
  }
}
