import { Router } from 'express';
import {
  createEpisodeSchema,
  createProjectSchema,
  createSceneSchema,
  reorderIdsSchema,
  updateEpisodeSchema,
  updateProjectSchema,
  updateSceneSchema,
} from '@drama-mesh/shared';
import type { Actor } from '../lib/common.js';
import {
  HttpError,
  getActor,
  parseBody,
  requireProject,
  type RouteContext,
} from './context.js';
import { publishProjectEvent } from './events.js';

export function createProjectsRouter(ctx: RouteContext): Router {
  const router = Router();

  /* ------------------------------- Projects ------------------------------ */

  router.get('/api/projects', (_req, res) => {
    res.json({ projects: ctx.store.listProjects() });
  });

  router.post('/api/projects', (req, res) => {
    const body = parseBody(createProjectSchema, req);
    const { project } = ctx.store.createProject(body, getActor(req).name);
    const bundle = ctx.store.getBundle(project.id);
    if (!bundle) throw new HttpError(500, '项目创建失败', 'PROJECT_CREATE_FAILED');
    res.status(201).json({ project: bundle.project, bundle });
  });

  router.get('/api/projects/:projectId', (req, res) => {
    const projectId = req.params.projectId ?? '';
    const bundle = ctx.store.getBundle(projectId);
    if (!bundle) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    res.json(bundle);
  });

  router.patch('/api/projects/:projectId', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const body = parseBody(updateProjectSchema, req);
    const project = ctx.store.updateProject(projectId, body);
    if (!project) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    const actor = getActor(req);
    publishProjectEvent(ctx, projectId, 'project:updated', { project }, actor);
    const fresh = ctx.store.getProject(projectId) ?? project;
    res.json({ project: fresh });
  });

  router.delete('/api/projects/:projectId', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const deleted = ctx.store.deleteProject(projectId);
    if (!deleted) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
    res.json({ ok: true, deletedId: projectId });
  });

  /* ------------------------------- Episodes ------------------------------ */

  router.post('/api/projects/:projectId/episodes', (req, res) => {
    const projectId = req.params.projectId ?? '';
    requireProject(ctx, projectId);
    const body = parseBody(createEpisodeSchema, req);
    const actor = getActor(req);
    const episode = ctx.store.createEpisode(projectId, body);
    const revision = publishProjectEvent(ctx, projectId, 'episode:created', { episode }, actor);
    res.status(201).json({ episode, revision });
  });

  router.patch('/api/episodes/:episodeId', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const body = parseBody(updateEpisodeSchema, req);
    const actor = getActor(req);
    const episode = ctx.store.updateEpisode(episodeId, body);
    if (!episode) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const revision = publishProjectEvent(ctx, context.projectId, 'episode:updated', { episode }, actor);
    res.json({ episode, revision });
  });

  router.delete('/api/episodes/:episodeId', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const deleted = ctx.store.deleteEpisode(episodeId);
    if (!deleted) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const actor = getActor(req);
    const revision = publishProjectEvent(
      ctx,
      context.projectId,
      'episode:deleted',
      { episodeId },
      actor,
    );
    res.json({ ok: true, deletedId: episodeId, revision });
  });

  /* -------------------------------- Scenes ------------------------------- */

  const resolveSceneProject = (sceneId: string): { projectId: string; episodeId: string } => {
    const scene = ctx.store.getScene(sceneId);
    if (!scene) throw new HttpError(404, '场次不存在', 'SCENE_NOT_FOUND');
    const episode = ctx.store.getEpisode(scene.episodeId);
    if (!episode) throw new HttpError(404, '场次不存在', 'SCENE_NOT_FOUND');
    return { projectId: episode.projectId, episodeId: scene.episodeId };
  };

  router.post('/api/episodes/:episodeId/scenes', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const body = parseBody(createSceneSchema, req);
    const actor = getActor(req);
    const scene = ctx.store.createScene(episodeId, body, actor.name);
    const revision = publishProjectEvent(ctx, context.projectId, 'scene:created', { scene }, actor);
    res.status(201).json({ scene, revision });
  });

  router.patch('/api/scenes/:sceneId', (req, res) => {
    const sceneId = req.params.sceneId ?? '';
    const { projectId } = resolveSceneProject(sceneId);
    const body = parseBody(updateSceneSchema, req);
    const actor = getActor(req);
    const scene = ctx.store.updateScene(sceneId, body, actor.name);
    if (!scene) throw new HttpError(404, '场次不存在', 'SCENE_NOT_FOUND');
    const revision = publishProjectEvent(ctx, projectId, 'scene:updated', { scene }, actor);
    res.json({ scene, revision });
  });

  router.delete('/api/scenes/:sceneId', (req, res) => {
    const sceneId = req.params.sceneId ?? '';
    const { projectId, episodeId } = resolveSceneProject(sceneId);
    const deleted = ctx.store.deleteScene(sceneId);
    if (!deleted) throw new HttpError(404, '场次不存在', 'SCENE_NOT_FOUND');
    const actor = getActor(req);
    const revision = publishProjectEvent(
      ctx,
      projectId,
      'scene:deleted',
      { sceneId, episodeId },
      actor,
    );
    res.json({ ok: true, deletedId: sceneId, revision });
  });

  router.post('/api/episodes/:episodeId/scenes/reorder', (req, res) => {
    const episodeId = req.params.episodeId ?? '';
    const context = ctx.store.getEpisodeContext(episodeId);
    if (!context) throw new HttpError(404, '剧集不存在', 'EPISODE_NOT_FOUND');
    const body = parseBody(reorderIdsSchema, req);
    const actor = getActor(req);
    const scenes = ctx.store.reorderScenes(episodeId, body.ids, actor.name);
    const revision = publishProjectEvent(
      ctx,
      context.projectId,
      'scene:reordered',
      { episodeId, scenes },
      actor,
    );
    res.json({ scenes, revision });
  });

  return router;
}

export type { Actor };
