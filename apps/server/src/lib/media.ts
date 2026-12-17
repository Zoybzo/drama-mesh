import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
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

function readHead(filePath: string, length = 64): Buffer {
  const fd = openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const bytesRead = readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

function ascii(buffer: Buffer, start: number, end: number): string {
  return buffer.subarray(start, end).toString('ascii');
}

/** Inspect leading bytes to ensure an upload matches its claimed extension. */
export async function verifyMagicBytes(filePath: string, ext: string): Promise<boolean> {
  const normalized = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  let head: Buffer;
  try {
    head = readHead(filePath, 64);
  } catch {
    return false;
  }
  if (head.length === 0) return false;
  switch (normalized) {
    case '.png':
      return (
        head.length >= 8 &&
        head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      );
    case '.jpg':
    case '.jpeg':
      return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case '.gif':
      return head.length >= 6 && (ascii(head, 0, 6) === 'GIF87a' || ascii(head, 0, 6) === 'GIF89a');
    case '.webp':
      return head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP';
    case '.bmp':
      return head.length >= 2 && ascii(head, 0, 2) === 'BM';
    case '.avif': {
      if (head.length < 12 || ascii(head, 4, 8) !== 'ftyp') return false;
      const brands = head.subarray(8, Math.min(head.length, 32)).toString('ascii');
      return /avif|avis|mif1/.test(brands);
    }
    case '.mp4':
    case '.m4v':
    case '.mov':
    case '.m4a':
      return head.length >= 8 && ascii(head, 4, 8) === 'ftyp';
    case '.webm':
    case '.mkv':
      return head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    case '.mp3':
      if (head.length >= 3 && ascii(head, 0, 3) === 'ID3') return true;
      return head.length >= 2 && head[0] === 0xff && (head[1]! & 0xe0) === 0xe0;
    case '.wav':
      return head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WAVE';
    case '.flac':
      return head.length >= 4 && ascii(head, 0, 4) === 'fLaC';
    case '.ogg':
      return head.length >= 4 && ascii(head, 0, 4) === 'OggS';
    case '.aiff':
    case '.aif':
      return (
        head.length >= 12 &&
        ascii(head, 0, 4) === 'FORM' &&
        (ascii(head, 8, 12) === 'AIFF' || ascii(head, 8, 12) === 'AIFC')
      );
    case '.aac':
      if (head.length >= 4 && ascii(head, 0, 4) === 'ADIF') return true;
      if (head.length >= 8 && ascii(head, 4, 8) === 'ftyp') return true;
      return head.length >= 2 && head[0] === 0xff && (head[1]! & 0xf6) === 0xf0;
    default:
      return false;
  }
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

  deleteByFilename(filename: string): boolean {
    const resolved = this.resolve(filename);
    if (!resolved) return false;
    try {
      unlinkSync(resolved);
      return true;
    } catch {
      return false;
    }
  }

  deleteByUrl(url: string | undefined | null): boolean {
    const local = this.localPathFromUrl(url);
    if (!local) return false;
    try {
      unlinkSync(local);
      return true;
    } catch {
      return false;
    }
  }

  listFiles(): string[] {
    try {
      return readdirSync(this.dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  }

  /**
   * Removes unreferenced files older than `minAgeMs` so uploads that have not
   * yet been attached to an entity are not deleted by a concurrent sweep.
   */
  pruneOrphanFiles(
    referencedUrls: Set<string>,
    minAgeMs = 5 * 60_000,
  ): { removedCount: number; freedBytes: number } {
    const referencedFilenames = new Set<string>();
    for (const url of referencedUrls) {
      const local = this.localPathFromUrl(url);
      if (local) referencedFilenames.add(path.basename(local));
    }
    const minAge = Number.isFinite(minAgeMs) && minAgeMs > 0 ? minAgeMs : 0;
    const now = Date.now();
    let removedCount = 0;
    let freedBytes = 0;
    let entries;
    try {
      entries = readdirSync(this.dir, { withFileTypes: true });
    } catch {
      return { removedCount, freedBytes };
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (referencedFilenames.has(entry.name)) continue;
      const filePath = path.join(this.dir, entry.name);
      try {
        const stats = statSync(filePath);
        if (!stats.isFile()) continue;
        if (now - stats.mtimeMs < minAge) continue;
        unlinkSync(filePath);
        removedCount += 1;
        freedBytes += stats.size;
      } catch {
        // Best-effort cleanup; ignore files that vanished or cannot be removed.
      }
    }
    return { removedCount, freedBytes };
  }
}
