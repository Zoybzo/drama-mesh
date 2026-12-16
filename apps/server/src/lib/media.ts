import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { newId } from './common.js';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aiff': 'audio/aiff',
  '.srt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
  '.bmp',
]);
export const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm', '.mov', '.mkv']);
export const ALLOWED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
  '.aiff',
]);

export function allowedUploadExtension(ext: string): boolean {
  return (
    ALLOWED_IMAGE_EXTENSIONS.has(ext) ||
    ALLOWED_VIDEO_EXTENSIONS.has(ext) ||
    ALLOWED_AUDIO_EXTENSIONS.has(ext)
  );
}

export function mimeForFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

export interface SavedMedia {
  filename: string;
  url: string;
  filePath: string;
  size: number;
}

/**
 * Flat media storage: every generated frame / video / audio / upload lands in
 * `<dataDir>/media/<filename>` and is publicly addressable at `/media/<filename>`.
 */
export class MediaStore {
  readonly dir: string;

  constructor(mediaDir: string) {
    this.dir = path.resolve(mediaDir);
    mkdirSync(this.dir, { recursive: true });
  }

  saveBuffer(buffer: Buffer, ext: string, prefix = ''): SavedMedia {
    const normalizedExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
    const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `${safePrefix}${newId()}${normalizedExt}`;
    const filePath = path.join(this.dir, filename);
    writeFileSync(filePath, buffer);
    return { filename, url: this.publicUrl(filename), filePath, size: buffer.length };
  }

  saveText(text: string, ext: string, prefix = ''): SavedMedia {
    return this.saveBuffer(Buffer.from(text, 'utf8'), ext, prefix);
  }

  publicUrl(filename: string): string {
    return `/media/${encodeURIComponent(filename)}`;
  }

  /**
   * Resolves a public filename to a path inside the media directory.
   * Returns null for traversal attempts, hidden files or malformed names.
   */
  resolve(filename: string): string | null {
    if (!filename || filename.length > 255) return null;
    if (filename.includes('\0')) return null;
    if (filename === '.' || filename === '..') return null;
    if (filename.includes('..') || filename.includes('/') || filename.includes('\\')) return null;
    if (!/^[A-Za-z0-9._-]+$/.test(filename)) return null;
    const resolved = path.resolve(this.dir, filename);
    const root = this.dir.endsWith(path.sep) ? this.dir : `${this.dir}${path.sep}`;
    if (!resolved.startsWith(root)) return null;
    return resolved;
  }

  localPathFromUrl(url: string | undefined | null): string | null {
    if (!url) return null;
    let pathname = url;
    if (/^https?:\/\//i.test(pathname)) {
      try {
        pathname = new URL(pathname).pathname;
      } catch {
        return null;
      }
    }
    const clean = pathname.split('?')[0]?.split('#')[0] ?? '';
    if (!clean.startsWith('/media/')) return null;
    const rawName = clean.slice('/media/'.length);
    let filename: string;
    try {
      filename = decodeURIComponent(rawName);
    } catch {
      return null;
    }
    return this.resolve(filename);
  }

  existsForUrl(url: string | undefined | null): boolean {
    const local = this.localPathFromUrl(url);
    if (!local) return false;
    try {
      return existsSync(local) && statSync(local).isFile();
    } catch {
      return false;
    }
  }
}
