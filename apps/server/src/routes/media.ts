import { randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync } from 'node:fs';
import { copyFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { newId } from '../lib/common.js';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_VIDEO_EXTENSIONS,
  mimeForFilename,
  verifyMagicBytes,
} from '../lib/media.js';
import { HttpError, type RouteContext } from './context.js';

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

interface UploadedFileLike {
  path: string;
  originalname: string;
  mimetype: string;
  size: number;
}

async function unlinkSafe(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch {
    // Already removed/moved; nothing to clean up.
  }
}

function isAllowedExtension(ext: string): boolean {
  return (
    ALLOWED_IMAGE_EXTENSIONS.has(ext) ||
    ALLOWED_VIDEO_EXTENSIONS.has(ext) ||
    ALLOWED_AUDIO_EXTENSIONS.has(ext)
  );
}

interface ParsedRange {
  start: number;
  end: number;
}

/** Parse a single HTTP Range header against a file size. Null = malformed (ignore). */
export function parseByteRange(header: string, size: number): ParsedRange | 'invalid' | null {
  if (!Number.isFinite(size) || size <= 0) return 'invalid';
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return 'invalid';
  if (!rawStart) {
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isFinite(start) || start < 0) return 'invalid';
  if (start >= size) return 'invalid';
  let end = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isFinite(end) || end < start) return 'invalid';
  end = Math.min(end, size - 1);
  return { start, end };
}

export function createMediaRouter(ctx: RouteContext): Router {
  const router = Router();
  // Stage uploads on the same filesystem as the media store so the final
  // rename is atomic and never blocks the event loop on cross-device copies.
  const uploadTmpDir = path.join(path.dirname(ctx.media.dir), 'tmp');
  mkdirSync(uploadTmpDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadTmpDir,
      filename: (_req, _file, cb) => cb(null, `${randomUUID()}.upload`),
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  router.post('/api/upload', (req: Request, res: Response, next) => {
    upload.single('file')(req, res, (error: unknown) => {
      if (error) {
        if ((error as { code?: string }).code === 'LIMIT_FILE_SIZE') {
          next(new HttpError(413, '上传文件超过 100MB 限制', 'FILE_TOO_LARGE'));
          return;
        }
        next(error);
        return;
      }
      const file = (req as unknown as { file?: UploadedFileLike }).file;
      const tempPath = file?.path;
      void (async () => {
        try {
          if (!file) {
            throw new HttpError(400, '缺少上传文件字段 file', 'NO_FILE');
          }
          const originalExt = path.extname(file.originalname || '').toLowerCase();
          if (!originalExt || !isAllowedExtension(originalExt)) {
            throw new HttpError(
              400,
              `不支持的文件类型「${originalExt || '无扩展名'}」，仅支持图片/视频/音频文件`,
              'UNSUPPORTED_FILE_TYPE',
            );
          }
          if (!file.size || file.size <= 0) {
            throw new HttpError(400, '上传文件为空', 'EMPTY_FILE');
          }
          const validMagic = await verifyMagicBytes(file.path, originalExt);
          if (!validMagic) {
            throw new HttpError(400, '文件内容与扩展名不匹配', 'INVALID_FILE_CONTENT');
          }
          const filename = `upload-${newId()}${originalExt}`;
          const destination = path.join(ctx.media.dir, filename);
          try {
            await rename(file.path, destination);
          } catch {
            try {
              await copyFile(file.path, destination);
            } catch (copyError) {
              await unlinkSafe(destination);
              throw copyError;
            }
            await unlinkSafe(file.path);
          }
          const size = (await stat(destination)).size;
          res.status(201).json({
            url: ctx.media.publicUrl(filename),
            filename,
            mimeType: mimeForFilename(filename),
            size,
          });
        } catch (caught) {
          next(caught);
        } finally {
          await unlinkSafe(tempPath);
        }
      })();
    });
  });

  router.get('/media/:filename', (req, res, next) => {
    void (async () => {
      try {
        const filename = req.params.filename ?? '';
        const filePath = ctx.media.resolve(filename);
        if (!filePath) {
          throw new HttpError(404, '媒体文件不存在', 'MEDIA_NOT_FOUND');
        }
        let stats;
        try {
          stats = await stat(filePath);
        } catch {
          throw new HttpError(404, '媒体文件不存在', 'MEDIA_NOT_FOUND');
        }
        if (!stats.isFile()) {
          throw new HttpError(404, '媒体文件不存在', 'MEDIA_NOT_FOUND');
        }
        const size = stats.size;
        const contentType = mimeForFilename(filename);
        const rangeHeader = req.header('range');

        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', contentType);
        res.setHeader(
          'Cache-Control',
          ctx.roomPin.isEnabled() ? 'private, no-store' : 'public, max-age=3600',
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');

        if (rangeHeader) {
          const parsed = parseByteRange(rangeHeader, size);
          if (parsed === 'invalid') {
            res.status(416);
            res.setHeader('Content-Range', `bytes */${size}`);
            res.json({ error: '请求范围超出文件大小', code: 'RANGE_NOT_SATISFIABLE' });
            return;
          }
          if (parsed) {
            const { start, end } = parsed;
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
            res.setHeader('Content-Length', String(end - start + 1));
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            const stream = createReadStream(filePath, { start, end }).on('error', () =>
              res.destroy(),
            );
            res.on('close', () => stream.destroy());
            stream.pipe(res);
            return;
          }
        }

        res.status(200);
        res.setHeader('Content-Length', String(size));
        if (req.method === 'HEAD' || size === 0) {
          res.end();
          return;
        }
        const stream = createReadStream(filePath).on('error', () => res.destroy());
        res.on('close', () => stream.destroy());
        stream.pipe(res);
      } catch (caught) {
        if (!res.headersSent) next(caught);
        else res.destroy();
      }
    })();
  });

  return router;
}
