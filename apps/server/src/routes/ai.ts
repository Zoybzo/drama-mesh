import { Router } from 'express';
import { aiBreakdownSchema, aiPolishScriptSchema } from '@drama-mesh/shared';
import type { Asset, Episode, ScriptScene, Shot } from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, queryString, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import { getEpisodeTitleFromRaw, planBreakdown, polishScript } from '../engines/script-engine.js';
import type { PlannedShot } from '../engines/script-engine.js';
import { produceShotFrame } from '../services/frame-service.js';

function summarizeScript(scriptText: string): string {
  const line =
    scriptText
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => item.length > 0 && !/^[#【\[]/.test(item)) ?? scriptText.trim();
  return line.length > 120 ? `${line.slice(0, 118)}…` : line;
}

function assetKey(type: Asset['type'], name: string): string {
  return `${type}:${name.trim().toLowerCase()}`;
}

export function createAiRouter(ctx: RouteContext): Router {
  const router = Router();

  router.post('/api/projects/:projectId/ai/breakdown', async (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(aiBreakdownSchema, req);
    const actor = getActor(req);

    // Resolve / create the target episode.
    const requestedEpisodeId = queryString(req.query.episodeId);
    let episode: Episode;
    if (requestedEpisodeId) {
      const episodeContext = ctx.store.getEpisodeContext(requestedEpisodeId);
      if (!episodeContext || episodeContext.projectId !== projectId) {
        throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
      }
      episode = episodeContext.episode;
      const patch: { title?: string; episodeNumber?: number } = {};
      if (body.episodeTitle !== undefined) patch.title = body.episodeTitle;
      if (body.episodeNumber !== undefined) patch.episodeNumber = body.episodeNumber;
      if (Object.keys(patch).length > 0) {
        episode = ctx.store.updateEpisode(episode.id, patch) ?? episode;
      }
    } else {
      const episodes = ctx.store.listEpisodes(projectId);
      const maxNumber = episodes.reduce((max, item) => Math.max(max, item.episodeNumber), 0);
      const episodeNumber = body.episodeNumber ?? maxNumber + 1;
      const title =
        body.episodeTitle ??
        getEpisodeTitleFromRaw(body.scriptText) ??
        `第${String(episodeNumber).padStart(2, '0')}集`;
      episode = ctx.store.createEpisode(projectId, {
        title,
        synopsis: summarizeScript(body.scriptText),
        episodeNumber,
        orderIndex: episodes.length,
        bgmVolume: 0.8,
      });
    }

    const settings = ctx.store.getSettings();
    const existingAssets = ctx.store.listAssets(projectId);
    const plan = await planBreakdown(body.scriptText, { settings, existingAssets });

    // Assets: dedupe by type + normalized name, create missing planned assets.
    const assetIdByKey = new Map<string, string>();
    const assetIdByName = new Map<string, string>();
    for (const asset of existingAssets) {
      assetIdByKey.set(assetKey(asset.type, asset.name), asset.id);
      if (!assetIdByName.has(asset.name.trim())) assetIdByName.set(asset.name.trim(), asset.id);
    }
    const createdAssets: Asset[] = [];
    if (body.autoCreateAssets) {
      for (const planned of plan.assets) {
        const key = assetKey(planned.type, planned.name);
        const existingId = assetIdByKey.get(key);
        if (existingId) {
          if (!assetIdByName.has(planned.name.trim())) assetIdByName.set(planned.name.trim(), existingId);
          continue;
        }
        const created = ctx.store.createAsset(
          projectId,
          {
            type: planned.type,
            name: planned.name,
            summary: planned.summary,
            appearancePrompt: planned.appearancePrompt,
            consistencySeed: planned.consistencySeed,
            voiceProfile: planned.voiceProfile,
            referenceImageUrl: '',
            wardrobes: planned.wardrobes.map((item) => ({
              name: item.name,
              description: item.description,
            })),
            tags: planned.tags,
          },
          actor.name,
        );
        assetIdByKey.set(key, created.id);
        if (!assetIdByName.has(created.name.trim())) assetIdByName.set(created.name.trim(), created.id);
        createdAssets.push(created);
      }
    }

    // Fresh breakdown replaces the target episode's scenes and shots.
    for (const existingShot of ctx.store.listShotsByEpisode(episode.id)) {
      ctx.store.deleteShot(existingShot.id);
    }
    for (const existingScene of ctx.store.listScenesByEpisode(episode.id)) {
      ctx.store.deleteScene(existingScene.id);
    }

    // Scenes.
    const scenes: ScriptScene[] = [];
    for (let index = 0; index < plan.scenes.length; index += 1) {
      const planned = plan.scenes[index]!;
      const scene = ctx.store.createScene(
        episode.id,
        {
          orderIndex: index,
          heading: planned.heading,
          location: planned.location,
          timeOfDay: planned.timeOfDay,
          action: planned.action,
          dialogueLines: planned.dialogueLines.map((line) => ({
            speaker: line.speaker,
            emotion: line.emotion,
            text: line.text,
          })),
          hookTag: planned.hookTag ?? null,
          notes: planned.notes,
        },
        actor.name,
      );
      scenes.push(scene);
    }

    // Shots (with generated start-frame PNGs).
    const createdShots: Shot[] = [];
    if (body.autoCreateShots) {
      for (let index = 0; index < plan.shots.length; index += 1) {
        const planned: PlannedShot = plan.shots[index]!;
        const sceneId = scenes[planned.sceneIndex]?.id ?? scenes[0]?.id ?? null;
        const boundAssetIds: string[] = [];
        for (const name of planned.boundAssetNames) {
          const id = assetIdByName.get(name.trim());
          if (id && !boundAssetIds.includes(id)) boundAssetIds.push(id);
        }
        const speakerAssetId = planned.speakerName
          ? (assetIdByName.get(planned.speakerName.trim()) ?? null)
          : null;
        if (speakerAssetId && !boundAssetIds.includes(speakerAssetId)) {
          boundAssetIds.push(speakerAssetId);
        }
        const created = ctx.store.createShot(
          episode.id,
          {
            sceneId,
            title: planned.title,
            shotSize: planned.shotSize,
            cameraMove: planned.cameraMove,
            durationSec: planned.durationSec,
            transition: planned.transition,
            visualPrompt: planned.visualPrompt,
            negativePrompt: planned.negativePrompt,
            dialogue: planned.dialogue,
            speakerAssetId,
            emotion: planned.emotion,
            boundAssetIds,
            orderIndex: index,
            status: 'draft',
          },
          actor.name,
        );
        let shot = created;
        try {
          const produced = await produceShotFrame(ctx.store, project, created, 'start');
          const saved = ctx.media.saveBuffer(
            produced.buffer,
            produced.extension,
            `frame-start-sh${String(index + 1).padStart(2, '0')}-`,
          );
          shot = ctx.store.updateShot(created.id, { startFrameUrl: saved.url }, actor.name) ?? created;
        } catch (error) {
          console.warn('[ai/breakdown] failed to render start frame:', error);
        }
        createdShots.push(shot);
      }
    }

    const payload = { episode, scenes, createdAssets, createdShots };
    const revision = publishProjectEvent(ctx, projectId, 'breakdown:applied', payload, actor);
    res.json({
      episode,
      scenes,
      createdAssets,
      createdShots,
      engine: plan.engine,
      revision,
    });
  });

  router.post('/api/projects/:projectId/ai/polish-script', async (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const body = parseBody(aiPolishScriptSchema, req);
    const settings = ctx.store.getSettings();
    const result = await polishScript(body.text, body.instruction, settings);
    res.json({
      polishedText: result.polishedText,
      highlights: result.highlights,
      engine: result.engine,
    });
  });

  return router;
}
