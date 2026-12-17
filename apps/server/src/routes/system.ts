import { Router, type Request } from 'express';
import {
  roomPinSchema,
  verifyRoomPinSchema,
  type HealthInfo,
  type ProjectEventMessage,
  type RenderJob,
} from '@drama-mesh/shared';
import { buildNetworkInfo } from '../collab/network.js';
import { nowIso } from '../lib/common.js';
import { getActor, parseBody, type RouteContext } from './context.js';

const VERIFY_WINDOW_MS = 60_000;
const MAX_VERIFY_FAILURES = 12;

function normalizeIp(value: string | undefined): string {
  return (value ?? '').trim().replace(/^::ffff:/, '');
}

function requestSourceIp(req: Request): string {
  let raw: string | undefined;
  if (process.env.DRAMA_MESH_TRUST_PROXY === '1') {
    const forwarded = req.headers['x-forwarded-for'];
    const header = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    raw = header?.split(',')[0];
  }
  return normalizeIp(raw ?? req.socket.remoteAddress) || '127.0.0.1';
}

function isLoopbackRequest(req: Request): boolean {
  const candidates = [req.socket.remoteAddress, req.ip].map(normalizeIp);
  return candidates.some((value) => value === '127.0.0.1' || value === '::1');
}

function collectReferencedMediaUrls(ctx: RouteContext): Set<string> {
  const urls = new Set<string>();
  const rows = ctx.store.db.all<{ url: string | null }>(`
    SELECT reference_image_url AS url FROM assets WHERE reference_image_url != ''
    UNION ALL
    SELECT start_frame_url AS url FROM shots WHERE start_frame_url IS NOT NULL AND start_frame_url != ''
    UNION ALL
    SELECT end_frame_url AS url FROM shots WHERE end_frame_url IS NOT NULL AND end_frame_url != ''
    UNION ALL
    SELECT video_url AS url FROM shots WHERE video_url IS NOT NULL AND video_url != ''
    UNION ALL
    SELECT audio_url AS url FROM shots WHERE audio_url IS NOT NULL AND audio_url != ''
    UNION ALL
    SELECT output_url AS url FROM render_jobs WHERE output_url IS NOT NULL AND output_url != ''
    UNION ALL
    SELECT bgm_url AS url FROM episodes WHERE bgm_url IS NOT NULL AND bgm_url != ''
  `);
  for (const row of rows) {
    if (row.url) urls.add(row.url);
  }
  const assetWardrobeRows = ctx.store.db.all<{ wardrobes: string | null }>(
    `SELECT wardrobes FROM assets WHERE wardrobes != '[]'`,
  );
  for (const row of assetWardrobeRows) {
    try {
      const parsed = JSON.parse(row.wardrobes ?? '[]');
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (item && typeof item.imageUrl === 'string' && item.imageUrl) {
          urls.add(item.imageUrl);
        }
      }
    } catch {
      // Skip malformed wardrobe rows instead of failing the whole GC pass.
    }
  }
  const assetReferenceViewRows = ctx.store.db.all<{ reference_views: string | null }>(
    `SELECT reference_views FROM assets WHERE reference_views != '[]'`,
  );
  for (const row of assetReferenceViewRows) {
    try {
      const parsed = JSON.parse(row.reference_views ?? '[]');
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (item && typeof item.imageUrl === 'string' && item.imageUrl) {
          urls.add(item.imageUrl);
        }
      }
    } catch {
      // Skip malformed reference view rows instead of failing the whole GC pass.
    }
  }
  const shotHistoryRows = ctx.store.db.all<{ media_history: string | null }>(
    `SELECT media_history FROM shots WHERE media_history != '[]'`,
  );
  for (const row of shotHistoryRows) {
    try {
      const parsed = JSON.parse(row.media_history ?? '[]');
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (item && typeof item.url === 'string' && item.url) {
          urls.add(item.url);
        }
      }
    } catch {
      // Skip malformed media history rows instead of failing the whole GC pass.
    }
  }
  return urls;
}

export function createSystemRouter(ctx: RouteContext): Router {
  const router = Router();
  const verifyFailures = new Map<string, number[]>();

  router.get('/api/health', (_req, res) => {
    const body: HealthInfo = {
      ok: true,
      version: ctx.version,
      ffmpegAvailable: ctx.getFfmpegAvailable(),
    };
    res.json(body);
  });

  router.get('/api/network/info', async (_req, res) => {
    const info = await buildNetworkInfo(ctx.getPort(), {
      roomPinEnabled: ctx.roomPin.isEnabled(),
      connectedClients: ctx.hub.getConnectedClients(),
    });
    res.json(info);
  });

  router.post('/api/network/pin', (req, res) => {
    const body = parseBody(roomPinSchema, req);
    if (!ctx.roomPin.isEnabled() && body.pin) {
      const actor = getActor(req);
      if (!isLoopbackRequest(req) && actor.role !== 'director') {
        res.status(403).json({
          ok: false,
          error: '仅本机或导演可以设置房间 PIN',
          code: 'PIN_SET_FORBIDDEN',
        });
        return;
      }
    }
    ctx.roomPin.setPin(body.pin ?? null);
    try {
      if (body.pin) {
        ctx.store.db.run(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ('room_pin', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          body.pin,
          nowIso(),
        );
      } else {
        ctx.store.db.run(`DELETE FROM app_settings WHERE key = 'room_pin'`);
      }
    } catch {
      // Persistence is best-effort; the in-memory gate is already updated.
    }
    res.json({ ok: true, roomPinEnabled: ctx.roomPin.isEnabled() });
  });

  router.post('/api/network/verify-pin', (req, res) => {
    const now = Date.now();
    const sourceIp = requestSourceIp(req);
    const recent = (verifyFailures.get(sourceIp) ?? []).filter((timestamp) => now - timestamp < VERIFY_WINDOW_MS);
    if (recent.length >= MAX_VERIFY_FAILURES) {
      verifyFailures.set(sourceIp, recent);
      res.status(429).json({
        ok: false,
        error: 'PIN 尝试次数过多，请稍后再试',
        code: 'TOO_MANY_ATTEMPTS',
      });
      return;
    }
    const body = parseBody(verifyRoomPinSchema, req);
    if (!ctx.roomPin.isEnabled() || ctx.roomPin.verify(body.pin)) {
      res.json({ ok: true });
      return;
    }
    recent.push(now);
    verifyFailures.set(sourceIp, recent);
    if (verifyFailures.size > 1000) {
      for (const [ip, timestamps] of verifyFailures) {
        const alive = timestamps.filter((timestamp) => now - timestamp < VERIFY_WINDOW_MS);
        if (alive.length === 0) verifyFailures.delete(ip);
        else verifyFailures.set(ip, alive);
      }
    }
    res.status(401).json({ ok: false, error: 'PIN 码错误' });
  });

  router.post('/api/system/media/gc', (req, res) => {
    const body = (req.body ?? {}) as { minAgeMs?: unknown };
    const rawCandidate = body.minAgeMs ?? req.query.minAgeMs;
    let minAgeMs: number | undefined;
    if (rawCandidate !== undefined && rawCandidate !== null && rawCandidate !== '') {
      const parsed = typeof rawCandidate === 'number' ? rawCandidate : Number(rawCandidate);
      if (Number.isFinite(parsed) && parsed >= 0) minAgeMs = parsed;
    }
    const referencedUrls = collectReferencedMediaUrls(ctx);
    const result = ctx.media.pruneOrphanFiles(referencedUrls, minAgeMs);
    res.json(result);
  });

  return router;
}

/** Type-only re-exports to keep event/render clients aligned with the shared protocol. */
export type SystemEventContract = ProjectEventMessage;
export type SystemJobContract = RenderJob;
