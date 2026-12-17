import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { agentCrewApplySchema, agentCrewRunSchema } from '@drama-mesh/shared';
import { analyzeBenchmarkVideo } from '../engines/benchmark-analyzer.js';
import { applyAgentCrewOperations, planAgentCrewRun } from '../engines/agent-crew.js';
import { ALLOWED_VIDEO_EXTENSIONS, verifyMagicBytes } from '../lib/media.js';
import { getActor, HttpError, parseBody, requireProject, type RouteContext } from './context.js';

const MAX_BENCHMARK_UPLOAD_BYTES = 100 * 1024 * 1024;

interface UploadedFileLike {
  path: string;
  originalname: string;
  mimetype: string;
  size: number;
}

function unlinkSafe(filePath: string | undefined): void {
  if (!filePath) return;
  try {
    unlinkSync(filePath);
  } catch {
    // Already removed; nothing to clean up.
  }
}

function assertEpisodeInProject(ctx: RouteContext, projectId: string, episodeId: string): void {
  const episodeContext = ctx.store.getEpisodeContext(episodeId);
  if (!episodeContext || episodeContext.projectId !== projectId) {
    throw new HttpError(404, '剧集不存在或不属于当前项目', 'EPISODE_NOT_FOUND');
  }
}

export function createCrewRouter(ctx: RouteContext): Router {
  const router = Router();
  const uploadDir = path.join(path.dirname(ctx.media.dir), 'tmp');
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        try {
          mkdirSync(uploadDir, { recursive: true });
          cb(null, uploadDir);
        } catch (error) {
          cb(error as Error, uploadDir);
        }
      },
      filename: (_req, _file, cb) => cb(null, `${randomUUID()}.upload`),
    }),
    limits: { fileSize: MAX_BENCHMARK_UPLOAD_BYTES, files: 1 },
  });

  router.post('/api/projects/:projectId/agent-crew/run', async (req, res, next) => {
    try {
      const projectId = req.params.projectId ?? '';
      requireProject(ctx, projectId);
      const body = parseBody(agentCrewRunSchema, req);
      if (body.episodeId) assertEpisodeInProject(ctx, projectId, body.episodeId);
      const bundle = ctx.store.getBundle(projectId);
      if (!bundle) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
      const plan = await planAgentCrewRun(bundle, body, ctx.store.getSettings());
      let applied: { appliedCount: number; revision: number; notes: string[] } | undefined;
      if (body.applyImmediately) {
        if (plan.operations.length > 0) {
          applied = applyAgentCrewOperations(
            ctx,
            projectId,
            plan.episodeId ?? body.episodeId ?? null,
            plan.operations,
            getActor(req),
          );
        } else {
          applied = {
            appliedCount: 0,
            revision: ctx.store.getProject(projectId)?.revision ?? 0,
            notes: ['没有可应用的变更操作'],
          };
        }
      }
      res.json({ plan, ...(applied ? { applied } : {}) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/api/projects/:projectId/agent-crew/apply', (req, res, next) => {
    try {
      const projectId = req.params.projectId ?? '';
      requireProject(ctx, projectId);
      const body = parseBody(agentCrewApplySchema, req);
      if (body.episodeId) assertEpisodeInProject(ctx, projectId, body.episodeId);
      const result = applyAgentCrewOperations(
        ctx,
        projectId,
        body.episodeId ?? null,
        body.operations,
        getActor(req),
      );
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/api/projects/:projectId/benchmark/analyze',
    (req, res, next) => {
      try {
        requireProject(ctx, req.params.projectId ?? '');
      } catch (error) {
        next(error);
        return;
      }
      if (req.is('multipart/form-data')) {
        upload.single('file')(req, res, (error: unknown) => {
          if (error) {
            const uploaded = (req as typeof req & { file?: UploadedFileLike }).file;
            unlinkSafe(uploaded?.path);
            next(error);
            return;
          }
          next();
        });
        return;
      }
      next();
    },
    async (req, res, next) => {
      let tempPath: string | undefined;
      try {
        const projectId = req.params.projectId ?? '';
        requireProject(ctx, projectId);
        const uploadedFile = (req as typeof req & { file?: UploadedFileLike }).file;
        let filePath: string;
        let filename: string;
        let rawEpisodeId: string | undefined;

        if (uploadedFile) {
          tempPath = uploadedFile.path;
          filePath = uploadedFile.path;
          filename = uploadedFile.originalname || 'benchmark-video';
          const rawBody = (req.body ?? {}) as Record<string, unknown>;
          rawEpisodeId =
            typeof rawBody.episodeId === 'string' && rawBody.episodeId.trim()
              ? rawBody.episodeId.trim()
              : undefined;
          const ext = path.extname(uploadedFile.originalname || '').toLowerCase();
          if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
            throw new HttpError(400, '仅支持上传 MP4 / MOV / WebM 等视频文件', 'UNSUPPORTED_FILE_TYPE');
          }
          if (!uploadedFile.size || uploadedFile.size <= 0) {
            throw new HttpError(400, '上传的视频文件为空', 'EMPTY_FILE');
          }
          if (!(await verifyMagicBytes(uploadedFile.path, ext))) {
            throw new HttpError(400, '视频文件内容校验失败，扩展名与实际格式不匹配', 'INVALID_FILE_CONTENT');
          }
        } else {
          const body = (req.body ?? {}) as Record<string, unknown>;
          const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
          if (!mediaUrl) {
            throw new HttpError(400, '缺少上传文件字段 file 或 mediaUrl', 'NO_FILE');
          }
          const localPath = ctx.media.localPathFromUrl(mediaUrl);
          if (!localPath) {
            throw new HttpError(400, 'mediaUrl 必须为站内 /media/... 视频地址', 'INVALID_MEDIA_URL');
          }
          if (!existsSync(localPath)) {
            throw new HttpError(404, '视频文件不存在', 'MEDIA_NOT_FOUND');
          }
          const ext = path.extname(localPath).toLowerCase();
          if (!ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
            throw new HttpError(400, '仅支持分析 MP4 / MOV / WebM 等视频文件', 'UNSUPPORTED_FILE_TYPE');
          }
          if (!(await verifyMagicBytes(localPath, ext))) {
            throw new HttpError(400, '视频文件内容校验失败，扩展名与实际格式不匹配', 'INVALID_FILE_CONTENT');
          }
          filePath = localPath;
          filename = path.basename(localPath);
          rawEpisodeId =
            typeof body.episodeId === 'string' && body.episodeId.trim()
              ? body.episodeId.trim()
              : undefined;
        }

        if (rawEpisodeId) assertEpisodeInProject(ctx, projectId, rawEpisodeId);
        const compareShots = rawEpisodeId
          ? ctx.store.listShotsByEpisode(rawEpisodeId)
          : undefined;
        const report = await analyzeBenchmarkVideo(filePath, filename, compareShots);
        res.json({ report });
      } catch (error) {
        next(error);
      } finally {
        unlinkSafe(tempPath);
      }
    },
  );

  return router;
}
