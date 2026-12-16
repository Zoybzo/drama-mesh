import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp, type CreateAppOptions, type DramaMeshApp } from '../app.js';

export interface TestApp {
  instance: DramaMeshApp;
  dataDir: string;
  baseUrl: string;
  wsUrl: string;
  cleanup: () => Promise<void>;
}

export async function makeTestApp(
  options: Partial<CreateAppOptions> & { seed?: boolean } = {},
): Promise<TestApp> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'dramamesh-test-'));
  const instance = await createApp({
    dataDir,
    seed: false,
    ...options,
  });
  const started = await instance.start(0, '127.0.0.1');
  const baseUrl = `http://127.0.0.1:${started.port}`;
  return {
    instance,
    dataDir,
    baseUrl,
    wsUrl: `ws://127.0.0.1:${started.port}/ws`,
    cleanup: async () => {
      await instance.close();
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
  text: string;
}

export interface ApiOptions {
  body?: unknown;
  headers?: Record<string, string>;
  raw?: boolean;
}

export async function api<T = any>(
  baseUrl: string,
  method: string,
  route: string,
  options: ApiOptions = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    if (options.body instanceof FormData || typeof options.body === 'string' || Buffer.isBuffer(options.body)) {
      body = options.body as BodyInit;
      if (typeof options.body === 'string' && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
    } else {
      body = JSON.stringify(options.body);
      headers['Content-Type'] = 'application/json';
    }
  }
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body });
  const text = await response.text();
  let parsed: unknown = text;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json') && text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: response.status, body: parsed as T, headers: response.headers, text };
}

export function actorHeaders(
  name: string,
  role = 'director',
  color = '#F59E0B',
  clientId?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'x-actor-name': encodeURIComponent(name),
    'x-actor-role': role,
    'x-actor-color': color,
  };
  if (clientId) headers['x-client-id'] = clientId;
  return headers;
}

export interface WsClientOptions {
  projectId: string;
  name: string;
  role?: string;
  color?: string;
  clientId: string;
  pin?: string;
}

export interface WaitOptions {
  timeout?: number;
}

export class TestWsClient {
  readonly messages: Array<Record<string, any>> = [];
  private readonly waiters: Array<{
    predicate: (msg: Record<string, any>) => boolean;
    resolve: (msg: Record<string, any>) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(
    readonly ws: WebSocket,
    readonly label: string,
  ) {
    ws.on('message', (raw) => {
      let message: Record<string, any>;
      try {
        message = JSON.parse(raw.toString()) as Record<string, any>;
      } catch {
        return;
      }
      this.messages.push(message);
      for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
        const waiter = this.waiters[index]!;
        if (waiter.predicate(message)) {
          clearTimeout(waiter.timer);
          this.waiters.splice(index, 1);
          waiter.resolve(message);
        }
      }
    });
    ws.on('close', () => {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`${this.label}: WebSocket closed while waiting`));
      }
    });
  }

  send(payload: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(payload));
  }

  waitFor(
    predicate: (message: Record<string, any>) => boolean,
    options: WaitOptions = {},
  ): Promise<Record<string, any>> {
    const existing = this.messages.find((message) => predicate(message));
    if (existing) return Promise.resolve(existing);
    const timeout = options.timeout ?? 8000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((item) => item.timer === timer);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(
          new Error(
            `${this.label}: timeout after ${timeout}ms waiting for WS message; got ${this.messages.length} messages: ${this.messages
              .slice(-6)
              .map((item) => item.type)
              .join(',')}`,
          ),
        );
      }, timeout);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  waitForType(type: string, options: WaitOptions = {}): Promise<Record<string, any>> {
    return this.waitFor((message) => message.type === type, options);
  }

  clearMessages(): void {
    this.messages.length = 0;
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.ws.terminate();
        resolve();
      }, 2000);
      this.ws.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.close();
    });
  }
}

export async function connectWs(baseWsUrl: string, options: WsClientOptions): Promise<TestWsClient> {
  const headers: Record<string, string> = {
    'x-client-id': options.clientId,
    'x-actor-name': encodeURIComponent(options.name),
    'x-actor-role': options.role ?? 'director',
    'x-actor-color': options.color ?? '#F59E0B',
  };
  if (options.pin) headers['x-room-pin'] = options.pin;
  const url = `${baseWsUrl}?projectId=${encodeURIComponent(options.projectId)}`;
  const ws = new WebSocket(url, { headers });
  const client = new TestWsClient(ws, `${options.name}(${options.clientId})`);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`WS connection timeout for ${options.name}`)), 8000);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  client.send({
    type: 'presence:join',
    payload: {
      clientId: options.clientId,
      projectId: options.projectId,
      name: options.name,
      role: options.role ?? 'director',
      color: options.color ?? '#F59E0B',
      activeTab: 'script',
    },
  });
  return client;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pollUntil<T>(
  fn: () => Promise<T | undefined | null | false>,
  options: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const intervalMs = options.intervalMs ?? 250;
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`pollUntil timeout (${options.label ?? 'condition'}) after ${timeoutMs}ms`);
    }
    await sleep(intervalMs);
  }
}
