import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_VIDEO_EXTENSIONS,
  mimeForFilename,
} from '../lib/media.js';
import { HttpError, type RouteContext } from './context.js';

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

interface UploadedFileLike {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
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
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  router.post('/api/upload', (req: Request, res: Response, next) => {
    upload.single('file')(req, res, (error: unknown) => {
      if (error) {
        next(error);
        return;
      }
      try {
        const file = (req as unknown as { file?: UploadedFileLike }).file;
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
        if (!file.buffer || file.buffer.length === 0) {
          throw new HttpError(400, '上传文件为空', 'EMPTY_FILE');
        }
        const saved = ctx.media.saveBuffer(file.buffer, originalExt, 'upload-');
        res.status(201).json({
          url: saved.url,
          filename: saved.filename,
          mimeType: mimeForFilename(saved.filename),
          size: saved.size,
        });
      } catch (caught) {
        next(caught);
      }
    });
  });

  router.get('/media/:filename', (req, res) => {
    const filename = req.params.filename ?? '';
    const filePath = ctx.media.resolve(filename);
    if (!filePath) {
      throw new HttpError(404, '媒体文件不存在', 'MEDIA_NOT_FOUND');
    }
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new HttpError(404, '媒体文件不存在', 'MEDIA_NOT_FOUND');
    }
    const size = statSync(filePath).size;
    const contentType = mimeForFilename(filename);
    const rangeHeader = req.header('range');

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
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
        createReadStream(filePath, { start, end })
          .on('error', () => res.destroy())
          .pipe(res);
        return;
      }
    }

    res.status(200);
    res.setHeader('Content-Length', String(size));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  });

  return router;
}
