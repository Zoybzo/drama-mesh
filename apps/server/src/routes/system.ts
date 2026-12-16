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
import { parseBody, type RouteContext } from './context.js';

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
    const body = parseBody(roomPinSchema, req);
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
    const body = parseBody(verifyRoomPinSchema, req);
    if (!ctx.roomPin.isEnabled() || ctx.roomPin.verify(body.pin)) {
      res.json({ ok: true });
      return;
    }
    res.status(401).json({ ok: false, error: 'PIN 码错误' });
  });

  return router;
}

/** Type-only re-exports to keep event/render clients aligned with the shared protocol. */
export type SystemEventContract = ProjectEventMessage;
export type SystemJobContract = RenderJob;
