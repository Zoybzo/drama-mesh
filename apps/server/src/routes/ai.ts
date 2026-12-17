import { Router } from 'express';
import {
  aiBreakdownSchema,
  aiPolishScriptSchema,
  batchGenerateAssetsSchema,
} from '@drama-mesh/shared';
import type { Asset, Episode, RenderJob, ScriptScene, Shot } from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, queryString, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import {
  getEpisodeTitleFromRaw,
  planBreakdown,
  polishScript,
  type BreakdownPlan,
  type PlannedShot,
} from '../engines/script-engine.js';
import { produceShotFrame } from '../services/frame-service.js';

function summarizeScript(scriptText: string): string {
  const line =
    scriptText
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => item.length > 0 && !/^[#【\[]/.test(item)) ?? scriptText.trim();
  return line.length > 120 ? `${line.slice(0, 118)}…` : line;
}

function extractEpisodeTitleFromText(scriptText: string): string | undefined {
  const lines = scriptText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 6);
  for (const line of lines) {
    const heading =
      line.match(/^#{1,4}\s*(.+)$/) ??
      line.match(/^(?:第\s*[0-9一二三四五六七八九十百零〇]+\s*集|集名|标题|剧名)\s*[：:\-—]\s*(.+)$/);
    if (heading && heading[1]) {
      const cleaned = heading[1]
        .replace(/^[《「【]/, '')
        .replace(/[》」】]$/, '')
        .replace(/^第\s*[0-9一二三四五六七八九十百零〇]+\s*集\s*/, '')
        .trim();
      if (cleaned) return cleaned.slice(0, 60);
    }
  }
  const quoted = scriptText.match(/《([^》\r\n]{1,40})》/);
  return quoted?.[1]?.trim() || undefined;
}

function resolveEpisodeTitle(
  bodyTitle: string | undefined,
  scriptText: string,
  plan: BreakdownPlan,
): string | undefined {
  if (bodyTitle) return bodyTitle;
  const fromPlan = getEpisodeTitleFromRaw(plan);
  if (fromPlan) return fromPlan;
  return extractEpisodeTitleFromText(scriptText);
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

    // Resolve the target episode (without mutating it yet).
    const requestedEpisodeId = queryString(req.query.episodeId);
    let existingEpisode: Episode | null = null;
    if (requestedEpisodeId) {
      const episodeContext = ctx.store.getEpisodeContext(requestedEpisodeId);
      if (!episodeContext || episodeContext.projectId !== projectId) {
        throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
      }
      existingEpisode = episodeContext.episode;
    }

    const settings = ctx.store.getSettings();
    const existingAssets = ctx.store.listAssets(projectId);

    // 1) Plan first (may await an LLM); nothing is written if this fails.
    const plan = await planBreakdown(body.scriptText, { settings, existingAssets });

    const existingEpisodes = ctx.store.listEpisodes(projectId);
    const maxNumber = existingEpisodes.reduce((max, item) => Math.max(max, item.episodeNumber), 0);
    const newEpisodeNumber = body.episodeNumber ?? maxNumber + 1;
    const newTitle =
      resolveEpisodeTitle(body.episodeTitle, body.scriptText, plan) ??
      `第${String(newEpisodeNumber).padStart(2, '0')}集`;

    // 2) Atomically write episode / assets / scenes / shots in one transaction.
    let episode: Episode;
    const scenes: ScriptScene[] = [];
    const createdAssets: Asset[] = [];
    const createdShots: Shot[] = [];

    ctx.store.db.transaction(() => {
      if (existingEpisode) {
        const patch: { title?: string; episodeNumber?: number } = {};
        if (body.episodeTitle !== undefined) patch.title = body.episodeTitle;
        if (body.episodeNumber !== undefined) patch.episodeNumber = body.episodeNumber;
        episode =
          Object.keys(patch).length > 0
            ? (ctx.store.updateEpisode(existingEpisode.id, patch) ?? existingEpisode)
            : existingEpisode;
      } else {
        episode = ctx.store.createEpisode(projectId, {
          title: newTitle,
          synopsis: summarizeScript(body.scriptText),
          episodeNumber: newEpisodeNumber,
          orderIndex: existingEpisodes.length,
          bgmVolume: 0.8,
        });
      }

      const assetIdByKey = new Map<string, string>();
      const assetIdByName = new Map<string, string>();
      for (const asset of existingAssets) {
        assetIdByKey.set(assetKey(asset.type, asset.name), asset.id);
        if (!assetIdByName.has(asset.name.trim())) assetIdByName.set(asset.name.trim(), asset.id);
      }
      if (body.autoCreateAssets) {
        for (const planned of plan.assets) {
          const key = assetKey(planned.type, planned.name);
          const existingId = assetIdByKey.get(key);
          if (existingId) {
            if (!assetIdByName.has(planned.name.trim())) {
              assetIdByName.set(planned.name.trim(), existingId);
            }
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
          if (!assetIdByName.has(created.name.trim())) {
            assetIdByName.set(created.name.trim(), created.id);
          }
          createdAssets.push(created);
        }
      }

      const existingShots = ctx.store.listShotsByEpisode(episode.id);
      const existingScenes = ctx.store.listScenesByEpisode(episode.id);
      if (body.autoCreateShots) {
        // Fresh breakdown replaces the target episode's scenes and shots.
        for (const existingShot of existingShots) ctx.store.deleteShot(existingShot.id);
        for (const existingScene of existingScenes) ctx.store.deleteScene(existingScene.id);
      }
      const sceneIndexOffset = body.autoCreateShots ? 0 : existingScenes.length;

      for (let index = 0; index < plan.scenes.length; index += 1) {
        const planned = plan.scenes[index]!;
        const scene = ctx.store.createScene(
          episode.id,
          {
            orderIndex: sceneIndexOffset + index,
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
          createdShots.push(created);
        }
      }
    });

    // 3) Render start frames: synchronously only for small/local plans, else queue.
    let frameJob: RenderJob | null = null;
    let finalShots = createdShots;
    if (body.autoCreateShots && createdShots.length > 0) {
      const shouldRenderSync = plan.engine === 'local_studio' || createdShots.length <= 6;
      if (shouldRenderSync) {
        finalShots = [];
        for (let index = 0; index < createdShots.length; index += 1) {
          const shot = createdShots[index]!;
          let updated = shot;
          try {
            const produced = await produceShotFrame(ctx.store, project, shot, 'start', ctx.media);
            const saved = ctx.media.saveBuffer(
              produced.buffer,
              produced.extension,
              `frame-start-sh${String(index + 1).padStart(2, '0')}-`,
            );
            updated =
              ctx.store.appendShotMediaTake(
                shot.id,
                {
                  kind: 'start_frame',
                  url: saved.url,
                  engine: produced.engine,
                  prompt: produced.compiledPrompt.generationPrompt,
                },
                actor.name,
              ) ?? shot;
          } catch (error) {
            console.warn('[ai/breakdown] failed to render start frame:', error);
          }
          finalShots.push(updated);
        }
      } else {
        const job = ctx.store.createJob({
          projectId,
          episodeId: (episode! as Episode).id,
          type: 'batch_frames',
          totalItems: createdShots.length,
          completedItems: 0,
        });
        ctx.hub.broadcastRenderProgress(projectId, job);
        ctx.exportManager.startBatchShotsJob(
          job,
          project,
          episode! as Episode,
          createdShots,
          'start_frame',
          actor,
        );
        frameJob = job;
      }
    }

    const payload = { episode: episode! as Episode, scenes, createdAssets, createdShots: finalShots };
    const revision = publishProjectEvent(ctx, projectId, 'breakdown:applied', payload, actor);
    res.json({
      episode: episode! as Episode,
      scenes,
      createdAssets,
      createdShots: finalShots,
      engine: plan.engine,
      ...(frameJob ? { frameJob } : {}),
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

  /* --------------------------- Batch asset cards -------------------------- */

  router.post('/api/projects/:projectId/assets/batch-generate', (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(batchGenerateAssetsSchema, req);
    const actor = getActor(req);
    let assets = ctx.store.listAssets(projectId);
    if (body.assetIds && body.assetIds.length > 0) {
      const requested = new Set(body.assetIds);
      const known = new Set(assets.map((asset) => asset.id));
      const unknown = body.assetIds.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new HttpError(400, '包含不存在的资产 ID', 'INVALID_ASSET_IDS', { unknown });
      }
      assets = assets.filter((asset) => requested.has(asset.id));
    }
    if (body.onlyMissing) {
      assets = assets.filter((asset) => !asset.referenceImageUrl);
    }
    const firstEpisode = ctx.store.listEpisodes(projectId)[0];
    const job = ctx.store.createJob({
      projectId,
      episodeId: firstEpisode?.id ?? '',
      type: 'batch_assets',
      totalItems: assets.length,
      completedItems: 0,
    });
    ctx.hub.broadcastRenderProgress(projectId, job);
    ctx.exportManager.startBatchAssetsJob(job, project, assets, actor);
    res.status(202).json({ job });
  });

  return router;
}
