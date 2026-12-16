import {
  ASPECT_RATIOS,
  ASSET_TYPES,
  CAMERA_MOVES,
  SHOT_SIZES,
  SHOT_STATUSES,
  STUDIO_TABS,
  VISUAL_STYLES,
  formatTimecode,
  getStudioRoleMeta,
  type AspectRatio,
  type AssetType,
  type CameraMove,
  type ShotSize,
  type ShotStatus,
  type StudioRole,
  type StudioTab,
} from '@drama-mesh/shared';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Picks a stable short avatar glyph from names like 「美术·阿林」 or 「林导」. */
export function initialsOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const segments = trimmed.split(/[·•.\-_\s/]+/).filter(Boolean);
  const last = segments.length > 0 ? segments[segments.length - 1]! : trimmed;
  return Array.from(last)[0]?.toUpperCase() ?? '?';
}

export function roleLabel(role: StudioRole): string {
  return getStudioRoleMeta(role).label;
}

export function roleColor(role: StudioRole): string {
  return getStudioRoleMeta(role).color;
}

/**
 * Formats a collaborator label such as 「导演·老陈」 without duplicating the
 * role prefix when the stored display name already carries it.
 */
export function formatMemberTag(
  role: StudioRole | null | undefined,
  name: string | null | undefined,
): string {
  const cleaned = (name ?? '').trim();
  if (!role) return cleaned || '未命名';
  const label = roleLabel(role);
  if (!cleaned) return label;
  if (
    cleaned === label ||
    cleaned.startsWith(`${label}·`) ||
    cleaned.startsWith(`${label} ·`) ||
    cleaned.startsWith(`${label}-`) ||
    cleaned.startsWith(`${label} `)
  ) {
    return cleaned;
  }
  return `${label}·${cleaned}`;
}

export function styleLabel(value: string): string {
  return VISUAL_STYLES.find((style) => style.value === value)?.label ?? value;
}

export function styleDescription(value: string): string {
  return VISUAL_STYLES.find((style) => style.value === value)?.description ?? '';
}

export function aspectLabel(value: AspectRatio): string {
  return ASPECT_RATIOS.find((ratio) => ratio.value === value)?.label ?? value;
}

export function aspectThumbClass(aspect: AspectRatio): string {
  switch (aspect) {
    case '16:9':
      return 'aspect-video';
    case '3:4':
      return 'aspect-[3/4]';
    case '9:16':
    default:
      return 'aspect-[9/16]';
  }
}

export function aspectShortLabel(aspect: AspectRatio): string {
  switch (aspect) {
    case '16:9':
      return '横屏 16:9';
    case '3:4':
      return '漫剧 3:4';
    case '9:16':
    default:
      return '竖屏 9:16';
  }
}

export interface StatusUiMeta {
  badge: string;
  dot: string;
  columnHeader: string;
  softText: string;
  accentBar: string;
}

export const STATUS_UI: Record<ShotStatus, StatusUiMeta> = {
  draft: {
    badge: 'border-slate-500/40 bg-slate-500/10 text-slate-300',
    dot: 'bg-slate-400',
    columnHeader: 'text-slate-300',
    softText: 'text-slate-400',
    accentBar: 'bg-slate-400',
  },
  in_progress: {
    badge: 'border-amber-400/40 bg-amber-400/10 text-amber-300',
    dot: 'bg-amber-400',
    columnHeader: 'text-amber-300',
    softText: 'text-amber-200',
    accentBar: 'bg-amber-400',
  },
  review: {
    badge: 'border-sky-400/40 bg-sky-400/10 text-sky-300',
    dot: 'bg-sky-400',
    columnHeader: 'text-sky-300',
    softText: 'text-sky-200',
    accentBar: 'bg-sky-400',
  },
  revision: {
    badge: 'border-rose-400/40 bg-rose-400/10 text-rose-300',
    dot: 'bg-rose-400',
    columnHeader: 'text-rose-300',
    softText: 'text-rose-200',
    accentBar: 'bg-rose-400',
  },
  approved: {
    badge: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300',
    dot: 'bg-emerald-400',
    columnHeader: 'text-emerald-300',
    softText: 'text-emerald-200',
    accentBar: 'bg-emerald-400',
  },
};

export function shotStatusLabel(status: ShotStatus): string {
  return SHOT_STATUSES.find((item) => item.value === status)?.label ?? status;
}

export function tabLabel(tab: StudioTab): string {
  return STUDIO_TABS.find((item) => item.value === tab)?.label ?? tab;
}

export function assetTypeLabel(type: AssetType): string {
  return ASSET_TYPES.find((item) => item.value === type)?.label ?? type;
}

export function shotSizeLabel(size: ShotSize): string {
  return SHOT_SIZES.find((item) => item.value === size)?.label ?? size;
}

export function cameraMoveLabel(move: CameraMove): string {
  return CAMERA_MOVES.find((item) => item.value === move)?.label ?? move;
}

export function formatClock(iso: string | undefined | null): string {
  if (!iso) return '--:--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function formatRelativeTime(iso: string | undefined | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) return '';
  const diff = Date.now() - time;
  if (diff < 0) return '刚刚';
  const seconds = Math.floor(diff / 1000);
  if (seconds < 45) return '刚刚';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export function formatShortDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return `${safe.toFixed(1)}s`;
}

export function formatRulerTick(seconds: number): string {
  const tc = formatTimecode(seconds);
  return tc.slice(0, 5);
}

export function generateConsistencySeed(): string {
  try {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    return `seed-${hex}`;
  } catch {
    return `seed-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function makeId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // ignore
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy copy
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.style.top = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** Extracts a friendly message from an unknown error. */
export function messageOf(error: unknown, fallback = '操作失败，请稍后重试'): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}

export function splitHookTags(raw: string | undefined | null): string[] {
  return (raw ?? '')
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter(Boolean);
}
