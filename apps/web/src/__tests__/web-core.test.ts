import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, Project, ProjectBundle } from '@drama-mesh/shared';

/* -------------------------------------------------------------------------- */
/* Test environment helpers                                                     */
/* -------------------------------------------------------------------------- */

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.has(key) ? this.values.get(key)! : null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  /** Test helper: simulate a successful handshake. */
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({ type: 'open' } as Event);
  }

  /** Test helper: simulate the socket closing from the server/network side. */
  failClose(code = 1006, reason = ''): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ type: 'close', code, reason } as CloseEvent);
  }
}

interface BrowserEnv {
  fetchMock: ReturnType<typeof vi.fn>;
  localStorage: MemoryStorage;
  sessionStorage: MemoryStorage;
  reload: ReturnType<typeof vi.fn>;
}

function setupBrowserEnv(): BrowserEnv {
  FakeWebSocket.instances = [];
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const reload = vi.fn();
  const fetchMock = vi.fn();

  const win = {
    localStorage,
    sessionStorage,
    location: {
      protocol: 'http:',
      host: '127.0.0.1:5173',
      reload,
    },
    setTimeout: (handler: TimerHandler, timeout?: number) =>
      globalThis.setTimeout(handler, timeout),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
    setInterval: (handler: TimerHandler, timeout?: number) =>
      globalThis.setInterval(handler, timeout),
    clearInterval: (id: number) => globalThis.clearInterval(id),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('sessionStorage', sessionStorage);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('WebSocket', FakeWebSocket);

  return { fetchMock, localStorage, sessionStorage, reload };
}

async function flushPromises(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

function makeProject(id: string, title = `项目-${id}`): Project {
  return {
    id,
    title,
    logline: '一句测试日志',
    genre: '都市悬疑',
    visualStyle: '写实电影感',
    aspectRatio: '9:16',
    revision: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeEpisode(projectId: string, orderIndex: number, id = `ep-${orderIndex}`): Episode {
  return {
    id,
    projectId,
    episodeNumber: orderIndex,
    title: `第${orderIndex}集`,
    synopsis: '测试梗概',
    orderIndex,
    bgmVolume: 0.3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeBundle(projectId: string, episodes: Episode[] = [makeEpisode(projectId, 1)]): ProjectBundle {
  return {
    project: makeProject(projectId),
    episodes,
    scenes: [],
    assets: [],
    shots: [],
    pins: [],
    activities: [],
    chatMessages: [],
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let env: BrowserEnv;

beforeEach(() => {
  vi.resetModules();
  env = setupBrowserEnv();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- */
/* API client: error parsing, auth gate, soft-lock retry                        */
/* -------------------------------------------------------------------------- */

describe('api client error parsing and auth gates', () => {
  it('extractErrorPayload handles plain strings, error strings and nested error objects', async () => {
    const { extractErrorPayload } = await import('../lib/api');

    expect(extractErrorPayload('门禁 PIN 错误')).toEqual({ message: '门禁 PIN 错误' });
    expect(extractErrorPayload({ error: 'PIN_REQUIRED' })).toEqual({
      code: 'PIN_REQUIRED',
      message: 'PIN_REQUIRED',
    });
    expect(extractErrorPayload({ error: { code: 'BAD_REQUEST', message: '缺少标题字段' } })).toEqual({
      code: 'BAD_REQUEST',
      message: '缺少标题字段',
    });
    expect(extractErrorPayload({ code: 'ENTITY_LOCKED', message: '该镜头正被其他成员编辑中' })).toEqual({
      code: 'ENTITY_LOCKED',
      message: '该镜头正被其他成员编辑中',
    });
    expect(extractErrorPayload({})).toEqual({ code: undefined, message: undefined });
  });

  it('api-director.extractLastFrame encodes path/body and surfaces a plain-text error payload', async () => {
    env.fetchMock.mockResolvedValue(
      new Response('目标镜头不存在或尚未生成定帧', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }),
    );

    const director = await import('../lib/api-director');

    await expect(director.extractLastFrame('shot/1', 'shot-2')).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: '目标镜头不存在或尚未生成定帧',
    });

    expect(env.fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = env.fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/shots/shot%2F1/extract-last-frame');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ targetShotId: 'shot-2' }));
  });

  it('api-director.productionPackUrl appends format and stored room PIN, and mediaUrl scopes PIN to media', async () => {
    const identity = await import('../lib/identity');
    const director = await import('../lib/api-director');
    const api = await import('../lib/api');

    expect(director.productionPackUrl('ep 1')).toBe('/api/episodes/ep%201/export/production-pack');

    identity.setStoredRoomPin('0042');
    expect(director.productionPackUrl('ep 1', 'json')).toBe(
      '/api/episodes/ep%201/export/production-pack?format=json&pin=0042',
    );
    expect(api.mediaUrl('/media/projects/p1/audio.mp3')).toBe(
      '/media/projects/p1/audio.mp3?pin=0042',
    );
    expect(api.mediaUrl('/media/projects/p1/audio.mp3?download=1')).toBe(
      '/media/projects/p1/audio.mp3?download=1&pin=0042',
    );
    expect(api.mediaUrl('/assets/static.png')).toBe('/assets/static.png');
    expect(api.mediaUrl(null)).toBe('');
  });

  it('401 PIN_REQUIRED opens the PIN gate handler and throws an ApiError', async () => {
    env.fetchMock.mockResolvedValue(
      jsonResponse(401, { code: 'PIN_REQUIRED', message: '请输入房间 PIN', pinRequired: true }),
    );

    const api = await import('../lib/api');
    const pinHandler = vi.fn();
    api.setPinRequiredHandler(pinHandler);

    await expect(api.request('/api/projects')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'PIN_REQUIRED',
      message: '请输入房间 PIN',
    });
    expect(pinHandler).toHaveBeenCalledTimes(1);
  });

  it('401 plain-text error body is preserved and skipPinHandler suppresses the PIN gate callback', async () => {
    env.fetchMock.mockImplementation(
      async () => new Response('房间已启用 PIN 门禁', { status: 401 }),
    );

    const api = await import('../lib/api');
    const pinHandler = vi.fn();
    api.setPinRequiredHandler(pinHandler);

    await expect(api.request('/api/projects')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      message: '房间已启用 PIN 门禁',
    });
    expect(pinHandler).toHaveBeenCalledTimes(1);

    await expect(
      api.request('/api/network/verify-pin', {
        method: 'POST',
        body: { pin: '0000' },
        skipPinHandler: true,
      }),
    ).rejects.toMatchObject({ status: 401, message: '房间已启用 PIN 门禁' });
    expect(pinHandler).toHaveBeenCalledTimes(1);
  });

  it('requestText returns raw text for successful non-JSON responses', async () => {
    env.fetchMock.mockResolvedValue(new Response('# 生产包\n\n内容', { status: 200 }));

    const api = await import('../lib/api');
    const text = await api.requestText('/api/episodes/ep-1/export/production-pack');

    expect(text).toBe('# 生产包\n\n内容');
  });
});

describe('api client 423 soft-lock conflict handling', () => {
  const lockedPayload = {
    code: 'ENTITY_LOCKED',
    message: '该镜头正由其他成员编辑中',
    details: {
      entityType: 'shot',
      entityId: 'shot-42',
      lock: {
        holderName: '编剧·苏',
        holderRole: 'writer',
        holderColor: '#38bdf8',
      },
    },
  };

  it('director force takeover replays the request once with x-lock-force: 1 after lockConflictHandler resolves true', async () => {
    env.fetchMock
      .mockResolvedValueOnce(jsonResponse(423, lockedPayload))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

    const api = await import('../lib/api');
    const identity = await import('../lib/identity');
    identity.saveLocalIdentity({ name: '导演测试', role: 'director', color: '#f59e0b' });
    const conflictHandler = vi.fn().mockResolvedValue(true);
    api.setLockConflictHandler(conflictHandler);

    const result = await api.request<{ ok: boolean }>('/api/shots/shot-42', {
      method: 'PATCH',
      body: { title: '新镜头标题' },
    });

    expect(result).toEqual({ ok: true });
    expect(conflictHandler).toHaveBeenCalledTimes(1);
    expect(conflictHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'shot',
        entityId: 'shot-42',
        holderName: '编剧·苏',
        holderRole: 'writer',
        holderColor: '#38bdf8',
        message: '该镜头正由其他成员编辑中',
      }),
    );

    expect(env.fetchMock).toHaveBeenCalledTimes(2);
    const firstInit = env.fetchMock.mock.calls[0]![1] as RequestInit;
    const secondInit = env.fetchMock.mock.calls[1]![1] as RequestInit;
    expect((firstInit.headers as Headers).get('x-lock-force')).toBeNull();
    expect((secondInit.headers as Headers).get('x-lock-force')).toBe('1');
    expect(secondInit.method).toBe('PATCH');
    expect(secondInit.body).toBe(JSON.stringify({ title: '新镜头标题' }));
  });

  it('non-director force confirmation does not retry and throws ApiError with holder fallback message', async () => {
    env.fetchMock.mockResolvedValue(
      jsonResponse(423, {
        code: 'ENTITY_LOCKED',
        details: {
          entityType: 'shot',
          entityId: 'shot-7',
          holderName: '美术·阿林',
          holderRole: 'artist',
        },
      }),
    );

    const api = await import('../lib/api');
    const identity = await import('../lib/identity');
    identity.saveLocalIdentity({ name: '编剧测试', role: 'writer', color: '#38bdf8' });
    const conflictHandler = vi.fn().mockResolvedValue(true);
    api.setLockConflictHandler(conflictHandler);

    await expect(
      api.request('/api/shots/shot-7', { method: 'PATCH', body: { title: '被占用的标题' } }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 423,
      code: 'ENTITY_LOCKED',
      message: '该内容正在被 美术·阿林 编辑，请稍后重试或由导演强制接管。',
    });

    expect(conflictHandler).toHaveBeenCalledTimes(1);
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('declining the conflict (handler resolves false) throws the server message and never retries', async () => {
    env.fetchMock.mockResolvedValue(jsonResponse(423, lockedPayload));

    const api = await import('../lib/api');
    const identity = await import('../lib/identity');
    identity.saveLocalIdentity({ name: '导演测试', role: 'director', color: '#f59e0b' });
    const conflictHandler = vi.fn().mockResolvedValue(false);
    api.setLockConflictHandler(conflictHandler);

    await expect(
      api.request('/api/shots/shot-42', { method: 'PATCH', body: { title: '取消修改' } }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 423,
      code: 'ENTITY_LOCKED',
      message: '该镜头正由其他成员编辑中',
    });

    expect(conflictHandler).toHaveBeenCalledTimes(1);
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
  });
});

/* -------------------------------------------------------------------------- */
/* ws-client: URL building, heartbeat, auth close code, failure cap             */
/* -------------------------------------------------------------------------- */

describe('StudioWsClient connection lifecycle', () => {
  it('connects with encoded project/PIN, sends heartbeats, and cleans up on disconnect', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const statuses: string[] = [];
    const { StudioWsClient } = await import('../lib/ws-client');

    const client = new StudioWsClient({ onStatus: (status) => statuses.push(status) });
    client.connect('project 1', '0246');

    expect(FakeWebSocket.instances).toHaveLength(1);
    const socket = FakeWebSocket.instances[0]!;
    expect(socket.url).toBe('ws://127.0.0.1:5173/ws?projectId=project%201&pin=0246');
    expect(statuses).toEqual(['connecting']);

    socket.open();
    expect(client.getStatus()).toBe('connected');
    expect(client.isConnected()).toBe(true);
    expect(statuses).toEqual(['connecting', 'connected']);

    const sentPings = () =>
      socket.sent.map((raw) => JSON.parse(raw) as { type: string; payload?: unknown });
    expect(sentPings()[0]?.type).toBe('sync:ping');

    await vi.advanceTimersByTimeAsync(3000);
    expect(sentPings().filter((message) => message.type === 'sync:ping')).toHaveLength(2);

    expect(client.sendLockAcquire('shot', 'shot-1', true)).toBe(true);
    expect(sentPings().at(-1)).toMatchObject({
      type: 'lock:acquire',
      payload: { entityType: 'shot', entityId: 'shot-1', force: true },
    });

    client.disconnect();
    expect(client.getStatus()).toBe('idle');
    expect(client.isConnected()).toBe(false);
    expect(socket.closed).toBe(true);
    expect(statuses).toEqual(['connecting', 'connected', 'idle']);

    const sentBefore = socket.sent.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(socket.sent).toHaveLength(sentBefore);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('4401 auth close stops reconnection and fires onAuthRequired', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const statuses: string[] = [];
    const onAuthRequired = vi.fn();
    const { StudioWsClient } = await import('../lib/ws-client');

    const client = new StudioWsClient({
      onStatus: (status) => statuses.push(status),
      onAuthRequired,
    });
    client.connect('p-auth', '2468');

    FakeWebSocket.instances[0]!.failClose(4401, 'PIN changed');

    expect(client.getStatus()).toBe('disconnected');
    expect(onAuthRequired).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(statuses).toEqual(['connecting', 'disconnected']);
  });

  it('stops auto-reconnecting after 6 consecutive pre-open failures and backs off exponentially', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const statuses: string[] = [];
    const { StudioWsClient } = await import('../lib/ws-client');

    const client = new StudioWsClient({ onStatus: (status) => statuses.push(status) });
    client.connect('p-fail');

    const expectedDelays = [700, 1400, 2800, 5600, 11200];
    for (let index = 0; index < expectedDelays.length; index += 1) {
      const socket = FakeWebSocket.instances[index]!;
      socket.failClose(1006);
      expect(client.getStatus()).toBe('reconnecting');
      expect(FakeWebSocket.instances).toHaveLength(index + 1);

      await vi.advanceTimersByTimeAsync(expectedDelays[index]! - 1);
      expect(FakeWebSocket.instances).toHaveLength(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWebSocket.instances).toHaveLength(index + 2);
    }

    expect(FakeWebSocket.instances).toHaveLength(6);
    FakeWebSocket.instances[5]!.failClose(1006);

    expect(client.getStatus()).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeWebSocket.instances).toHaveLength(6);
    expect(statuses.filter((status) => status === 'disconnected')).toHaveLength(1);
    expect(statuses).toEqual(['connecting', 'reconnecting', 'disconnected']);
  });

  it('resets the pre-open failure budget after a successful open', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { StudioWsClient } = await import('../lib/ws-client');

    const client = new StudioWsClient();
    client.connect('p-reset');
    FakeWebSocket.instances[0]!.open();
    expect(client.getStatus()).toBe('connected');

    for (let index = 1; index <= 7; index += 1) {
      FakeWebSocket.instances[index - 1]!.failClose(1006);
      expect(client.getStatus()).toBe('reconnecting');
      await vi.advanceTimersByTimeAsync(700);
      expect(FakeWebSocket.instances).toHaveLength(index + 1);
      const next = FakeWebSocket.instances[index]!;
      next.open();
      expect(client.getStatus()).toBe('connected');
    }

    expect(FakeWebSocket.instances).toHaveLength(8);
    client.disconnect();
    expect(client.getStatus()).toBe('idle');
  });
});

/* -------------------------------------------------------------------------- */
/* useStudioStore: cross-project race guards, lockConflict cleanup              */
/* -------------------------------------------------------------------------- */

describe('useStudioStore project bundle concurrency', () => {
  it('ignores an older openProject response when a newer project was opened afterwards', async () => {
    vi.useFakeTimers();
    const apiMod = await import('../lib/api');
    const deferred = new Map<string, (bundle: ProjectBundle) => void>();
    vi.spyOn(apiMod.api, 'getProject').mockImplementation(
      (projectId) =>
        new Promise<ProjectBundle>((resolve) => {
          deferred.set(projectId, resolve);
        }),
    );
    const { useStudioStore } = await import('../store/useStudioStore');

    const first = useStudioStore.getState().openProject('p1', 'script');
    const second = useStudioStore.getState().openProject('p2', 'assets');
    expect(useStudioStore.getState().bundleLoading).toBe(true);

    deferred.get('p2')!(
      makeBundle('p2', [makeEpisode('p2', 2, 'ep-2'), makeEpisode('p2', 1, 'ep-1')]),
    );
    await expect(second).resolves.toBe(true);

    expect(useStudioStore.getState().bundle?.project.id).toBe('p2');
    expect(useStudioStore.getState().activeTab).toBe('assets');
    expect(useStudioStore.getState().bundle?.episodes.map((episode) => episode.id)).toEqual([
      'ep-1',
      'ep-2',
    ]);
    expect(useStudioStore.getState().bundleLoading).toBe(false);

    deferred.get('p1')!(makeBundle('p1'));
    await expect(first).resolves.toBe(false);

    expect(useStudioStore.getState().bundle?.project.id).toBe('p2');
    expect(useStudioStore.getState().activeTab).toBe('assets');
    expect(useStudioStore.getState().bundleLoading).toBe(false);
  });

  it('closeProject cancels a pending openProject so its late response cannot restore the workspace', async () => {
    vi.useFakeTimers();
    const apiMod = await import('../lib/api');
    let resolveOpen!: (bundle: ProjectBundle) => void;
    vi.spyOn(apiMod.api, 'getProject').mockImplementation(
      () =>
        new Promise<ProjectBundle>((resolve) => {
          resolveOpen = resolve;
        }),
    );
    const listProjectsSpy = vi
      .spyOn(apiMod.api, 'listProjects')
      .mockResolvedValue({ projects: [] });
    const { useStudioStore } = await import('../store/useStudioStore');

    const opening = useStudioStore.getState().openProject('p-slow', 'script');
    useStudioStore.getState().closeProject();
    resolveOpen(makeBundle('p-slow'));

    await expect(opening).resolves.toBe(false);
    await flushPromises();

    expect(useStudioStore.getState().bundle).toBeNull();
    expect(useStudioStore.getState().activeTab).toBe('hall');
    expect(useStudioStore.getState().bundleLoading).toBe(false);
    expect(listProjectsSpy).toHaveBeenCalledTimes(1);
  });

  it('updateProject and refreshBundle ignore payloads that belong to a different project', async () => {
    vi.useFakeTimers();
    const apiMod = await import('../lib/api');
    const getProjectSpy = vi
      .spyOn(apiMod.api, 'getProject')
      .mockResolvedValue(makeBundle('p1', [makeEpisode('p1', 1, 'ep-p1')]));
    const { useStudioStore } = await import('../store/useStudioStore');

    await expect(useStudioStore.getState().openProject('p1', 'script')).resolves.toBe(true);
    expect(useStudioStore.getState().bundle?.project.id).toBe('p1');

    vi.spyOn(apiMod.api, 'updateProject').mockResolvedValue({
      project: makeProject('p2', '另一个项目'),
    });
    const updated = await useStudioStore
      .getState()
      .updateProject('p1', { title: '不应覆盖当前项目的标题' });

    expect(updated?.id).toBe('p2');
    expect(useStudioStore.getState().bundle?.project.id).toBe('p1');
    expect(useStudioStore.getState().bundle?.project.title).toBe('项目-p1');

    getProjectSpy.mockResolvedValue(makeBundle('p2', [makeEpisode('p2', 1, 'ep-p2')]));
    await useStudioStore.getState().refreshBundle();

    expect(useStudioStore.getState().bundle?.project.id).toBe('p1');
    expect(useStudioStore.getState().bundle?.episodes.map((episode) => episode.id)).toEqual(['ep-p1']);
  });
});

describe('useStudioStore lockConflict promise handling', () => {
  const lockedPayload = {
    code: 'ENTITY_LOCKED',
    message: '该镜头正由其他成员编辑中',
    details: {
      entityType: 'shot',
      entityId: 'shot-42',
      lock: {
        holderName: '编剧·苏',
        holderRole: 'writer',
        holderColor: '#38bdf8',
      },
    },
  };

  it('resolveLockConflict(false) clears the modal and rejects the pending request without retrying', async () => {
    vi.useFakeTimers();
    env.fetchMock.mockResolvedValue(jsonResponse(423, lockedPayload));
    const apiMod = await import('../lib/api');
    const { useStudioStore } = await import('../store/useStudioStore');

    const pending = apiMod
      .request('/api/shots/shot-42', { method: 'PATCH', body: { title: '待取消' } })
      .then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      );

    await flushPromises();
    expect(useStudioStore.getState().lockConflict).toMatchObject({
      entityType: 'shot',
      entityId: 'shot-42',
      holderName: '编剧·苏',
      holderRole: 'writer',
      holderColor: '#38bdf8',
      message: '该镜头正由其他成员编辑中',
    });

    useStudioStore.getState().resolveLockConflict(false);
    expect(useStudioStore.getState().lockConflict).toBeNull();

    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(apiMod.ApiError);
      expect(result.error).toMatchObject({ status: 423, code: 'ENTITY_LOCKED' });
    }
    expect(env.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('resolveLockConflict(true) as director clears the modal and retries with x-lock-force: 1', async () => {
    vi.useFakeTimers();
    env.fetchMock
      .mockResolvedValueOnce(jsonResponse(423, lockedPayload))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true, saved: true }));
    const apiMod = await import('../lib/api');
    const { useStudioStore } = await import('../store/useStudioStore');
    useStudioStore.getState().updateIdentity({ name: '导演测试', role: 'director' });

    const pending = apiMod.request<{ ok: boolean; saved: boolean }>('/api/shots/shot-42', {
      method: 'PATCH',
      body: { title: '导演强制接管' },
    });

    await flushPromises();
    expect(useStudioStore.getState().lockConflict?.holderName).toBe('编剧·苏');

    useStudioStore.getState().resolveLockConflict(true);
    expect(useStudioStore.getState().lockConflict).toBeNull();

    await expect(pending).resolves.toEqual({ ok: true, saved: true });
    expect(env.fetchMock).toHaveBeenCalledTimes(2);
    const retryInit = env.fetchMock.mock.calls[1]![1] as RequestInit;
    expect((retryInit.headers as Headers).get('x-lock-force')).toBe('1');
  });

  it('closeProject resolves and clears a pending lockConflict promise before resetting workspace state', async () => {
    vi.useFakeTimers();
    env.fetchMock.mockResolvedValue(jsonResponse(423, lockedPayload));
    const apiMod = await import('../lib/api');
    const listProjectsSpy = vi
      .spyOn(apiMod.api, 'listProjects')
      .mockResolvedValue({ projects: [] });
    const { useStudioStore } = await import('../store/useStudioStore');

    const pending = apiMod
      .request('/api/shots/shot-42', { method: 'PATCH', body: { title: '关闭项目时清理' } })
      .then(
        () => ({ ok: true as const }),
        (error: unknown) => ({ ok: false as const, error }),
      );

    await flushPromises();
    expect(useStudioStore.getState().lockConflict).not.toBeNull();

    useStudioStore.getState().closeProject();
    expect(useStudioStore.getState().lockConflict).toBeNull();

    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(apiMod.ApiError);
      expect(result.error).toMatchObject({ status: 423, code: 'ENTITY_LOCKED' });
    }
    await flushPromises();
    expect(listProjectsSpy).toHaveBeenCalledTimes(1);
    expect(useStudioStore.getState().bundle).toBeNull();
    expect(useStudioStore.getState().activeTab).toBe('hall');
    expect(useStudioStore.getState().wsStatus).toBe('idle');
  });
});
