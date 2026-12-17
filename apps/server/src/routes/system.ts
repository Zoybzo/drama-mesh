import { Router } from 'express';
import {
  roomPinSchema,
  verifyRoomPinSchema,
  type HealthInfo,
  type ProjectEventMessage,
  type RenderJob,
} from '@drama-mesh/shared';
import { buildNetworkInfo } from '../collab/network.js';
import { nowIso } from '../lib/common.js';
import { isLoopbackRequest, parseBody, requestSourceIp, type RouteContext } from './context.js';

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
    if (!isLoopbackRequest(req)) {
      res.status(403).json({
        ok: false,
        error: '仅本机可以设置或修改房间 PIN',
        code: 'PIN_LOOPBACK_ONLY',
      });
      return;
    }
    const body = parseBody(roomPinSchema, req);
    const previousPin = ctx.roomPin.getPin();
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
    const activePin = ctx.roomPin.getPin();
    if (activePin !== null && activePin !== previousPin) {
      ctx.hub.disconnectAllForPinChange();
    }
    res.json({ ok: true, roomPinEnabled: ctx.roomPin.isEnabled() });
  });

  router.post('/api/network/verify-pin', (req, res) => {
    const sourceIp = requestSourceIp(req);
    if (!ctx.pinRateLimiter.check(sourceIp)) {
      res.status(429).json({
        ok: false,
        error: 'PIN 尝试次数过多，请稍后再试',
        code: 'TOO_MANY_ATTEMPTS',
      });
      return;
    }
    const body = parseBody(verifyRoomPinSchema, req);
    if (!ctx.roomPin.isEnabled() || ctx.roomPin.verify(body.pin)) {
      ctx.pinRateLimiter.reset(sourceIp);
      res.json({ ok: true });
      return;
    }
    ctx.pinRateLimiter.recordFailure(sourceIp);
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
