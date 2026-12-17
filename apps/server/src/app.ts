import { existsSync, mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express } from 'express';
import type { NetworkInfo } from '@drama-mesh/shared';
import { CollabHub } from './collab/hub.js';
import { buildNetworkInfo } from './collab/network.js';
import { migrate } from './db/schema.js';
import { seedIfEmpty } from './db/seed.js';
import { SqliteDatabase } from './db/sqlite.js';
import { StudioStore } from './db/store.js';
import { detectFfmpeg } from './engines/ffmpeg-pipeline.js';
import { MediaStore } from './lib/media.js';
import { createAiRouter } from './routes/ai.js';
import { createAssetsRouter } from './routes/assets.js';
import {
  PinRateLimiter,
  RoomPinState,
  actorMiddleware,
  createPinMiddleware,
  createSoftLockMiddleware,
  errorHandler,
  isAllowedLanOrigin,
  normalizePathname,
  notFoundHandler,
  type RouteContext,
} from './routes/context.js';
import { createExportsRouter } from './routes/exports.js';
import { createMediaRouter } from './routes/media.js';
import { createPinsRouter } from './routes/pins.js';
import { createCrewRouter } from './routes/crew.js';
import { createProjectsRouter } from './routes/projects.js';
import { createSettingsRouter } from './routes/settings.js';
import { createShotsRouter } from './routes/shots.js';
import { createSystemRouter } from './routes/system.js';
import { ExportManager } from './services/export-manager.js';

export const SERVER_VERSION = '0.1.0';

export interface CreateAppOptions {
  /** Directory for SQLite DB + rendered media. Defaults to DRAMA_MESH_DATA_DIR or <cwd>/data. */
  dataDir?: string;
  /** Requested port (0 picks a free port). Updated after `start()`. */
  port?: number;
  /** Bind host; defaults to 0.0.0.0 for LAN collaboration. */
  host?: string;
  /** Seed the showcase project on an empty database (default true). */
  seed?: boolean;
  /** Override the detected apps/web/dist directory (production SPA hosting). */
  webDistDir?: string;
  /** Override FFmpeg detection (mainly useful in tests). */
  ffmpegAvailable?: boolean;
  /** Soft-lock TTL in milliseconds (default 30_000). */
  lockTtlMs?: number;
  /** WebSocket heartbeat interval in ms. */
  heartbeatMs?: number;
}

export interface StartResult {
  port: number;
  host: string;
  network: NetworkInfo;
}

export interface DramaMeshApp {
  app: Express;
  server: Server;
  db: SqliteDatabase;
  store: StudioStore;
  media: MediaStore;
  hub: CollabHub;
  roomPin: RoomPinState;
  pinRateLimiter: PinRateLimiter;
  exportManager: ExportManager;
  ffmpegAvailable: boolean;
  webDistDir: string;
  start(port?: number, host?: string): Promise<StartResult>;
  close(): Promise<void>;
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

function resolveWebDistDir(override?: string): string {
  if (override && override.trim()) return path.resolve(override);
  return path.resolve(MODULE_DIR, '../../web/dist');
}

function loadPersistedPin(db: SqliteDatabase): string | undefined {
  try {
    const row = db.get<{ value?: unknown }>('SELECT value FROM app_settings WHERE key = ?', 'room_pin');
    return typeof row?.value === 'string' ? row.value : undefined;
  } catch {
    return undefined;
  }
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return 3456;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 3456;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : 3456;
}

function isReservedPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  return (
    normalized === '/api' ||
    normalized.startsWith('/api/') ||
    normalized === '/media' ||
    normalized.startsWith('/media/') ||
    normalized === '/ws' ||
    normalized.startsWith('/ws/')
  );
}

export async function createApp(options: CreateAppOptions = {}): Promise<DramaMeshApp> {
  const dataDir = path.resolve(
    options.dataDir ?? process.env.DRAMA_MESH_DATA_DIR ?? path.resolve(process.cwd(), 'data'),
  );
  const mediaDir = path.join(dataDir, 'media');
  const dbPath = path.join(dataDir, 'dramamesh.sqlite');
  mkdirSync(dataDir, { recursive: true });

  const db = new SqliteDatabase(dbPath);
  migrate(db);
  const store = new StudioStore(db);
  store.markPendingJobsAfterRestart();
  const media = new MediaStore(mediaDir);
  const pinRateLimiter = new PinRateLimiter();
  const hub = new CollabHub(store, {
    lockTtlMs: options.lockTtlMs,
    heartbeatMs: options.heartbeatMs,
    pinRateLimiter,
  });
  const persistedPin = loadPersistedPin(db);
  const roomPin = new RoomPinState(persistedPin);
  const ffmpegAvailable =
    typeof options.ffmpegAvailable === 'boolean' ? options.ffmpegAvailable : await detectFfmpeg();

  let boundHost = options.host ?? process.env.HOST ?? '0.0.0.0';
  let boundPort =
    typeof options.port === 'number'
      ? Number.isInteger(options.port) && options.port >= 0 && options.port <= 65535
        ? options.port
        : 3456
      : parsePort(process.env.PORT);

  const webDistDir = resolveWebDistDir(options.webDistDir);

  if (options.seed !== false) {
    await seedIfEmpty(store, media);
  }

  const exportManager = new ExportManager({ store, media, hub, ffmpegAvailable });

  const ctx: RouteContext = {
    store,
    media,
    hub,
    roomPin,
    pinRateLimiter,
    exportManager,
    version: SERVER_VERSION,
    getPort: () => boundPort,
    getHost: () => boundHost,
    getFfmpegAvailable: () => ffmpegAvailable,
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: (origin, callback) => callback(null, isAllowedLanOrigin(origin)),
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
      allowedHeaders: [
        'Content-Type',
        'Range',
        'x-actor-name',
        'x-actor-role',
        'x-actor-color',
        'x-client-id',
        'x-room-pin',
        'x-lock-force',
      ],
      exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'Content-Disposition'],
    }),
  );
  app.use(express.json({ limit: '8mb' }));
  app.use(actorMiddleware);
  app.use(createPinMiddleware(roomPin, pinRateLimiter));
  app.use(createSoftLockMiddleware(hub));

  // API routers (all reuse shared Zod schemas via parseBody).
  app.use(createSystemRouter(ctx));
  app.use(createMediaRouter(ctx));
  app.use(createProjectsRouter(ctx));
  app.use(createAssetsRouter(ctx));
  app.use(createShotsRouter(ctx));
  app.use(createPinsRouter(ctx));
  app.use(createAiRouter(ctx));
  app.use(createExportsRouter(ctx));
  app.use(createSettingsRouter(ctx));
  app.use(createCrewRouter(ctx));

  // Production hosting: serve apps/web/dist lazily so a frontend built after
  // the server started is picked up without a restart (including /assets/*).
  const staticMiddleware = express.static(webDistDir, {
    index: 'index.html',
    fallthrough: true,
    maxAge: '1h',
  });
  let hasBuiltFrontend = existsSync(path.join(webDistDir, 'index.html'));
  app.use((req, res, next) => {
    if (!hasBuiltFrontend) {
      hasBuiltFrontend = existsSync(path.join(webDistDir, 'index.html'));
    }
    if (!hasBuiltFrontend) {
      next();
      return;
    }
    staticMiddleware(req, res, next);
  });
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const pathname = req.path;
    if (isReservedPath(pathname)) {
      next();
      return;
    }
    if (!hasBuiltFrontend) hasBuiltFrontend = existsSync(path.join(webDistDir, 'index.html'));
    if (hasBuiltFrontend) {
      res.sendFile(path.join(webDistDir, 'index.html'));
      return;
    }
    next();
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  const server = createServer(app);
  hub.attach(server, {
    pinProvider: () => roomPin.getPin(),
    pinVerifier: (candidate) => roomPin.verify(candidate),
  });

  const start = async (portOverride?: number, hostOverride?: string): Promise<StartResult> => {
    if (typeof portOverride === 'number') boundPort = portOverride;
    if (hostOverride) boundHost = hostOverride;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = (): void => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(boundPort, boundHost);
    });
    const address = server.address();
    if (address && typeof address === 'object') boundPort = address.port;
    const network = await buildNetworkInfo(boundPort, {
      roomPinEnabled: roomPin.isEnabled(),
      connectedClients: hub.getConnectedClients(),
    });
    return { port: boundPort, host: boundHost, network };
  };

  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await exportManager.shutdown();
    await hub.close();
    await new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    db.close();
  };

  return {
    app,
    server,
    db,
    store,
    media,
    hub,
    roomPin,
    pinRateLimiter,
    exportManager,
    ffmpegAvailable,
    webDistDir,
    start,
    close,
  };
}
