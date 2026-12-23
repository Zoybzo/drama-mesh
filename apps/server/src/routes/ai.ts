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
  stageChatRequestSchema,
  stageChatStageSchema,
  stageChatUndoRequestSchema,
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
  StageChatStage,
} from '@drama-mesh/shared';
import type {
  StageChatPreviousSnapshot,
  UpdateAssetData,
  UpdateSceneData,
  UpdateShotData,
} from '../db/store.js';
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
import { chatEditStage } from '../engines/stage-chat-engine.js';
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

  /* ------------------ Persistent stage chat (assets/script/storyboard) ---- */

  type StageChatEvent = {
    type: 'asset:updated' | 'asset:created' | 'asset:deleted' | 'scene:updated' | 'shot:updated';
    payload: Record<string, unknown>;
  };

  const resolveStageChatScope = (
    projectId: string,
    stage: StageChatStage,
    rawEpisodeId: string | null | undefined,
  ): string | null => {
    if (stage === 'assets') return null;
    if (!rawEpisodeId) return null;
    const context = ctx.store.getEpisodeContext(rawEpisodeId);
    if (!context || context.projectId !== projectId) {
      throw new HttpError(400, '分集不存在或不属于当前项目', 'EPISODE_NOT_FOUND');
    }
    return context.episode.id;
  };

  const parseStageQuery = (value: unknown): StageChatStage => {
    const result = stageChatStageSchema.safeParse(queryString(value));
    if (!result.success) {
      throw new HttpError(400, 'stage 必须是 assets、script 或 storyboard', 'VALIDATION_ERROR');
    }
    return result.data;
  };

  const restoreAssetSnapshot = (asset: Asset, actorName: string): Asset | undefined => {
    const update: UpdateAssetData = {
      type: asset.type,
      name: asset.name,
      summary: asset.summary,
      appearancePrompt: asset.appearancePrompt,
      consistencySeed: asset.consistencySeed,
      voiceProfile: asset.voiceProfile,
      referenceImageUrl: asset.referenceImageUrl,
      lockPhrase: asset.lockPhrase ?? '',
      referenceViews: (asset.referenceViews ?? []).map((view) => ({ ...view })),
      lightingVariants: [...(asset.lightingVariants ?? [])],
      wardrobes: asset.wardrobes.map((wardrobe) => ({
        id: wardrobe.id,
        name: wardrobe.name,
        description: wardrobe.description,
        ...(wardrobe.imageUrl ? { imageUrl: wardrobe.imageUrl } : {}),
      })),
      tags: [...asset.tags],
    };
    return ctx.store.updateAsset(asset.id, update, actorName);
  };

  const restoreSceneSnapshot = (scene: ScriptScene, actorName: string): ScriptScene | undefined => {
    const update: UpdateSceneData = {
      heading: scene.heading,
      location: scene.location,
      timeOfDay: scene.timeOfDay,
      action: scene.action,
      dialogueLines: scene.dialogueLines.map((line) => ({
        id: line.id,
        speaker: line.speaker,
        emotion: line.emotion,
        text: line.text,
      })),
      hookTag: scene.hookTag ?? null,
      notes: scene.notes,
    };
    return ctx.store.updateScene(scene.id, update, actorName);
  };

  const restoreShotSnapshot = (shot: Shot, actorName: string): Shot | undefined => {
    const update: UpdateShotData = {
      sceneId: shot.sceneId ?? null,
      title: shot.title,
      shotSize: shot.shotSize,
      cameraMove: shot.cameraMove,
      durationSec: shot.durationSec,
      transition: shot.transition,
      visualPrompt: shot.visualPrompt,
      negativePrompt: shot.negativePrompt,
      motionPrompt: shot.motionPrompt ?? '',
      dialogue: shot.dialogue,
      speakerAssetId: shot.speakerAssetId ?? null,
      emotion: shot.emotion,
      boundAssetIds: [...shot.boundAssetIds],
      wardrobeId: shot.wardrobeId ?? null,
      orderIndex: shot.orderIndex,
      status: shot.status,
      assigneeName: shot.assigneeName ?? null,
      assigneeRole: shot.assigneeRole ?? null,
      startFrameUrl: shot.startFrameUrl ?? null,
      endFrameUrl: shot.endFrameUrl ?? null,
      videoUrl: shot.videoUrl ?? null,
      audioUrl: shot.audioUrl ?? null,
      groupId: shot.groupId ?? null,
      trimStartSec: shot.trimStartSec ?? null,
      trimEndSec: shot.trimEndSec ?? null,
      canvasX: shot.canvasX ?? null,
      canvasY: shot.canvasY ?? null,
    };
    return ctx.store.updateShot(shot.id, update, actorName);
  };

  router.get('/api/projects/:projectId/ai/stage-chat', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const stage = parseStageQuery(req.query.stage);
    const episodeId = resolveStageChatScope(projectId, stage, queryString(req.query.episodeId));
    const messages = ctx.store.listStageChat(projectId, stage, episodeId);
    const latestUndo = ctx.store.getLastUndoableStageChat(projectId, stage, episodeId);
    res.json({
      stage,
      episodeId,
      messages,
      canUndo: Boolean(latestUndo),
      latestUndoMessageId: latestUndo?.id ?? null,
    });
  });

  router.post('/api/projects/:projectId/ai/stage-chat', async (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(stageChatRequestSchema, req);
    const actor = getActor(req);
    const stage = body.stage;
    const episodeId = resolveStageChatScope(projectId, stage, body.episodeId ?? null);
    const episodeContext = episodeId ? ctx.store.getEpisodeContext(episodeId) : undefined;
    const episode = episodeContext?.episode ?? null;

    const priorMessages = ctx.store.listStageChat(projectId, stage, episodeId);
    if (body.submittedCardMessageId && body.actionCardSubmission) {
      ctx.store.markStageChatCardSubmitted(
        projectId,
        body.submittedCardMessageId,
        body.actionCardSubmission,
      );
    }
    const userMessage = ctx.store.appendStageChat({
      projectId,
      stage,
      episodeId,
      role: 'user',
      content: body.message,
    });

    const assets = stage === 'assets' ? ctx.store.listAssets(projectId) : [];
    const shotsForCounts = stage === 'assets' ? ctx.store.listShotsByProject(projectId) : [];
    const assetReferenceCounts: Record<string, number> = {};
    if (stage === 'assets') {
      for (const shot of shotsForCounts) {
        const ids = new Set<string>(shot.boundAssetIds);
        if (shot.speakerAssetId) ids.add(shot.speakerAssetId);
        for (const id of ids) {
          assetReferenceCounts[id] = (assetReferenceCounts[id] ?? 0) + 1;
        }
      }
    }
    const scenes = stage === 'script' && episodeId ? ctx.store.listScenesByEpisode(episodeId) : [];
    const shotsByEpisode =
      stage === 'storyboard' && episodeId ? ctx.store.listShotsByEpisode(episodeId) : [];
    const settings = ctx.store.getSettings();
    const result = await chatEditStage(
      {
        stage,
        project: {
          id: project.id,
          title: project.title,
          logline: project.logline,
          genre: project.genre,
          visualStyle: project.visualStyle,
          aspectRatio: project.aspectRatio,
        },
        outline: project.outline ?? null,
        episodeId,
        episode: episode
          ? {
              id: episode.id,
              episodeNumber: episode.episodeNumber,
              title: episode.title,
              synopsis: episode.synopsis,
            }
          : null,
        assets,
        assetReferenceCounts,
        scenes,
        shots: shotsByEpisode,
        history: priorMessages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        message: body.message,
        focusAssetId: stage === 'assets' ? (body.focusAssetId ?? null) : null,
      },
      settings,
    );

    const snapshot: StageChatPreviousSnapshot = {};
    const events: StageChatEvent[] = [];
    let updatedCount = 0;

    if (stage === 'assets' && result.assetPatches.length > 0) {
      const liveAssets = ctx.store.listAssets(projectId);
      const createdIds = new Set<string>();
      for (const patch of result.assetPatches) {
        let target = patch.id ? liveAssets.find((asset) => asset.id === patch.id) : undefined;
        if (!target && patch.name) {
          const nameLower = patch.name.trim().toLowerCase();
          if (patch.type) {
            target = liveAssets.find(
              (asset) =>
                asset.type === patch.type && asset.name.trim().toLowerCase() === nameLower,
            );
          }
          if (!target) {
            target = liveAssets.find((asset) => asset.name.trim().toLowerCase() === nameLower);
          }
        }

        if (target) {
          const update: UpdateAssetData = {};
          if (patch.type !== undefined && patch.type !== target.type) update.type = patch.type;
          if (patch.name !== undefined && patch.name !== target.name) update.name = patch.name;
          if (patch.summary !== undefined && patch.summary !== target.summary) {
            update.summary = patch.summary;
          }
          if (
            patch.appearancePrompt !== undefined &&
            patch.appearancePrompt !== target.appearancePrompt
          ) {
            update.appearancePrompt = patch.appearancePrompt;
          }
          if (patch.lockPhrase !== undefined && patch.lockPhrase !== (target.lockPhrase ?? '')) {
            update.lockPhrase = patch.lockPhrase;
          }
          if (
            patch.voiceProfile !== undefined &&
            patch.voiceProfile !== target.voiceProfile
          ) {
            update.voiceProfile = patch.voiceProfile;
          }
          if (patch.tags !== undefined && JSON.stringify(patch.tags) !== JSON.stringify(target.tags)) {
            update.tags = patch.tags;
          }
          const effectiveType = patch.type ?? target.type;
          if (
            effectiveType === 'character' &&
            patch.addWardrobes !== undefined &&
            patch.addWardrobes.length > 0
          ) {
            const nextWardrobes = target.wardrobes.map((wardrobe) => ({
              id: wardrobe.id,
              name: wardrobe.name,
              description: wardrobe.description,
              ...(wardrobe.imageUrl ? { imageUrl: wardrobe.imageUrl } : {}),
            }));
            let wardrobesChanged = false;
            for (const incoming of patch.addWardrobes) {
              const incomingName = incoming.name.trim();
              if (!incomingName) continue;
              const incomingKey = incomingName.toLowerCase();
              const existing = nextWardrobes.find(
                (wardrobe) => wardrobe.name.trim().toLowerCase() === incomingKey,
              );
              if (existing) {
                if (incoming.description !== existing.description) {
                  existing.description = incoming.description;
                  wardrobesChanged = true;
                }
              } else {
                nextWardrobes.push({
                  id: newId('wardrobe'),
                  name: incomingName,
                  description: incoming.description,
                });
                wardrobesChanged = true;
              }
            }
            if (wardrobesChanged) update.wardrobes = nextWardrobes;
          }
          if (
            effectiveType === 'scene' &&
            patch.addLightingVariants !== undefined &&
            patch.addLightingVariants.length > 0
          ) {
            const nextVariants = [...(target.lightingVariants ?? [])];
            const seenVariants = new Set(
              nextVariants.map((variant) => variant.trim().toLowerCase()),
            );
            let variantsChanged = false;
            for (const incoming of patch.addLightingVariants) {
              const variant = incoming.trim();
              if (!variant) continue;
              const key = variant.toLowerCase();
              if (seenVariants.has(key)) continue;
              seenVariants.add(key);
              nextVariants.push(variant);
              variantsChanged = true;
            }
            if (variantsChanged) update.lightingVariants = nextVariants;
          }
          if (Object.keys(update).length === 0) continue;
          if (!snapshot.assets) snapshot.assets = { updated: [], createdIds: [] };
          const before = target;
          const updated = ctx.store.updateAsset(target.id, update, actor.name);
          if (!updated) continue;
          if (
            !createdIds.has(before.id) &&
            !snapshot.assets.updated.some((asset) => asset.id === before.id)
          ) {
            snapshot.assets.updated.push(before);
          }
          const index = liveAssets.findIndex((asset) => asset.id === updated.id);
          if (index >= 0) liveAssets[index] = updated;
          events.push({ type: 'asset:updated', payload: { asset: updated } });
          updatedCount += 1;
        } else if (patch.action === 'create' && patch.name) {
          const createdType = patch.type ?? 'character';
          const createdWardrobes =
            createdType === 'character' && patch.addWardrobes
              ? patch.addWardrobes.map((item) => ({
                  id: newId('wardrobe'),
                  name: item.name,
                  description: item.description,
                }))
              : [];
          const created = ctx.store.createAsset(
            projectId,
            {
              type: createdType,
              name: patch.name,
              summary: patch.summary ?? '',
              appearancePrompt: patch.appearancePrompt ?? '',
              consistencySeed: '',
              voiceProfile: patch.voiceProfile ?? '',
              referenceImageUrl: '',
              wardrobes: createdWardrobes,
              tags: patch.tags ?? [],
              ...(patch.lockPhrase !== undefined ? { lockPhrase: patch.lockPhrase } : {}),
              ...(createdType === 'scene' && patch.addLightingVariants
                ? { lightingVariants: patch.addLightingVariants }
                : {}),
            },
            actor.name,
          );
          liveAssets.push(created);
          createdIds.add(created.id);
          if (!snapshot.assets) snapshot.assets = { updated: [], createdIds: [] };
          snapshot.assets.createdIds.push(created.id);
          events.push({ type: 'asset:created', payload: { asset: created } });
          updatedCount += 1;
        }
      }
    }

    if (stage === 'script' && episodeId && result.scenePatches.length > 0) {
      const liveScenes = ctx.store.listScenesByEpisode(episodeId);
      for (const patch of result.scenePatches) {
        if (patch.operation === 'create') continue;
        let target = patch.id ? liveScenes.find((scene) => scene.id === patch.id) : undefined;
        if (!target && patch.orderIndex !== undefined) {
          target = liveScenes.find((scene) => scene.orderIndex === patch.orderIndex);
        }
        if (!target && patch.heading) {
          target = liveScenes.find(
            (scene) => scene.heading.trim() === patch.heading!.trim(),
          );
        }
        if (!target) continue;

        const update: UpdateSceneData = {};
        if (patch.heading !== undefined && patch.heading !== target.heading) {
          update.heading = patch.heading;
        }
        if (patch.location !== undefined && patch.location !== target.location) {
          update.location = patch.location;
        }
        if (patch.timeOfDay !== undefined && patch.timeOfDay !== target.timeOfDay) {
          update.timeOfDay = patch.timeOfDay;
        }
        if (patch.actionText !== undefined && patch.actionText !== target.action) {
          update.action = patch.actionText;
        }
        if (patch.dialogueLines !== undefined) {
          const nextLines = patch.dialogueLines.map((line, index) => ({
            ...(line.id
              ? { id: line.id }
              : target.dialogueLines[index]?.id
                ? { id: target.dialogueLines[index]!.id }
                : {}),
            speaker: line.speaker,
            emotion: line.emotion || '平静',
            text: line.text,
          }));
          const previousComparable = target.dialogueLines.map((line) => ({
            speaker: line.speaker,
            emotion: line.emotion,
            text: line.text,
          }));
          const nextComparable = nextLines.map((line) => ({
            speaker: line.speaker,
            emotion: line.emotion,
            text: line.text,
          }));
          if (JSON.stringify(previousComparable) !== JSON.stringify(nextComparable)) {
            update.dialogueLines = nextLines;
          }
        }
        if (patch.hookTag !== undefined && patch.hookTag !== (target.hookTag ?? '')) {
          update.hookTag = patch.hookTag;
        }
        if (Object.keys(update).length === 0) continue;
        if (!snapshot.scenes) snapshot.scenes = { updated: [] };
        const before = target;
        const updated = ctx.store.updateScene(target.id, update, actor.name);
        if (!updated) continue;
        if (!snapshot.scenes.updated.some((scene) => scene.id === before.id)) {
          snapshot.scenes.updated.push(before);
        }
        const index = liveScenes.findIndex((scene) => scene.id === updated.id);
        if (index >= 0) liveScenes[index] = updated;
        events.push({ type: 'scene:updated', payload: { scene: updated } });
        updatedCount += 1;
      }
    }

    if (stage === 'storyboard' && episodeId && result.shotPatches.length > 0) {
      const liveShots = ctx.store.listShotsByEpisode(episodeId);
      for (const patch of result.shotPatches) {
        let target = patch.id ? liveShots.find((shot) => shot.id === patch.id) : undefined;
        if (!target && patch.orderIndex !== undefined) {
          target = liveShots.find((shot) => shot.orderIndex === patch.orderIndex);
        }
        if (!target && patch.title) {
          target = liveShots.find((shot) => shot.title.trim() === patch.title!.trim());
        }
        if (!target) continue;

        const update: UpdateShotData = {};
        if (patch.title !== undefined && patch.title !== target.title) update.title = patch.title;
        if (patch.shotSize !== undefined && patch.shotSize !== target.shotSize) {
          update.shotSize = patch.shotSize;
        }
        if (patch.cameraMove !== undefined && patch.cameraMove !== target.cameraMove) {
          update.cameraMove = patch.cameraMove;
        }
        if (
          patch.durationSec !== undefined &&
          Math.abs(patch.durationSec - target.durationSec) > 1e-9
        ) {
          update.durationSec = patch.durationSec;
        }
        if (patch.visualPrompt !== undefined && patch.visualPrompt !== target.visualPrompt) {
          update.visualPrompt = patch.visualPrompt;
        }
        if (patch.motionPrompt !== undefined && patch.motionPrompt !== (target.motionPrompt ?? '')) {
          update.motionPrompt = patch.motionPrompt;
        }
        if (
          patch.negativePrompt !== undefined &&
          patch.negativePrompt !== target.negativePrompt
        ) {
          update.negativePrompt = patch.negativePrompt;
        }
        if (patch.dialogue !== undefined && patch.dialogue !== target.dialogue) {
          update.dialogue = patch.dialogue;
        }
        if (Object.keys(update).length === 0) continue;
        if (!snapshot.shots) snapshot.shots = { updated: [] };
        const before = target;
        const updated = ctx.store.updateShot(target.id, update, actor.name);
        if (!updated) continue;
        if (!snapshot.shots.updated.some((shot) => shot.id === before.id)) {
          snapshot.shots.updated.push(before);
        }
        const index = liveShots.findIndex((shot) => shot.id === updated.id);
        if (index >= 0) liveShots[index] = updated;
        events.push({ type: 'shot:updated', payload: { shot: updated } });
        updatedCount += 1;
      }
    }

    const updated = updatedCount > 0;
    let revision = project.revision;
    if (updated) {
      revision = ctx.store.bumpRevision(projectId) ?? revision;
      for (const event of events) {
        publishProjectEvent(ctx, projectId, event.type, event.payload, actor, revision);
      }
    }

    const assistantMessage = ctx.store.appendStageChat({
      projectId,
      stage,
      episodeId,
      role: 'assistant',
      content: result.reply,
      engine: result.engine,
      changesSummary: updated ? result.changesSummary : null,
      ...(updated ? { previousSnapshot: snapshot } : {}),
      suggestedQuestions: result.suggestedQuestions,
      ...(result.actionCard ? { actionCard: result.actionCard } : {}),
    });

    const latestUndo = ctx.store.getLastUndoableStageChat(projectId, stage, episodeId);
    res.json({
      stage,
      episodeId,
      updated,
      updatedCount,
      engine: result.engine,
      userMessage,
      assistantMessage,
      canUndo: Boolean(latestUndo),
      latestUndoMessageId: latestUndo?.id ?? null,
      revision,
      ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
    });
  });

  router.post('/api/projects/:projectId/ai/stage-chat/undo', (req, res) => {
    const projectId = req.params.projectId ?? '';
    const project = requireProject(ctx, projectId);
    const body = parseBody(stageChatUndoRequestSchema, req);
    const stage = body.stage;
    const episodeId = resolveStageChatScope(projectId, stage, body.episodeId ?? null);
    const target = ctx.store.getLastUndoableStageChat(projectId, stage, episodeId);
    if (!target) {
      throw new HttpError(409, '没有可撤销的修改', 'STAGE_CHAT_NOTHING_TO_UNDO');
    }
    const snapshot = target.previousSnapshot;
    const actor = getActor(req);
    const events: StageChatEvent[] = [];
    let restoredCount = 0;

    for (const asset of snapshot.assets?.updated ?? []) {
      if (!ctx.store.getAsset(asset.id)) continue;
      const restored = restoreAssetSnapshot(asset, actor.name);
      if (!restored) continue;
      events.push({ type: 'asset:updated', payload: { asset: restored } });
      restoredCount += 1;
    }
    for (const createdId of snapshot.assets?.createdIds ?? []) {
      if (!ctx.store.getAsset(createdId)) continue;
      if (!ctx.store.deleteAsset(createdId)) continue;
      ctx.hub.evictEntityLock('asset', createdId);
      events.push({ type: 'asset:deleted', payload: { assetId: createdId } });
      restoredCount += 1;
    }
    for (const scene of snapshot.scenes?.updated ?? []) {
      if (!ctx.store.getScene(scene.id)) continue;
      const restored = restoreSceneSnapshot(scene, actor.name);
      if (!restored) continue;
      events.push({ type: 'scene:updated', payload: { scene: restored } });
      restoredCount += 1;
    }
    for (const shot of snapshot.shots?.updated ?? []) {
      if (!ctx.store.getShot(shot.id)) continue;
      const restored = restoreShotSnapshot(shot, actor.name);
      if (!restored) continue;
      events.push({ type: 'shot:updated', payload: { shot: restored } });
      restoredCount += 1;
    }

    ctx.store.clearStageChatUndo(target.id);
    const revision = ctx.store.bumpRevision(projectId) ?? project.revision;
    for (const event of events) {
      publishProjectEvent(ctx, projectId, event.type, event.payload, actor, revision);
    }
    const nextUndo = ctx.store.getLastUndoableStageChat(projectId, stage, episodeId);
    res.json({
      stage,
      episodeId,
      canUndo: Boolean(nextUndo),
      latestUndoMessageId: nextUndo?.id ?? null,
      undoneMessageId: target.id,
      restoredCount,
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
