import { Router } from 'express';
import { createPinSchema, updatePinSchema } from '@drama-mesh/shared';
import { HttpError, getActor, getActorInfo, parseBody, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';

export function createPinsRouter(ctx: RouteContext): Router {
  const router = Router();

  router.post('/api/shots/:shotId/pins', (req, res) => {
    const shotId = req.params.shotId ?? '';
    const context = ctx.store.getShotContext(shotId);
    if (!context) throw new HttpError(404, '镜头不存在', 'SHOT_NOT_FOUND');
    const body = parseBody(createPinSchema, req);
    const actor = getActor(req);
    const pin = ctx.store.createPin(shotId, body, getActorInfo(req));
    const revision = publishProjectEvent(ctx, context.projectId, 'pin:created', { pin }, actor);
    res.status(201).json({ pin, revision });
  });

  router.patch('/api/pins/:pinId', (req, res) => {
    const pinId = req.params.pinId ?? '';
    const context = ctx.store.getPinContext(pinId);
    if (!context) throw new HttpError(404, '审片批注不存在', 'PIN_NOT_FOUND');
    const body = parseBody(updatePinSchema, req);
    const actor = getActor(req);
    const pin = ctx.store.updatePin(pinId, body);
    if (!pin) throw new HttpError(404, '审片批注不存在', 'PIN_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'pin:updated', { pin }, actor);
    res.json({ pin, revision });
  });

  router.delete('/api/pins/:pinId', (req, res) => {
    const pinId = req.params.pinId ?? '';
    const context = ctx.store.getPinContext(pinId);
    if (!context) throw new HttpError(404, '审片批注不存在', 'PIN_NOT_FOUND');
    const actor = getActor(req);
    const deleted = ctx.store.deletePin(pinId);
    if (!deleted) throw new HttpError(404, '审片批注不存在', 'PIN_NOT_FOUND');
    const revision = publishProjectEvent(
      ctx,
      context.projectId,
      'pin:deleted',
      { pinId, shotId: context.pin.shotId },
      actor,
    );
    res.json({ ok: true, deletedId: pinId, revision });
  });

  return router;
}
