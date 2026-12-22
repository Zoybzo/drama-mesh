import { existsSync, readFileSync } from 'node:fs';
import { Router } from 'express';
import {
  aiBreakdownSchema,
  aiPolishScriptSchema,
  batchGenerateAssetsSchema,
  brainstormProjectSchema,
  generateAssetViewSchema,
  generateEpisodeScriptSchema,
  generateOutlineSchema,
  outlineChatRequestSchema,
  qualityAutoFixSchema,
  REFERENCE_VIEW_KINDS,
  seedOutlineChatSchema,
} from '@drama-mesh/shared';
import type {
  Asset,
  AssetReferenceView,
  Episode,
  Project,
  ReferenceViewKind,
  RenderJob,
  ScriptScene,
  Shot,
} from '@drama-mesh/shared';
import { HttpError, getActor, parseBody, queryString, requireProject, type RouteContext } from './context.js';
import { publishProjectEvent } from './events.js';
import {
  getEpisodeTitleFromRaw,
  planBreakdown,
  polishScript,
  type BreakdownPlan,
  type PlannedShot,
} from '../engines/script-engine.js';
import {
  generateEpisodeScriptFromOutline,
  generateProjectOutline,
} from '../engines/outline-engine.js';
import {
  autoFixEpisodeQualityIssues,
  runEpisodeQualityCheck,
} from '../engines/quality-gate.js';
import { detectImageFormat, generateImageWithProvider } from '../engines/ai-provider.js';
import { brainstormProjectDraft } from '../engines/brainstorm-engine.js';
import { chatEditOutline } from '../engines/outline-chat-engine.js';
import { renderAssetCard } from '../engines/visual-renderer.js';
import { newId, type Actor } from '../lib/common.js';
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

/* -------------------------------------------------------------------------- */
/* Outline / script / quality / multi-view helpers                             */
/* -------------------------------------------------------------------------- */

const VIEW_DIRECTIVES: Record<ReferenceViewKind, string> = {
  front_anchor: '正面全身锚点，正对镜头，完整展示五官、发型、服装与配饰',
  closeup: '面部大头特写，五官与表情清晰，保持与正面锚点同一人物身份',
  side_90: '90 度纯侧面全身，展示侧脸轮廓、发型侧面与服装侧影',
  back: '背面全身，展示后脑发型、服装背面与背影轮廓',
  detail: '服装与配饰细节特写，展示材质纹理、关键配饰与锁定特征',
};

function viewKindLabel(kind: ReferenceViewKind): string {
  return REFERENCE_VIEW_KINDS.find((item) => item.value === kind)?.label ?? kind;
}

function buildAssetViewPrompt(
  project: Project,
  asset: Asset,
  kind: ReferenceViewKind,
  label: string,
  extra?: string,
): string {
  return [
    `Cinematic ${asset.type} reference sheet for an original short drama titled "${project.title}".`,
    `Visual style: ${project.visualStyle}. View kind: ${kind} (${label}). Subject name: ${asset.name}.`,
    `View requirement: ${VIEW_DIRECTIVES[kind]}.`,
    asset.summary ? `Summary: ${asset.summary}.` : '',
    asset.appearancePrompt ? `Appearance: ${asset.appearancePrompt}.` : '',
    asset.lockPhrase ? `Continuity lock: ${asset.lockPhrase}.` : '',
    asset.wardrobes.length > 0
      ? `Wardrobe: ${asset.wardrobes.map((w) => `${w.name} ${w.description}`).join('; ')}.`
      : '',
    `Consistency seed: ${asset.consistencySeed}. High detail, dramatic lighting, no text watermark.`,
    extra ? `Extra instruction: ${extra}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

interface LoadedReferenceImage {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

function resolveFrontAnchorReference(
  ctx: RouteContext,
  asset: Asset,
): LoadedReferenceImage | null {
  const frontView = (asset.referenceViews ?? []).find(
    (view) => view.kind === 'front_anchor' && view.imageUrl,
  );
  const sourceUrl = frontView?.imageUrl || asset.referenceImageUrl;
  if (!sourceUrl) return null;
  const localPath = ctx.media.localPathFromUrl(sourceUrl);
  if (!localPath || !existsSync(localPath)) return null;
  try {
    const buffer = readFileSync(localPath);
    if (buffer.length === 0) return null;
    const format = detectImageFormat(buffer);
    return {
      buffer,
      mimeType: format?.mimeType ?? 'image/png',
      filename: `front-anchor${format?.extension ?? '.png'}`,
    };
  } catch {
    return null;
  }
}

interface OutlineBreakdownResult {
  episode: Episode;
  scenes: ScriptScene[];
  createdAssets: Asset[];
  createdShots: Shot[];
  engine: 'llm' | 'local_studio';
  frameJob?: RenderJob;
  revision: number;
}

async function applyOutlineBreakdown(
  ctx: RouteContext,
  project: Project,
  input: { episodeNumber: number; title: string; scriptText: string },
  actor: Actor,
): Promise<OutlineBreakdownResult> {
  const settings = ctx.store.getSettings();
  const existingAssets = ctx.store.listAssets(project.id);
  const plan = await planBreakdown(input.scriptText, { settings, existingAssets });
  const existingEpisodes = ctx.store.listEpisodes(project.id);
  const existingEpisode =
    existingEpisodes.find((item) => item.episodeNumber === input.episodeNumber) ?? null;

  let episode: Episode;
  const scenes: ScriptScene[] = [];
  const createdAssets: Asset[] = [];
  const createdShots: Shot[] = [];

  ctx.store.db.transaction(() => {
    if (existingEpisode) {
      episode = existingEpisode;
    } else {
      episode = ctx.store.createEpisode(project.id, {
        title: input.title || `第${String(input.episodeNumber).padStart(2, '0')}集`,
        synopsis: summarizeScript(input.scriptText),
        episodeNumber: input.episodeNumber,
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
    for (const planned of plan.assets) {
      const key = assetKey(planned.type, planned.name);
      if (assetIdByKey.has(key)) continue;
      const created = ctx.store.createAsset(
        project.id,
        {
          type: planned.type,
          name: planned.name,
          summary: planned.summary,
          appearancePrompt: planned.appearancePrompt,
          consistencySeed: planned.consistencySeed,
          voiceProfile: planned.voiceProfile,
          referenceImageUrl: '',
          lockPhrase: planned.appearancePrompt.split(/[。；;\n]/)[0]?.trim().slice(0, 120) ?? '',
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

    const existingShots = ctx.store.listShotsByEpisode(episode.id);
    const existingScenes = ctx.store.listScenesByEpisode(episode.id);
    for (const existingShot of existingShots) {
      ctx.hub.evictEntityLock('shot', existingShot.id);
      ctx.store.deleteShot(existingShot.id);
    }
    for (const existingScene of existingScenes) {
      ctx.hub.evictEntityLock('scene', existingScene.id);
      ctx.store.deleteScene(existingScene.id);
    }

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
  });

  const targetEpisode = episode!;
  let frameJob: RenderJob | null = null;
  let finalShots = createdShots;
  if (createdShots.length > 0) {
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
          console.warn('[ai/generate-episode-script] failed to render start frame:', error);
        }
        finalShots.push(updated);
      }
    } else {
      const job = ctx.store.createJob({
        projectId: project.id,
        episodeId: targetEpisode.id,
        type: 'batch_frames',
        totalItems: createdShots.length,
        completedItems: 0,
      });
      ctx.hub.broadcastRenderProgress(project.id, job);
      ctx.exportManager.startBatchShotsJob(
        job,
        project,
        targetEpisode,
        createdShots,
        'start_frame',
        actor,
      );
      frameJob = job;
    }
  }

  const payload = {
    episode: targetEpisode,
    scenes,
    createdAssets,
    createdShots: finalShots,
  };
  const revision = publishProjectEvent(ctx, project.id, 'breakdown:applied', payload, actor);
  return {
    ...payload,
    engine: plan.engine,
    ...(frameJob ? { frameJob } : {}),
    revision,
  };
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
    const plan = await planBreakdown(body.scriptText, {
      settings,
      existingAssets,
      pacing: body.pacing,
      targetDurationSec: body.targetDurationSec,
    });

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
        for (const existingShot of existingShots) {
          ctx.hub.evictEntityLock('shot', existingShot.id);
          ctx.store.deleteShot(existingShot.id);
        }
        for (const existingScene of existingScenes) {
          ctx.hub.evictEntityLock('scene', existingScene.id);
          ctx.store.deleteScene(existingScene.id);
        }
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

  /* --------------------- Conversational project setup --------------------- */

  router.post('/api/ai/brainstorm-project', async (req, res) => {
    const body = parseBody(brainstormProjectSchema, req);
    const settings = ctx.store.getSettings();
    const result = await brainstormProjectDraft(body, settings);
    res.json(result);
  });

  /* --------------------- Outline & episode script ------------------------- */

  router.post('/api/projects/:projectId/ai/generate-outline', async (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const body = parseBody(generateOutlineSchema, req);
    const settings = ctx.store.getSettings();
    const result = await generateProjectOutline(
      {
        sourceText: body.sourceText,
        targetEpisodes: body.targetEpisodes,
        ...(body.genre ? { genre: body.genre } : {}),
        ...(body.visualStyle ? { visualStyle: body.visualStyle } : {}),
      },
      settings,
    );
    const actor = getActor(req);
    const updated = ctx.store.updateProject(projectId, { outline: result.outline });
    if (!updated) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    const revision = ctx.store.bumpRevision(projectId) ?? 0;
    const fresh = ctx.store.getProject(projectId);
    if (!fresh) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    publishProjectEvent(ctx, projectId, 'project:updated', { project: fresh }, actor, revision);
    res.json({
      project: fresh,
      outline: result.outline,
      engine: result.engine,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
      revision,
    });
  });

  /* ------------------- Persistent outline chat & undo --------------------- */

  router.get('/api/projects/:projectId/ai/outline-chat', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const messages = ctx.store.listOutlineChat(projectId);
    const latestUndo = ctx.store.getLastUndoableOutlineChat(projectId);
    res.json({
      messages,
      canUndo: Boolean(latestUndo),
      latestUndoMessageId: latestUndo?.id ?? null,
    });
  });

  router.post('/api/projects/:projectId/ai/outline-chat/seed', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const body = parseBody(seedOutlineChatSchema, req);
    const result = ctx.store.seedOutlineChat(
      projectId,
      body.messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.actionCard ? { actionCard: message.actionCard } : {}),
        ...(message.actionCardSubmission
          ? { actionCardSubmission: message.actionCardSubmission }
          : {}),
      })),
    );
    res.json(result);
  });

  router.post('/api/projects/:projectId/ai/outline-chat', async (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(outlineChatRequestSchema, req);
    const actor = getActor(req);
    const existingOutline = project.outline ?? null;

    const priorMessages = ctx.store.listOutlineChat(projectId);
    if (body.submittedCardMessageId && body.actionCardSubmission) {
      ctx.store.markOutlineChatCardSubmitted(
        projectId,
        body.submittedCardMessageId,
        body.actionCardSubmission,
      );
    }
    const userMessage = ctx.store.appendOutlineChat({
      projectId,
      role: 'user',
      content: body.message,
      phase: 'outline',
    });

    const settings = ctx.store.getSettings();
    const result = await chatEditOutline(
      {
        project: {
          id: project.id,
          title: project.title,
          logline: project.logline,
          genre: project.genre,
          visualStyle: project.visualStyle,
          aspectRatio: project.aspectRatio,
        },
        outline: existingOutline,
        history: priorMessages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        message: body.message,
      },
      settings,
    );

    const outlineUpdated = Boolean(result.outlineUpdated && result.outline);
    let fresh = project;
    let revision = project.revision;
    if (outlineUpdated && result.outline) {
      const updated = ctx.store.updateProject(projectId, { outline: result.outline });
      if (!updated) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
      revision = ctx.store.bumpRevision(projectId) ?? revision;
      const reloaded = ctx.store.getProject(projectId);
      if (!reloaded) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
      fresh = reloaded;
      publishProjectEvent(ctx, projectId, 'project:updated', { project: fresh }, actor, revision);
    }

    const assistantMessage = ctx.store.appendOutlineChat({
      projectId,
      role: 'assistant',
      content: result.reply,
      engine: result.engine,
      phase: 'outline',
      changesSummary: outlineUpdated ? result.changesSummary : null,
      ...(outlineUpdated ? { previousOutline: existingOutline } : {}),
      suggestedQuestions: result.suggestedQuestions,
      ...(result.actionCard ? { actionCard: result.actionCard } : {}),
    });

    const latestUndo = ctx.store.getLastUndoableOutlineChat(projectId);
    res.json({
      project: fresh,
      outline: fresh.outline ?? null,
      outlineUpdated,
      engine: result.engine,
      userMessage,
      assistantMessage,
      canUndo: Boolean(latestUndo),
      latestUndoMessageId: latestUndo?.id ?? null,
      revision,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    });
  });

  router.post('/api/projects/:projectId/ai/outline-chat/undo', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const target = ctx.store.getLastUndoableOutlineChat(projectId);
    if (!target) {
      throw new HttpError(409, '没有可撤销的大纲修改', 'OUTLINE_CHAT_NOTHING_TO_UNDO');
    }
    const actor = getActor(req);
    const updated = ctx.store.updateProject(projectId, { outline: target.previousOutline });
    if (!updated) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    const revision = ctx.store.bumpRevision(projectId) ?? 0;
    ctx.store.clearOutlineChatUndo(target.id);
    const fresh = ctx.store.getProject(projectId);
    if (!fresh) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    publishProjectEvent(ctx, projectId, 'project:updated', { project: fresh }, actor, revision);
    const nextUndo = ctx.store.getLastUndoableOutlineChat(projectId);
    res.json({
      project: fresh,
      outline: fresh.outline ?? null,
      canUndo: Boolean(nextUndo),
      latestUndoMessageId: nextUndo?.id ?? null,
      undoneMessageId: target.id,
      revision,
    });
  });

  router.post('/api/projects/:projectId/ai/generate-episode-script', async (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(generateEpisodeScriptSchema, req);
    if (!project.outline || project.outline.episodes.length === 0) {
      throw new HttpError(400, '请先生成项目大纲', 'OUTLINE_REQUIRED');
    }
    if (
      !project.outline.episodes.some((item) => item.episodeNumber === body.episodeNumber)
    ) {
      throw new HttpError(400, `大纲中缺少第 ${body.episodeNumber} 集梗概`, 'OUTLINE_EPISODE_NOT_FOUND');
    }
    const settings = ctx.store.getSettings();
    const result = await generateEpisodeScriptFromOutline(
      project,
      project.outline,
      {
        episodeNumber: body.episodeNumber,
        ...(body.customNotes ? { customNotes: body.customNotes } : {}),
      },
      settings,
    );
    const actor = getActor(req);
    let breakdown: OutlineBreakdownResult | undefined;
    let episode: Episode | undefined;
    let revision: number | undefined;
    if (body.autoBreakdown) {
      breakdown = await applyOutlineBreakdown(
        ctx,
        project,
        {
          episodeNumber: body.episodeNumber,
          title: result.title,
          scriptText: result.scriptText,
        },
        actor,
      );
      episode = breakdown.episode;
      revision = breakdown.revision;
    } else {
      const existingEpisodes = ctx.store.listEpisodes(projectId);
      const existingEpisode =
        existingEpisodes.find((item) => item.episodeNumber === body.episodeNumber) ?? null;
      if (existingEpisode) {
        episode =
          ctx.store.updateEpisode(existingEpisode.id, {
            title: result.title,
            synopsis: result.scriptText,
          }) ?? undefined;
        if (!episode) throw new HttpError(500, '剧集更新失败', 'EPISODE_UPDATE_FAILED');
        revision = publishProjectEvent(
          ctx,
          projectId,
          'episode:updated',
          { episode },
          actor,
        );
      } else {
        episode = ctx.store.createEpisode(projectId, {
          title: result.title,
          synopsis: result.scriptText,
          episodeNumber: body.episodeNumber,
          orderIndex: existingEpisodes.length,
          bgmVolume: 0.8,
        });
        revision = publishProjectEvent(
          ctx,
          projectId,
          'episode:created',
          { episode },
          actor,
        );
      }
    }
    res.json({
      episodeNumber: result.episodeNumber,
      title: result.title,
      scriptText: result.scriptText,
      engine: result.engine,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
      ...(episode ? { episode, revision: revision ?? 0 } : {}),
      ...(breakdown ? { breakdown } : {}),
    });
  });

  /* --------------------------- Quality gate ------------------------------- */

  router.get('/api/episodes/:episodeId/quality-check', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const episodeContext = ctx.store.getEpisodeContext(episodeId);
    if (!episodeContext) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const project = requireProject(ctx, episodeContext.projectId);
    const report = runEpisodeQualityCheck(
      {
        project,
        episode: episodeContext.episode,
        scenes: ctx.store.listScenesByEpisode(episodeId),
        shots: ctx.store.listShotsByEpisode(episodeId),
        assets: ctx.store.listAssets(episodeContext.projectId),
      },
      episodeId,
    );
    res.json({ report });
  });

  router.post('/api/episodes/:episodeId/quality-check/auto-fix', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const episodeContext = ctx.store.getEpisodeContext(episodeId);
    if (!episodeContext) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const project = requireProject(ctx, episodeContext.projectId);
    const body = parseBody(qualityAutoFixSchema, req);
    const actor = getActor(req);
    const result = autoFixEpisodeQualityIssues(
      ctx.store,
      episodeContext.projectId,
      episodeId,
      actor.name,
      body.ruleCodes,
    );
    let revision = ctx.store.getProject(episodeContext.projectId)?.revision ?? project.revision;
    for (const assetId of result.updatedAssetIds) {
      const asset = ctx.store.getAsset(assetId);
      if (!asset) continue;
      revision = publishProjectEvent(
        ctx,
        episodeContext.projectId,
        'asset:updated',
        { asset },
        actor,
      );
    }
    for (const shotId of result.updatedShotIds) {
      const shot = ctx.store.getShot(shotId);
      if (!shot) continue;
      revision = publishProjectEvent(
        ctx,
        episodeContext.projectId,
        'shot:updated',
        { shot },
        actor,
      );
    }
    res.json({
      fixedCount: result.fixedCount,
      fixedNotes: result.fixedNotes,
      report: result.report,
      revision,
    });
  });

  /* ------------------------ Multi-view asset anchors ---------------------- */

  router.post('/api/assets/:assetId/generate-view', async (req, res) => {
    const assetId = req.params.assetId ?? '';
    const existing = ctx.store.getAsset(assetId);
    if (!existing) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const project = requireProject(ctx, existing.projectId);
    const body = parseBody(generateAssetViewSchema, req);
    const actor = getActor(req);
    const settings = ctx.store.getSettings();
    const kind: ReferenceViewKind = body.kind;
    const existingView = (existing.referenceViews ?? []).find((view) => view.kind === kind);
    const label = body.label?.trim() || existingView?.label || viewKindLabel(kind);
    const directive = VIEW_DIRECTIVES[kind];
    const prompt = buildAssetViewPrompt(
      project,
      existing,
      kind,
      label,
      body.prompt?.trim() || undefined,
    );

    let image: {
      buffer: Buffer;
      extension: string;
      engine: 'remote' | 'local_studio';
      fallbackReason?: string;
    } | null = null;
    let fallbackReason: string | undefined;
    if (settings.mode === 'hybrid' && settings.image.enabled) {
      try {
        const referenceImages: LoadedReferenceImage[] = [];
        if (kind !== 'front_anchor') {
          const reference = resolveFrontAnchorReference(ctx, existing);
          if (reference) referenceImages.push(reference);
        }
        const remote = await generateImageWithProvider(settings, prompt, {
          aspectRatio: existing.type === 'scene' ? '16:9' : '3:4',
          ...(referenceImages.length > 0 ? { referenceImageBuffers: referenceImages } : {}),
          timeoutMs: 90000,
        });
        if (remote) {
          const format = detectImageFormat(remote);
          image = {
            buffer: remote,
            extension: format?.extension ?? '.png',
            engine: 'remote',
          };
        } else {
          fallbackReason = '远程生图未返回图像';
        }
      } catch (error) {
        fallbackReason = `远程生图失败：${error instanceof Error ? error.message : String(error)}`;
      }
    }
    if (!image) {
      const cardAsset: Asset = {
        ...existing,
        name: `${existing.name}（${label}）`,
        summary: `视角：${label}｜${existing.summary || directive}`.slice(0, 140),
        appearancePrompt: [directive, existing.appearancePrompt].filter(Boolean).join('；'),
      };
      const local = renderAssetCard({ project, asset: cardAsset });
      image = {
        buffer: local.buffer,
        extension: '.png',
        engine: 'local_studio',
        ...(fallbackReason ? { fallbackReason } : {}),
      };
    }

    const saved = ctx.media.saveBuffer(
      image.buffer,
      image.extension,
      `asset-${existing.type}-${kind}-`,
    );
    const ts = new Date().toISOString();
    let newView: AssetReferenceView | undefined;
    let asset: Asset | undefined;
    ctx.store.db.transaction(() => {
      const fresh = ctx.store.getAsset(assetId);
      if (!fresh) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
      const freshExistingView = (fresh.referenceViews ?? []).find((view) => view.kind === kind);
      const baseViews: AssetReferenceView[] = (fresh.referenceViews ?? []).map((view) => {
        if (kind === 'front_anchor' && view.kind !== 'front_anchor') {
          return { ...view, stale: true };
        }
        return { ...view };
      });
      newView = {
        id: freshExistingView?.id ?? existingView?.id ?? newId('view'),
        kind,
        label,
        imageUrl: saved.url,
        prompt,
        stale: false,
        updatedAt: ts,
      };
      const existingIndex = baseViews.findIndex((view) => view.kind === kind);
      if (existingIndex >= 0) baseViews[existingIndex] = newView;
      else baseViews.push(newView);
      const updated = ctx.store.updateAsset(
        assetId,
        {
          referenceViews: baseViews,
          ...(kind === 'front_anchor' ? { referenceImageUrl: saved.url } : {}),
        },
        actor.name,
      );
      if (!updated) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
      asset = updated;
    });
    if (!asset || !newView) throw new HttpError(404, '资产不存在', 'ASSET_NOT_FOUND');
    const persistedAsset: Asset = asset;
    const storedView =
      (persistedAsset.referenceViews ?? []).find((view) => view.kind === kind) ?? newView;
    const revision = publishProjectEvent(
      ctx,
      existing.projectId,
      'asset:updated',
      { asset: persistedAsset },
      actor,
    );
    res.json({
      asset: persistedAsset,
      view: storedView,
      imageUrl: saved.url,
      engine: image.engine,
      ...(image.fallbackReason ? { fallbackReason: image.fallbackReason } : {}),
      revision,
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
