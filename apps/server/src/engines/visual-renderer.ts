import { existsSync } from 'node:fs';
import { Resvg, type ResvgRenderOptions } from '@resvg/resvg-js';
import {
  ASPECT_RATIOS,
  CAMERA_MOVES,
  SHOT_SIZES,
  formatTimecode,
  type Asset,
  type AspectRatio,
  type FrameTarget,
  type Project,
  type ScriptScene,
  type Shot,
} from '@drama-mesh/shared';
import { hashCode, hashString, seededRandom } from '../lib/common.js';

/* -------------------------------------------------------------------------- */
/* Public types                                                                */
/* -------------------------------------------------------------------------- */

export interface RenderShotFrameInput {
  project: Project;
  shot: Shot;
  /** Resolved assets bound to the shot (characters / scenes / props). */
  boundAssets: Asset[];
  frame: FrameTarget;
  scene?: ScriptScene | null;
}

export interface RenderAssetCardInput {
  project: Project;
  asset: Asset;
}

export interface RenderTitleCardInput {
  project: Project;
  title?: string;
  subtitle?: string;
  episodeTitle?: string;
}

export interface RenderedImage {
  buffer: Buffer;
  width: number;
  height: number;
  svg: string;
}

interface StyleTheme {
  key: string;
  label: string;
  labelEn: string;
  kind: 'cyber' | 'urban' | 'anime' | 'ink' | 'retro' | 'fantasy';
  bgTop: string;
  bgMid: string;
  bgBottom: string;
  accent: string;
  accent2: string;
  accent3: string;
  glowA: string;
  glowB: string;
  glowC: string;
  subject: string;
  subjectSoft: string;
  rim: string;
  text: string;
  muted: string;
  panel: string;
  lightBase: boolean;
  grain: number;
  font: string;
}

const FONT_STACK =
  "'STHeiti', 'Hiragino Sans GB', 'PingFang SC', 'Heiti SC', 'Arial Unicode MS', sans-serif";

export const FRAME_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '9:16': { width: 540, height: 960 },
  '16:9': { width: 960, height: 540 },
  '3:4': { width: 600, height: 800 },
};

export function getFrameDimensions(aspectRatio: AspectRatio): { width: number; height: number } {
  return FRAME_DIMENSIONS[aspectRatio] ?? FRAME_DIMENSIONS['9:16'];
}

const THEMES: Record<string, StyleTheme> = {
  'cyberpunk-neon-noir': {
    key: 'cyberpunk-neon-noir',
    label: '赛博霓虹黑色电影',
    labelEn: 'CYBERPUNK NEON NOIR',
    kind: 'cyber',
    bgTop: '#040613',
    bgMid: '#0A1230',
    bgBottom: '#1B0A2A',
    accent: '#22D3EE',
    accent2: '#F43F8E',
    accent3: '#A855F7',
    glowA: '#38BDF8',
    glowB: '#EC4899',
    glowC: '#8B5CF6',
    subject: '#03050C',
    subjectSoft: '#0A1024',
    rim: '#67E8F9',
    text: '#F8FAFC',
    muted: '#94A3B8',
    panel: '#050816',
    lightBase: false,
    grain: 0.09,
    font: FONT_STACK,
  },
  'modern-urban-cinematic': {
    key: 'modern-urban-cinematic',
    label: '都市写实电影',
    labelEn: 'MODERN URBAN CINEMATIC',
    kind: 'urban',
    bgTop: '#071523',
    bgMid: '#13344C',
    bgBottom: '#3A5364',
    accent: '#F6B26B',
    accent2: '#7DD3FC',
    accent3: '#FCA5A5',
    glowA: '#F6B26B',
    glowB: '#7DD3FC',
    glowC: '#FCA5A5',
    subject: '#050D15',
    subjectSoft: '#0D2131',
    rim: '#FDE2B8',
    text: '#F8FAFC',
    muted: '#B6C6D4',
    panel: '#07111C',
    lightBase: false,
    grain: 0.055,
    font: FONT_STACK,
  },
  'anime-cel-shaded': {
    key: 'anime-cel-shaded',
    label: '日系赛璐璐漫剧',
    labelEn: 'ANIME CEL-SHADED',
    kind: 'anime',
    bgTop: '#22135F',
    bgMid: '#6D3BD1',
    bgBottom: '#F58E7C',
    accent: '#FDBA74',
    accent2: '#F9A8D4',
    accent3: '#93C5FD',
    glowA: '#FDE68A',
    glowB: '#F9A8D4',
    glowC: '#A78BFA',
    subject: '#1B1547',
    subjectSoft: '#2D2570',
    rim: '#FDE68A',
    text: '#FFFBEB',
    muted: '#E2D6FF',
    panel: '#160E3A',
    lightBase: false,
    grain: 0.035,
    font: FONT_STACK,
  },
  'chinese-ink-wuxia': {
    key: 'chinese-ink-wuxia',
    label: '国风武侠水墨',
    labelEn: 'CHINESE INK WUXIA',
    kind: 'ink',
    bgTop: '#F6F0E4',
    bgMid: '#E9DECA',
    bgBottom: '#CDBFA6',
    accent: '#B3261E',
    accent2: '#292524',
    accent3: '#78716C',
    glowA: '#C2413A',
    glowB: '#44403C',
    glowC: '#A8A29E',
    subject: '#171412',
    subjectSoft: '#3B342E',
    rim: '#C2413A',
    text: '#1C1917',
    muted: '#57534E',
    panel: '#1C1917',
    lightBase: true,
    grain: 0.035,
    font: FONT_STACK,
  },
  'retro-hongkong-film': {
    key: 'retro-hongkong-film',
    label: '港风复古胶片',
    labelEn: 'RETRO HONG KONG FILM',
    kind: 'retro',
    bgTop: '#16070C',
    bgMid: '#3A1014',
    bgBottom: '#71231C',
    accent: '#FBBF24',
    accent2: '#2DD4BF',
    accent3: '#F87171',
    glowA: '#F59E0B',
    glowB: '#14B8A6',
    glowC: '#EF4444',
    subject: '#100506',
    subjectSoft: '#2A0E0C',
    rim: '#FDE68A',
    text: '#FFF7ED',
    muted: '#F6C9A0',
    panel: '#1A0808',
    lightBase: false,
    grain: 0.13,
    font: FONT_STACK,
  },
  'dark-fantasy-concept': {
    key: 'dark-fantasy-concept',
    label: '暗黑奇幻概念',
    labelEn: 'DARK FANTASY CONCEPT',
    kind: 'fantasy',
    bgTop: '#060912',
    bgMid: '#111A2E',
    bgBottom: '#221A2E',
    accent: '#F59E0B',
    accent2: '#8B5CF6',
    accent3: '#67E8F9',
    glowA: '#F59E0B',
    glowB: '#7C3AED',
    glowC: '#22D3EE',
    subject: '#03050B',
    subjectSoft: '#0D1322',
    rim: '#C4B5FD',
    text: '#F1F5F9',
    muted: '#A5B4CB',
    panel: '#070A13',
    lightBase: false,
    grain: 0.08,
    font: FONT_STACK,
  },
};

export function resolveTheme(style: string | undefined): StyleTheme {
  if (style && THEMES[style]) return THEMES[style]!;
  return THEMES['cyberpunk-neon-noir']!;
}

export function listVisualStyleKeys(): string[] {
  return Object.keys(THEMES);
}

/* -------------------------------------------------------------------------- */
/* Small utilities                                                             */
/* -------------------------------------------------------------------------- */

function esc(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length) % items.length]!;
}

function charWeight(ch: string): number {
  if (/\s/.test(ch)) return 0.36;
  const code = ch.codePointAt(0) ?? 0;
  if (code > 0x2e7f) return 1;
  if (/[A-Z]/.test(ch)) return 0.68;
  return 0.56;
}

/** Greedy wrap mixing CJK glyphs and Latin words. `maxUnits` is in em units. */
export function wrapText(text: string, maxUnits: number, maxLines: number): string[] {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const tokens: string[] = [];
  let buffer = '';
  for (const ch of clean) {
    if (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) || /\s/.test(ch)) {
      if (buffer) {
        tokens.push(buffer);
        buffer = '';
      }
      tokens.push(ch);
    } else {
      buffer += ch;
    }
  }
  if (buffer) tokens.push(buffer);

  const lines: string[] = [];
  let current = '';
  let units = 0;
  let consumedChars = 0;
  const totalChars = clean.length;

  outer: for (const tok of tokens) {
    if (tok === ' ' && current === '') continue;
    const tokUnits = [...tok].reduce((sum, ch) => sum + charWeight(ch), 0);
    if (units + tokUnits > maxUnits && current.trim().length > 0) {
      lines.push(current.trimEnd());
      consumedChars += current.trimEnd().length;
      current = '';
      units = 0;
      if (lines.length >= maxLines) break;
      if (tok === ' ') continue;
      if (tokUnits > maxUnits) {
        let part = '';
        let partUnits = 0;
        for (const ch of tok) {
          const w = charWeight(ch);
          if (partUnits + w > maxUnits && part) {
            lines.push(part);
            consumedChars += part.length;
            part = '';
            partUnits = 0;
            if (lines.length >= maxLines) break outer;
          }
          part += ch;
          partUnits += w;
        }
        current = part;
        units = partUnits;
        continue;
      }
    }
    current += tok;
    units += tokUnits;
    if (current.length > 400) break;
  }
  if (current.trim() && lines.length < maxLines) {
    lines.push(current.trimEnd());
    consumedChars += current.trimEnd().length;
  }
  const truncated = consumedChars < totalChars - 1 || lines.length > maxLines;
  const out = lines.slice(0, maxLines);
  if (truncated && out.length > 0) {
    const last = out[out.length - 1] ?? '';
    out[out.length - 1] = `${last.length > 1 ? last.slice(0, -1) : last}…`;
  }
  return out;
}

function multilineText(
  lines: string[],
  x: number,
  y: number,
  lineHeight: number,
  attrs: string,
): string {
  if (lines.length === 0) return '';
  const spans = lines
    .map((line, index) => `<tspan x="${fmt(x)}" dy="${index === 0 ? 0 : fmt(lineHeight)}">${esc(line)}</tspan>`)
    .join('');
  return `<text x="${fmt(x)}" y="${fmt(y)}" ${attrs}>${spans}</text>`;
}

/* -------------------------------------------------------------------------- */
/* Shared SVG defs + background                                                */
/* -------------------------------------------------------------------------- */

function radialGradientDef(id: string, color: string, peakOpacity: number): string {
  return `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0%" stop-color="${color}" stop-opacity="${peakOpacity}"/>
    <stop offset="55%" stop-color="${color}" stop-opacity="${peakOpacity * 0.4}"/>
    <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
  </radialGradient>`;
}

function commonDefs(theme: StyleTheme, w: number, h: number): string {
  return `<defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${theme.bgTop}"/>
      <stop offset="58%" stop-color="${theme.bgMid}"/>
      <stop offset="100%" stop-color="${theme.bgBottom}"/>
    </linearGradient>
    <linearGradient id="skyWarm" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${theme.accent2}" stop-opacity="0"/>
      <stop offset="70%" stop-color="${theme.accent2}" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="${theme.accent}" stop-opacity="0.5"/>
    </linearGradient>
    <linearGradient id="floorGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${theme.subjectSoft}" stop-opacity="0.2"/>
      <stop offset="100%" stop-color="${theme.subject}" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="topScrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#02040A" stop-opacity="0.78"/>
      <stop offset="100%" stop-color="#02040A" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="bottomScrim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#02040A" stop-opacity="0"/>
      <stop offset="45%" stop-color="#02040A" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#02040A" stop-opacity="0.96"/>
    </linearGradient>
    <linearGradient id="rimGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${theme.rim}" stop-opacity="0"/>
      <stop offset="45%" stop-color="${theme.rim}" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="${theme.rim}" stop-opacity="0.1"/>
    </linearGradient>
    ${radialGradientDef('glowA', theme.glowA, 0.85)}
    ${radialGradientDef('glowB', theme.glowB, 0.8)}
    ${radialGradientDef('glowC', theme.glowC, 0.75)}
    ${radialGradientDef('vignette', '#000000', 0.78)}
    <radialGradient id="vignetteInv" cx="0.5" cy="0.48" r="0.75">
      <stop offset="0%" stop-color="#000" stop-opacity="0"/>
      <stop offset="68%" stop-color="#000" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0.55"/>
    </radialGradient>
    <linearGradient id="neonFade" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${theme.accent}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${theme.accent}" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="${theme.accent}" stop-opacity="0"/>
    </linearGradient>
    <pattern id="scanlines" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="1" fill="#000000" opacity="0.22"/>
    </pattern>
    <filter id="softGlow" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="${fmt(Math.max(3, w * 0.012))}" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <filter id="heavyBlur" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="${fmt(Math.max(8, w * 0.035))}"/>
    </filter>
  </defs>`;
}

function grainOverlay(w: number, h: number, rng: () => number, opacity: number): string {
  if (opacity <= 0) return '';
  const count = Math.min(260, Math.round((w * h) / 2600));
  const dots: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.35 + rng() * 1.15;
    const light = rng() > 0.45;
    dots.push(
      `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${light ? '#FFFFFF' : '#000000'}" opacity="${fmt(0.25 + rng() * 0.55)}"/>`,
    );
  }
  return `<g opacity="${fmt(opacity)}">${dots.join('')}</g>`;
}

function rainLines(
  w: number,
  h: number,
  rng: () => number,
  count: number,
  color: string,
  opacity: number,
): string {
  const lines: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = rng() * (w + 120) - 60;
    const y = rng() * h;
    const len = 14 + rng() * 42;
    lines.push(
      `<line x1="${fmt(x)}" y1="${fmt(y)}" x2="${fmt(x - len * 0.34)}" y2="${fmt(y + len)}" stroke="${color}" stroke-width="${fmt(0.6 + rng() * 0.9)}" opacity="${fmt(opacity * (0.35 + rng() * 0.65))}"/>`,
    );
  }
  return `<g>${lines.join('')}</g>`;
}

function bokehCircles(
  w: number,
  h: number,
  rng: () => number,
  count: number,
  color: string,
  minR: number,
  maxR: number,
): string {
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = rng() * w;
    const y = h * (0.15 + rng() * 0.7);
    const r = minR + rng() * (maxR - minR);
    out.push(
      `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(r)}" fill="${color}" opacity="${fmt(0.05 + rng() * 0.16)}"/>`,
    );
  }
  return out.join('');
}

function skyline(
  w: number,
  baseY: number,
  rng: () => number,
  options: {
    minH: number;
    maxH: number;
    width: [number, number];
    fill: string;
    fillOpacity?: number;
    windowColor?: string;
    windowDensity?: number;
    outline?: string;
  },
): string {
  const parts: string[] = [];
  let x = -20;
  while (x < w + 20) {
    const bw = options.width[0] + rng() * (options.width[1] - options.width[0]);
    const bh = options.minH + rng() * (options.maxH - options.minH);
    const top = baseY - bh;
    parts.push(
      `<rect x="${fmt(x)}" y="${fmt(top)}" width="${fmt(bw)}" height="${fmt(bh + 4)}" fill="${options.fill}" opacity="${fmt(options.fillOpacity ?? 1)}"${options.outline ? ` stroke="${options.outline}" stroke-width="1.2"` : ''}/>`,
    );
    if (options.windowColor && rng() < 0.9) {
      const cols = Math.max(2, Math.floor(bw / 13));
      const rows = Math.max(2, Math.floor(bh / 16));
      const winW = Math.max(2.5, bw / cols - 5);
      const winH = 4 + rng() * 2;
      const density = options.windowDensity ?? 0.35;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          if (rng() > density) continue;
          const wx = x + 5 + c * (bw / cols);
          const wy = top + 8 + r * 13;
          if (wy + winH > baseY - 2) continue;
          parts.push(
            `<rect x="${fmt(wx)}" y="${fmt(wy)}" width="${fmt(winW)}" height="${fmt(winH)}" fill="${options.windowColor}" opacity="${fmt(0.35 + rng() * 0.55)}"/>`,
          );
        }
      }
    }
    // rooftop antenna occasionally
    if (rng() < 0.3) {
      const ax = x + bw * (0.25 + rng() * 0.5);
      parts.push(
        `<line x1="${fmt(ax)}" y1="${fmt(top)}" x2="${fmt(ax)}" y2="${fmt(top - 12 - rng() * 18)}" stroke="${options.fill}" stroke-width="2" opacity="${fmt(options.fillOpacity ?? 1)}"/>`,
      );
    }
    x += bw + 2 + rng() * 10;
  }
  return `<g>${parts.join('')}</g>`;
}

let cachedFontOptions: ResvgRenderOptions['font'] | null = null;

function resolveFontOptions(): ResvgRenderOptions['font'] {
  if (cachedFontOptions) return cachedFontOptions;
  const candidates = [
    '/System/Library/Fonts/STHeiti Medium.ttc',
    '/System/Library/Fonts/STHeiti Light.ttc',
    '/System/Library/Fonts/Hiragino Sans GB.ttc',
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
    '/System/Library/Fonts/PingFang.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  ];
  const found = candidates.filter((file) => existsSync(file));
  if (found.length > 0) {
    cachedFontOptions = {
      loadSystemFonts: false,
      fontFiles: found,
      defaultFontFamily: 'STHeiti',
      sansSerifFamily: 'STHeiti',
    };
  } else {
    cachedFontOptions = {
      loadSystemFonts: true,
      defaultFontFamily: 'sans-serif',
    };
  }
  return cachedFontOptions;
}

export function rasterizeSvg(svg: string): Buffer {
  const options: ResvgRenderOptions = {
    font: resolveFontOptions(),
    fitTo: { mode: 'original' },
    logLevel: 'error',
  };
  try {
    return new Resvg(svg, options).render().asPng();
  } catch {
    return new Resvg(svg, {
      font: { loadSystemFonts: true },
      fitTo: { mode: 'original' },
      logLevel: 'error',
    })
      .render()
      .asPng();
  }
}

/* -------------------------------------------------------------------------- */
/* Environment illustration builders                                           */
/* -------------------------------------------------------------------------- */

function envCyber(t: StyleTheme, w: number, h: number, rng: () => number, horizon: number): string {
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.22)}" cy="${fmt(horizon)}" rx="${fmt(w * 0.78)}" ry="${fmt(h * 0.36)}" fill="url(#glowB)"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.82)}" cy="${fmt(h * 0.2)}" rx="${fmt(w * 0.62)}" ry="${fmt(h * 0.3)}" fill="url(#glowA)"/>`);
  // distant mega-structures
  parts.push(
    skyline(w, horizon + 4, rng, {
      minH: h * 0.22,
      maxH: h * 0.5,
      width: [34, 74],
      fill: '#0B1533',
      fillOpacity: 0.85,
      windowColor: t.accent,
      windowDensity: 0.18,
    }),
  );
  // holographic ring in sky
  const ringX = w * (0.25 + rng() * 0.5);
  const ringY = horizon - h * (0.3 + rng() * 0.15);
  const ringR = Math.min(w, h) * 0.18;
  parts.push(
    `<g opacity="0.55"><ellipse cx="${fmt(ringX)}" cy="${fmt(ringY)}" rx="${fmt(ringR)}" ry="${fmt(ringR * 0.22)}" fill="none" stroke="${t.accent3}" stroke-width="2"/><ellipse cx="${fmt(ringX)}" cy="${fmt(ringY)}" rx="${fmt(ringR * 0.7)}" ry="${fmt(ringR * 0.15)}" fill="none" stroke="${t.accent}" stroke-width="1.2" stroke-dasharray="8 6"/></g>`,
  );
  // mid skyline
  parts.push(
    skyline(w, horizon + 16, rng, {
      minH: h * 0.2,
      maxH: h * 0.46,
      width: [46, 110],
      fill: '#060B1E',
      windowColor: '#7DF9FF',
      windowDensity: 0.28,
    }),
  );
  // neon signs on buildings
  const signs = ['霓虹', '记忆', '24H', '修复', '契约', '夜', '回声', 'CAFE'];
  const signCount = 4;
  for (let i = 0; i < signCount; i += 1) {
    const sx = w * (0.08 + rng() * 0.8);
    const sy = horizon - h * (0.12 + rng() * 0.22);
    const vertical = rng() > 0.4;
    const label = pick(rng, signs);
    const color = rng() > 0.5 ? t.accent : t.accent2;
    const fs = 14 + rng() * 10;
    if (vertical) {
      const chars = [...label].slice(0, 3);
      const bw = fs + 12;
      const bh = chars.length * (fs + 4) + 14;
      parts.push(
        `<g opacity="0.9"><rect x="${fmt(sx)}" y="${fmt(sy)}" width="${fmt(bw)}" height="${fmt(bh)}" rx="4" fill="#05070F" stroke="${color}" stroke-width="1.6"/><rect x="${fmt(sx + 4)}" y="${fmt(sy + 4)}" width="${fmt(bw - 8)}" height="${fmt(bh - 8)}" rx="2" fill="${color}" opacity="0.14"/>${chars.map((ch, idx) => `<text x="${fmt(sx + bw / 2)}" y="${fmt(sy + 14 + fs + idx * (fs + 4))}" text-anchor="middle" font-size="${fmt(fs)}" font-weight="700" fill="${color}" filter="url(#softGlow)">${esc(ch)}</text>`).join('')}</g>`,
      );
    } else {
      const bw = Math.max(42, label.length * fs * 0.9 + 16);
      parts.push(
        `<g opacity="0.9"><rect x="${fmt(sx)}" y="${fmt(sy)}" width="${fmt(bw)}" height="${fmt(fs + 14)}" rx="4" fill="#05070F" stroke="${color}" stroke-width="1.6"/><text x="${fmt(sx + bw / 2)}" y="${fmt(sy + fs + 4)}" text-anchor="middle" font-size="${fmt(fs)}" font-weight="700" fill="${color}" filter="url(#softGlow)">${esc(label)}</text></g>`,
      );
    }
  }
  // wet street
  parts.push(`<rect x="0" y="${fmt(horizon + 16)}" width="${w}" height="${fmt(h - horizon - 16)}" fill="url(#floorGrad)"/>`);
  for (let i = 0; i < 16; i += 1) {
    const y = horizon + 26 + rng() * (h - horizon - 40);
    const lw = w * (0.12 + rng() * 0.45);
    const lx = w * rng() - lw / 2;
    const color = rng() > 0.5 ? t.accent : t.accent2;
    parts.push(
      `<rect x="${fmt(lx)}" y="${fmt(y)}" width="${fmt(lw)}" height="${fmt(1 + rng() * 2.5)}" fill="${color}" opacity="${fmt(0.12 + rng() * 0.3)}"/>`,
    );
  }
  // horizontal neon accent line
  parts.push(`<rect x="0" y="${fmt(horizon + 14)}" width="${w}" height="2" fill="url(#neonFade)" opacity="0.7"/>`);
  parts.push(rainLines(w, h, rng, 70, t.accent, 0.28));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#scanlines)" opacity="0.25"/>`);
  return parts.join('');
}

function envUrban(t: StyleTheme, w: number, h: number, rng: () => number, horizon: number): string {
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  // dusk horizon glow
  parts.push(`<ellipse cx="${fmt(w * 0.62)}" cy="${fmt(horizon)}" rx="${fmt(w * 0.85)}" ry="${fmt(h * 0.42)}" fill="url(#glowA)"/>`);
  parts.push(`<rect x="0" y="${fmt(horizon - h * 0.24)}" width="${w}" height="${fmt(h * 0.34)}" fill="url(#skyWarm)" opacity="0.65"/>`);
  // far haze skyline
  parts.push(
    skyline(w, horizon, rng, {
      minH: h * 0.14,
      maxH: h * 0.34,
      width: [48, 110],
      fill: '#24435A',
      fillOpacity: 0.55,
    }),
  );
  // near buildings
  parts.push(
    skyline(w, horizon + 24, rng, {
      minH: h * 0.18,
      maxH: h * 0.44,
      width: [60, 130],
      fill: '#0B1B2A',
      windowColor: '#FBD38D',
      windowDensity: 0.22,
    }),
  );
  // street level
  parts.push(`<rect x="0" y="${fmt(horizon + 24)}" width="${w}" height="${fmt(h - horizon - 24)}" fill="url(#floorGrad)"/>`);
  // street lamps + bokeh
  for (let i = 0; i < 3; i += 1) {
    const lx = w * (0.15 + i * 0.33 + rng() * 0.06);
    const ly = horizon - h * (0.03 + rng() * 0.05);
    parts.push(
      `<line x1="${fmt(lx)}" y1="${fmt(horizon + 26)}" x2="${fmt(lx)}" y2="${fmt(ly)}" stroke="#0A1622" stroke-width="${fmt(3)}"/><circle cx="${fmt(lx)}" cy="${fmt(ly)}" r="${fmt(Math.min(w, h) * 0.11)}" fill="url(#glowA)" opacity="0.75"/><circle cx="${fmt(lx)}" cy="${fmt(ly)}" r="${fmt(4.2)}" fill="#FFF1D6"/>`,
    );
  }
  parts.push(bokehCircles(w, h, rng, 18, t.accent2, 4, 22));
  // road reflections
  for (let i = 0; i < 9; i += 1) {
    const y = horizon + 40 + rng() * (h - horizon - 50);
    parts.push(
      `<rect x="${fmt(w * (0.1 + rng() * 0.7))}" y="${fmt(y)}" width="${fmt(w * (0.08 + rng() * 0.22))}" height="2" fill="${t.accent}" opacity="${fmt(0.08 + rng() * 0.16)}"/>`,
    );
  }
  parts.push(`<rect width="${w}" height="${h}" fill="url(#vignetteInv)"/>`);
  return parts.join('');
}

function envAnime(t: StyleTheme, w: number, h: number, rng: () => number, horizon: number): string {
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  // big moon
  const mx = w * (0.68 + rng() * 0.1);
  const my = h * (0.2 + rng() * 0.06);
  const mr = Math.min(w, h) * 0.15;
  parts.push(`<circle cx="${fmt(mx)}" cy="${fmt(my)}" r="${fmt(mr * 1.9)}" fill="url(#glowA)"/>`);
  parts.push(`<circle cx="${fmt(mx)}" cy="${fmt(my)}" r="${fmt(mr)}" fill="#FFF7D6"/>`);
  parts.push(`<circle cx="${fmt(mx - mr * 0.25)}" cy="${fmt(my - mr * 0.15)}" r="${fmt(mr * 0.24)}" fill="#FDE9B0" opacity="0.6"/>`);
  parts.push(`<circle cx="${fmt(mx + mr * 0.3)}" cy="${fmt(my + mr * 0.22)}" r="${fmt(mr * 0.16)}" fill="#FDE9B0" opacity="0.5"/>`);
  // stars
  for (let i = 0; i < 30; i += 1) {
    const sx = rng() * w;
    const sy = rng() * h * 0.5;
    const sr = 0.8 + rng() * 1.8;
    if (rng() > 0.5) {
      parts.push(
        `<path d="M ${fmt(sx)} ${fmt(sy - sr * 3)} L ${fmt(sx + sr)} ${fmt(sy)} L ${fmt(sx)} ${fmt(sy + sr * 3)} L ${fmt(sx - sr)} ${fmt(sy)} Z" fill="#FFF7D6" opacity="${fmt(0.4 + rng() * 0.55)}"/>`,
      );
    } else {
      parts.push(`<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="${fmt(sr)}" fill="#FFF7D6" opacity="${fmt(0.35 + rng() * 0.5)}"/>`);
    }
  }
  // stylized clouds (cel-shaded)
  for (let i = 0; i < 5; i += 1) {
    const cx = rng() * w;
    const cy = h * (0.28 + rng() * 0.24);
    const cw = w * (0.25 + rng() * 0.3);
    const chh = cw * 0.16;
    const fill = i % 2 === 0 ? '#F9A8D4' : '#A78BFA';
    parts.push(
      `<g opacity="0.75"><ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(cw / 2)}" ry="${fmt(chh)}" fill="${fill}"/><ellipse cx="${fmt(cx + cw * 0.18)}" cy="${fmt(cy - chh * 0.65)}" rx="${fmt(cw * 0.28)}" ry="${fmt(chh * 0.85)}" fill="${fill}"/><ellipse cx="${fmt(cx - cw * 0.2)}" cy="${fmt(cy - chh * 0.4)}" rx="${fmt(cw * 0.22)}" ry="${fmt(chh * 0.7)}" fill="${fill}"/><ellipse cx="${fmt(cx + cw * 0.05)}" cy="${fmt(cy + chh * 0.38)}" rx="${fmt(cw * 0.42)}" ry="${fmt(chh * 0.5)}" fill="#FDBA74" opacity="0.55"/></g>`,
    );
  }
  // skyline crisp outlines
  parts.push(
    skyline(w, horizon + 10, rng, {
      minH: h * 0.12,
      maxH: h * 0.34,
      width: [36, 82],
      fill: '#2A1F63',
      fillOpacity: 0.94,
      windowColor: '#FDE68A',
      windowDensity: 0.25,
      outline: '#4C3BA8',
    }),
  );
  parts.push(`<rect x="0" y="${fmt(horizon + 10)}" width="${w}" height="${fmt(h - horizon - 10)}" fill="#1C144A"/>`);
  // highlight road strip
  parts.push(`<rect x="0" y="${fmt(horizon + 10)}" width="${w}" height="4" fill="${t.accent}" opacity="0.55"/>`);
  for (let i = 0; i < 10; i += 1) {
    const lx = (i / 10) * w + rng() * 20;
    const ly = horizon + 30 + (i % 3) * (h * 0.1);
    parts.push(
      `<rect x="${fmt(lx)}" y="${fmt(ly)}" width="${fmt(w * 0.06)}" height="${fmt(h * 0.012)}" rx="3" fill="${t.accent3}" opacity="0.45"/>`,
    );
  }
  // diagonal light rays
  parts.push(
    `<polygon points="${fmt(w * 0.1)},0 ${fmt(w * 0.28)},0 ${fmt(w * 0.65)},${fmt(h)} ${fmt(w * 0.4)},${fmt(h)}" fill="#FFFFFF" opacity="0.06"/>`,
  );
  return parts.join('');
}

function envInk(t: StyleTheme, w: number, h: number, rng: () => number, horizon: number): string {
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  // faint wash sun
  parts.push(`<circle cx="${fmt(w * 0.72)}" cy="${fmt(h * 0.24)}" r="${fmt(Math.min(w, h) * 0.14)}" fill="${t.accent}" opacity="0.16"/>`);
  // ink wash mountains (layered bezier silhouettes)
  const layers = [
    { y: horizon - h * 0.16, fill: '#6B645A', op: 0.2, amp: 0.16 },
    { y: horizon - h * 0.05, fill: '#4A443C', op: 0.3, amp: 0.12 },
    { y: horizon + h * 0.05, fill: '#2C2823', op: 0.42, amp: 0.1 },
  ];
  for (const layer of layers) {
    let d = `M 0 ${fmt(h)} L 0 ${fmt(layer.y)}`;
    const steps = 6;
    let prevX = 0;
    let prevY = layer.y;
    for (let i = 1; i <= steps; i += 1) {
      const x = (i / steps) * w;
      const y = layer.y - h * (rng() * 0.08 + (i % 2 === 0 ? layer.amp : 0.02));
      const cpX = (prevX + x) / 2;
      const cpY = Math.min(prevY, y) - h * (0.02 + rng() * 0.05);
      d += ` Q ${fmt(cpX)} ${fmt(cpY)} ${fmt(x)} ${fmt(y)}`;
      prevX = x;
      prevY = y;
    }
    d += ` L ${w} ${h} Z`;
    parts.push(`<path d="${d}" fill="${layer.fill}" opacity="${layer.op}"/>`);
  }
  // mist bands
  for (let i = 0; i < 4; i += 1) {
    const my = horizon - h * 0.04 + i * h * 0.055;
    parts.push(
      `<ellipse cx="${fmt(w * (0.2 + rng() * 0.6))}" cy="${fmt(my)}" rx="${fmt(w * (0.35 + rng() * 0.25))}" ry="${fmt(h * 0.018)}" fill="#F6F0E4" opacity="${fmt(0.35 + rng() * 0.25)}"/>`,
    );
  }
  // bamboo on side
  const bx = w * (rng() > 0.5 ? 0.08 : 0.9);
  const dir = bx < w * 0.5 ? 1 : -1;
  parts.push(
    `<g stroke="#2C2823" stroke-linecap="round" opacity="0.72"><line x1="${fmt(bx)}" y1="${fmt(h)}" x2="${fmt(bx + dir * 26)}" y2="${fmt(h * 0.24)}" stroke-width="5"/><line x1="${fmt(bx + dir * 10)}" y1="${fmt(h * 0.62)}" x2="${fmt(bx + dir * 80)}" y2="${fmt(h * 0.52)}" stroke-width="2.4"/><line x1="${fmt(bx + dir * 18)}" y1="${fmt(h * 0.42)}" x2="${fmt(bx + dir * 92)}" y2="${fmt(h * 0.38)}" stroke-width="2.2"/></g>`,
  );
  for (let i = 0; i < 6; i += 1) {
    const ly = h * (0.3 + i * 0.07);
    const lx = bx + dir * (30 + rng() * 35);
    parts.push(
      `<path d="M ${fmt(lx)} ${fmt(ly)} Q ${fmt(lx + dir * 26)} ${fmt(ly - 10)} ${fmt(lx + dir * 46)} ${fmt(ly - 4)} Q ${fmt(lx + dir * 24)} ${fmt(ly + 4)} ${fmt(lx)} ${fmt(ly)} Z" fill="#2C2823" opacity="0.68"/>`,
    );
  }
  // flying birds
  for (let i = 0; i < 5; i += 1) {
    const bx2 = w * (0.2 + rng() * 0.55);
    const by2 = h * (0.14 + rng() * 0.18);
    const s = 9 + rng() * 7;
    parts.push(
      `<path d="M ${fmt(bx2 - s)} ${fmt(by2)} Q ${fmt(bx2 - s * 0.4)} ${fmt(by2 - s * 0.6)} ${fmt(bx2)} ${fmt(by2)} Q ${fmt(bx2 + s * 0.4)} ${fmt(by2 - s * 0.6)} ${fmt(bx2 + s)} ${fmt(by2)}" fill="none" stroke="#292524" stroke-width="1.6" opacity="0.65"/>`,
    );
  }
  // red seal stamp
  const sealX = w * 0.82;
  const sealY = h * 0.68;
  const sealSize = Math.max(30, Math.min(w, h) * 0.075);
  parts.push(
    `<g><rect x="${fmt(sealX)}" y="${fmt(sealY)}" width="${fmt(sealSize)}" height="${fmt(sealSize)}" rx="4" fill="${t.accent}" opacity="0.9"/><text x="${fmt(sealX + sealSize / 2)}" y="${fmt(sealY + sealSize * 0.7)}" text-anchor="middle" font-size="${fmt(sealSize * 0.58)}" font-weight="700" fill="#F6F0E4">剧</text></g>`,
  );
  // ground ink wash
  parts.push(`<rect x="0" y="${fmt(horizon + h * 0.13)}" width="${w}" height="${fmt(h - horizon - h * 0.13)}" fill="#1C1917" opacity="0.14"/>`);
  // ink splatter dots
  for (let i = 0; i < 14; i += 1) {
    const sx = rng() * w;
    const sy = h * (0.66 + rng() * 0.3);
    parts.push(`<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="${fmt(0.8 + rng() * 2.6)}" fill="#1C1917" opacity="${fmt(0.15 + rng() * 0.3)}"/>`);
  }
  return parts.join('');
}

function envRetro(t: StyleTheme, w: number, h: number, rng: () => number, horizon: number): string {
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.3)}" cy="${fmt(h * 0.3)}" rx="${fmt(w * 0.65)}" ry="${fmt(h * 0.36)}" fill="url(#glowC)" opacity="0.6"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.8)}" cy="${fmt(horizon)}" rx="${fmt(w * 0.6)}" ry="${fmt(h * 0.3)}" fill="url(#glowA)" opacity="0.55"/>`);
  // tenement buildings
  parts.push(
    skyline(w, horizon + 8, rng, {
      minH: h * 0.24,
      maxH: h * 0.52,
      width: [56, 120],
      fill: '#1A090B',
      windowColor: '#FCD34D',
      windowDensity: 0.32,
    }),
  );
  // vertical neon signboards (Hong Kong style)
  const signs = ['夜', '夢', '情', '酒', '問', '緣', '茶', '戲'];
  for (let i = 0; i < 4; i += 1) {
    const sx = w * (0.06 + i * 0.24 + rng() * 0.08);
    const sy = horizon - h * (0.16 + rng() * 0.2);
    const fs = 15 + rng() * 5;
    const color = i % 2 === 0 ? t.accent : t.accent2;
    const ch = pick(rng, signs);
    parts.push(
      `<g><rect x="${fmt(sx)}" y="${fmt(sy)}" width="${fmt(fs + 12)}" height="${fmt(fs + 22)}" rx="3" fill="#200A0B" stroke="${color}" stroke-width="1.8"/><text x="${fmt(sx + (fs + 12) / 2)}" y="${fmt(sy + fs + 7)}" text-anchor="middle" font-size="${fmt(fs)}" font-weight="700" fill="${color}" filter="url(#softGlow)">${ch}</text></g>`,
    );
  }
  // street and halation
  parts.push(`<rect x="0" y="${fmt(horizon + 8)}" width="${w}" height="${fmt(h - horizon - 8)}" fill="url(#floorGrad)"/>`);
  for (let i = 0; i < 3; i += 1) {
    const lx = w * (0.15 + i * 0.35 + rng() * 0.08);
    const ly = horizon - h * (0.04 + rng() * 0.08);
    parts.push(
      `<circle cx="${fmt(lx)}" cy="${fmt(ly)}" r="${fmt(Math.min(w, h) * 0.16)}" fill="url(#glowA)" opacity="0.75"/><circle cx="${fmt(lx)}" cy="${fmt(ly)}" r="${fmt(5)}" fill="#FFF5D6"/>`,
    );
  }
  // steam clouds
  parts.push(bokehCircles(w, h, rng, 16, '#FCD9B6', 8, 34));
  // film light leaks
  parts.push(
    `<polygon points="0,0 ${fmt(w * 0.25)},0 ${fmt(w * 0.05)},${fmt(h * 0.5)} 0,${fmt(h * 0.4)}" fill="${t.accent3}" opacity="0.16"/><polygon points="${w},${fmt(h)} ${w},${fmt(h * 0.62)} ${fmt(w * 0.85)},${h}" fill="${t.accent}" opacity="0.14"/>`,
  );
  parts.push(rainLines(w, h, rng, 26, '#FFE4B5', 0.12));
  return parts.join('');
}

function envFantasy(t: StyleTheme, w: number, h: number, rng: () => number, horizon: number): string {
  const parts: string[] = [];
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  // arcane moon
  const mx = w * (0.68 + rng() * 0.08);
  const my = h * 0.23;
  const mr = Math.min(w, h) * 0.13;
  parts.push(`<circle cx="${fmt(mx)}" cy="${fmt(my)}" r="${fmt(mr * 2.2)}" fill="url(#glowB)" opacity="0.8"/>`);
  parts.push(`<circle cx="${fmt(mx)}" cy="${fmt(my)}" r="${fmt(mr)}" fill="#D8D4F5" opacity="0.9"/>`);
  parts.push(`<circle cx="${fmt(mx - mr * 0.15)}" cy="${fmt(my - mr * 0.08)}" r="${fmt(mr * 0.86)}" fill="#B7B2E8" opacity="0.25"/>`);
  // god rays
  for (let i = 0; i < 5; i += 1) {
    const x1 = mx + mr * (rng() - 0.5);
    const spread = w * 0.16;
    parts.push(
      `<polygon points="${fmt(x1 - 6)},${fmt(my)} ${fmt(x1 + 6)},${fmt(my)} ${fmt(x1 + spread * (rng() * 0.8 + 0.2))},${fmt(h)} ${fmt(x1 - spread * (rng() * 0.5 + 0.1))},${fmt(h)}" fill="${t.accent3}" opacity="0.05"/>`,
    );
  }
  // distant mountains / cliffs
  let d = `M 0 ${fmt(h)} L 0 ${fmt(horizon - h * 0.04)}`;
  for (let i = 1; i <= 6; i += 1) {
    const x = (i / 6) * w;
    const y = horizon - h * (0.04 + (i % 2 === 0 ? 0.12 : 0.03) + rng() * 0.05);
    d += ` L ${fmt(x)} ${fmt(y)}`;
  }
  d += ` L ${w} ${fmt(h)} Z`;
  parts.push(`<path d="${d}" fill="#0E1424" opacity="0.9"/>`);
  // gothic castle silhouette
  const castleX = w * (0.25 + rng() * 0.5);
  const castleY = horizon - h * 0.02;
  const castleW = w * 0.42;
  const castleH = h * 0.32;
  parts.push(
    `<g fill="#060911"><rect x="${fmt(castleX - castleW / 2)}" y="${fmt(castleY - castleH * 0.55)}" width="${fmt(castleW)}" height="${fmt(castleH * 0.57)}"/><rect x="${fmt(castleX - castleW * 0.62)}" y="${fmt(castleY - castleH * 0.92)}" width="${fmt(castleW * 0.16)}" height="${fmt(castleH * 1.05)}"/><polygon points="${fmt(castleX - castleW * 0.62)},${fmt(castleY - castleH * 0.92)} ${fmt(castleX - castleW * 0.54)},${fmt(castleY - castleH * 1.14)} ${fmt(castleX - castleW * 0.46)},${fmt(castleY - castleH * 0.92)}"/><rect x="${fmt(castleX + castleW * 0.46)}" y="${fmt(castleY - castleH * 0.86)}" width="${fmt(castleW * 0.14)}" height="${fmt(castleH * 1.0)}"/><polygon points="${fmt(castleX + castleW * 0.46)},${fmt(castleY - castleH * 0.86)} ${fmt(castleX + castleW * 0.53)},${fmt(castleY - castleH * 1.08)} ${fmt(castleX + castleW * 0.6)},${fmt(castleY - castleH * 0.86)}"/><rect x="${fmt(castleX - castleW * 0.08)}" y="${fmt(castleY - castleH * 0.85)}" width="${fmt(castleW * 0.16)}" height="${fmt(castleH * 0.87)}"/><polygon points="${fmt(castleX - castleW * 0.08)},${fmt(castleY - castleH * 0.85)} ${fmt(castleX)},${fmt(castleY - castleH * 1.1)} ${fmt(castleX + castleW * 0.08)},${fmt(castleY - castleH * 0.85)}"/></g>`,
  );
  // glowing windows
  for (let i = 0; i < 12; i += 1) {
    const wx = castleX - castleW * 0.4 + rng() * castleW * 0.8;
    const wy = castleY - castleH * 0.45 + rng() * castleH * 0.35;
    parts.push(`<rect x="${fmt(wx)}" y="${fmt(wy)}" width="3" height="6" fill="${t.accent}" opacity="${fmt(0.4 + rng() * 0.5)}"/>`);
  }
  // terrain foreground
  parts.push(`<rect x="0" y="${fmt(horizon + h * 0.03)}" width="${w}" height="${fmt(h - horizon)}" fill="url(#floorGrad)"/>`);
  // rune circle on ground
  const rx = w * 0.5;
  const ry = horizon + h * 0.14;
  const rr = Math.min(w, h) * 0.22;
  parts.push(
    `<g opacity="0.55" stroke="${t.accent2}" fill="none"><ellipse cx="${fmt(rx)}" cy="${fmt(ry)}" rx="${fmt(rr)}" ry="${fmt(rr * 0.26)}" stroke-width="1.6"/><ellipse cx="${fmt(rx)}" cy="${fmt(ry)}" rx="${fmt(rr * 0.68)}" ry="${fmt(rr * 0.18)}" stroke-width="1" stroke-dasharray="10 7"/><ellipse cx="${fmt(rx)}" cy="${fmt(ry)}" rx="${fmt(rr * 1.35)}" ry="${fmt(rr * 0.35)}" stroke-width="1" stroke-dasharray="2 9"/></g>`,
  );
  // embers
  for (let i = 0; i < 34; i += 1) {
    const ex = rng() * w;
    const ey = h * (0.2 + rng() * 0.75);
    const er = 0.8 + rng() * 2.2;
    parts.push(
      `<circle cx="${fmt(ex)}" cy="${fmt(ey)}" r="${fmt(er)}" fill="${rng() > 0.35 ? t.accent : '#FDE68A'}" opacity="${fmt(0.25 + rng() * 0.6)}"/>`,
    );
  }
  // fog
  for (let i = 0; i < 3; i += 1) {
    parts.push(
      `<ellipse cx="${fmt(w * (0.2 + rng() * 0.6))}" cy="${fmt(horizon + h * 0.06 + i * h * 0.05)}" rx="${fmt(w * 0.55)}" ry="${fmt(h * 0.025)}" fill="#A5B4CB" opacity="0.07"/>`,
    );
  }
  return parts.join('');
}

function renderEnvironment(
  theme: StyleTheme,
  w: number,
  h: number,
  rng: () => number,
  horizon: number,
): string {
  switch (theme.kind) {
    case 'cyber':
      return envCyber(theme, w, h, rng, horizon);
    case 'urban':
      return envUrban(theme, w, h, rng, horizon);
    case 'anime':
      return envAnime(theme, w, h, rng, horizon);
    case 'ink':
      return envInk(theme, w, h, rng, horizon);
    case 'retro':
      return envRetro(theme, w, h, rng, horizon);
    case 'fantasy':
      return envFantasy(theme, w, h, rng, horizon);
  }
}

/* -------------------------------------------------------------------------- */
/* Subject silhouettes                                                         */
/* -------------------------------------------------------------------------- */

interface FigureOptions {
  rimSide?: 'left' | 'right';
  coat?: boolean;
  umbrella?: boolean;
  glowRim?: boolean;
  detailOpacity?: number;
}

function standingFigureSvg(
  cx: number,
  groundY: number,
  height: number,
  theme: StyleTheme,
  opts: FigureOptions = {},
): string {
  const rimSide = opts.rimSide ?? 'left';
  const h = height;
  const headR = h * 0.078;
  const headCy = groundY - h + headR * 1.05;
  const shoulderY = headCy + headR * 1.55;
  const shoulderHalf = h * 0.15;
  const coatBottomY = groundY - h * 0.14;
  const coatHalf = h * (opts.coat === false ? 0.17 : 0.21);
  const hipHalf = h * 0.14;
  const parts: string[] = [];
  const fill = theme.subject;
  const rim = theme.rim;

  // legs
  parts.push(
    `<path d="M ${fmt(cx - hipHalf * 0.72)} ${fmt(coatBottomY - 4)} L ${fmt(cx - hipHalf * 0.92)} ${fmt(groundY)} L ${fmt(cx - hipHalf * 0.32)} ${fmt(groundY)} L ${fmt(cx - hipHalf * 0.1)} ${fmt(coatBottomY)} Z" fill="${fill}"/>`,
  );
  parts.push(
    `<path d="M ${fmt(cx + hipHalf * 0.72)} ${fmt(coatBottomY - 4)} L ${fmt(cx + hipHalf * 0.92)} ${fmt(groundY)} L ${fmt(cx + hipHalf * 0.32)} ${fmt(groundY)} L ${fmt(cx + hipHalf * 0.1)} ${fmt(coatBottomY)} Z" fill="${fill}"/>`,
  );
  // torso / coat
  parts.push(
    `<path d="M ${fmt(cx - shoulderHalf)} ${fmt(shoulderY)} C ${fmt(cx - shoulderHalf * 1.05)} ${fmt(shoulderY + h * 0.14)} ${fmt(cx - coatHalf)} ${fmt(coatBottomY - h * 0.12)} ${fmt(cx - coatHalf)} ${fmt(coatBottomY)} L ${fmt(cx + coatHalf)} ${fmt(coatBottomY)} C ${fmt(cx + coatHalf)} ${fmt(coatBottomY - h * 0.12)} ${fmt(cx + shoulderHalf * 1.05)} ${fmt(shoulderY + h * 0.14)} ${fmt(cx + shoulderHalf)} ${fmt(shoulderY)} Z" fill="${fill}"/>`,
  );
  // neck
  parts.push(
    `<rect x="${fmt(cx - h * 0.032)}" y="${fmt(shoulderY - h * 0.045)}" width="${fmt(h * 0.064)}" height="${fmt(h * 0.055)}" fill="${fill}"/>`,
  );
  // head
  parts.push(`<ellipse cx="${fmt(cx)}" cy="${fmt(headCy)}" rx="${fmt(headR * 0.86)}" ry="${fmt(headR)}" fill="${fill}"/>`);
  // hair shape accent
  parts.push(
    `<path d="M ${fmt(cx - headR * 0.9)} ${fmt(headCy - headR * 0.2)} C ${fmt(cx - headR * 0.85)} ${fmt(headCy - headR * 1.35)} ${fmt(cx + headR * 0.85)} ${fmt(headCy - headR * 1.35)} ${fmt(cx + headR * 0.9)} ${fmt(headCy - headR * 0.2)} C ${fmt(cx + headR * 0.4)} ${fmt(headCy - headR * 0.75)} ${fmt(cx - headR * 0.45)} ${fmt(headCy - headR * 0.7)} ${fmt(cx - headR * 0.9)} ${fmt(headCy - headR * 0.2)} Z" fill="${fill}"/>`,
  );

  // rim light stroke (on one side)
  const dir = rimSide === 'left' ? -1 : 1;
  const rimPath = `M ${fmt(cx + dir * shoulderHalf)} ${fmt(shoulderY + h * 0.01)} C ${fmt(cx + dir * shoulderHalf * 1.05)} ${fmt(shoulderY + h * 0.14)} ${fmt(cx + dir * coatHalf)} ${fmt(coatBottomY - h * 0.12)} ${fmt(cx + dir * coatHalf)} ${fmt(coatBottomY)}`;
  const headArc = rimSide === 'left'
    ? `M ${fmt(cx - headR * 0.86)} ${fmt(headCy - headR * 0.1)} A ${fmt(headR * 0.86)} ${fmt(headR)} 0 0 0 ${fmt(cx - headR * 0.4)} ${fmt(headCy + headR * 0.78)}`
    : `M ${fmt(cx + headR * 0.86)} ${fmt(headCy - headR * 0.1)} A ${fmt(headR * 0.86)} ${fmt(headR)} 0 0 1 ${fmt(cx + headR * 0.4)} ${fmt(headCy + headR * 0.78)}`;
  parts.push(
    `<path d="${rimPath}" fill="none" stroke="${rim}" stroke-width="${fmt(Math.max(2, h * 0.012))}" stroke-linecap="round" opacity="0.92"/>`,
  );
  parts.push(
    `<path d="${headArc}" fill="none" stroke="${rim}" stroke-width="${fmt(Math.max(1.8, h * 0.01))}" stroke-linecap="round" opacity="0.85"/>`,
  );
  if (opts.glowRim !== false) {
    parts.push(
      `<path d="${rimPath}" fill="none" stroke="${rim}" stroke-width="${fmt(Math.max(6, h * 0.035))}" stroke-linecap="round" opacity="0.16"/>`,
    );
  }
  // collar / coat seam subtle lines
  parts.push(
    `<path d="M ${fmt(cx)} ${fmt(shoulderY + h * 0.025)} L ${fmt(cx)} ${fmt(coatBottomY - h * 0.02)}" stroke="${theme.accent}" stroke-width="${fmt(Math.max(1, h * 0.005))}" opacity="0.25"/>`,
  );

  if (opts.umbrella) {
    const uy = headCy - headR * 2.5;
    const ur = h * 0.27;
    parts.push(
      `<g><path d="M ${fmt(cx - ur)} ${fmt(uy + ur * 0.22)} Q ${fmt(cx)} ${fmt(uy - ur * 0.55)} ${fmt(cx + ur)} ${fmt(uy + ur * 0.22)} Q ${fmt(cx + ur * 0.55)} ${fmt(uy + ur * 0.08)} ${fmt(cx)} ${fmt(uy + ur * 0.22)} Q ${fmt(cx - ur * 0.55)} ${fmt(uy + ur * 0.08)} ${fmt(cx - ur)} ${fmt(uy + ur * 0.22)} Z" fill="${fill}" stroke="${rim}" stroke-width="${fmt(Math.max(1.4, h * 0.008))}" opacity="0.96"/><line x1="${fmt(cx)}" y1="${fmt(uy + ur * 0.18)}" x2="${fmt(cx + h * 0.02)}" y2="${fmt(shoulderY + h * 0.08)}" stroke="${fill}" stroke-width="${fmt(Math.max(1.6, h * 0.01))}"/></g>`,
    );
  }
  return `<g>${parts.join('')}</g>`;
}

function bustFigureSvg(
  cx: number,
  baseY: number,
  height: number,
  theme: StyleTheme,
  opts: FigureOptions = {},
): string {
  const rimSide = opts.rimSide ?? 'left';
  const dir = rimSide === 'left' ? -1 : 1;
  const fill = theme.subject;
  const rim = theme.rim;
  const headCy = baseY - height * 0.64;
  const headRx = height * 0.145;
  const headRy = height * 0.185;
  const shoulderY = baseY - height * 0.32;
  const shoulderHalf = height * 0.36;
  const parts: string[] = [];
  // shoulders / torso
  parts.push(
    `<path d="M ${fmt(cx - shoulderHalf * 1.2)} ${fmt(baseY)} C ${fmt(cx - shoulderHalf)} ${fmt(shoulderY + height * 0.04)} ${fmt(cx - shoulderHalf * 0.42)} ${fmt(shoulderY - height * 0.02)} ${fmt(cx - headRx * 0.62)} ${fmt(shoulderY)} L ${fmt(cx + headRx * 0.62)} ${fmt(shoulderY)} C ${fmt(cx + headRx * 0.42)} ${fmt(shoulderY - height * 0.02)} ${fmt(cx + shoulderHalf)} ${fmt(shoulderY + height * 0.04)} ${fmt(cx + shoulderHalf * 1.2)} ${fmt(baseY)} Z" fill="${fill}"/>`,
  );
  // neck
  parts.push(
    `<path d="M ${fmt(cx - headRx * 0.48)} ${fmt(headCy + headRy * 0.55)} L ${fmt(cx - headRx * 0.58)} ${fmt(shoulderY)} L ${fmt(cx + headRx * 0.58)} ${fmt(shoulderY)} L ${fmt(cx + headRx * 0.48)} ${fmt(headCy + headRy * 0.55)} Z" fill="${fill}"/>`,
  );
  // head
  parts.push(`<ellipse cx="${fmt(cx)}" cy="${fmt(headCy)}" rx="${fmt(headRx)}" ry="${fmt(headRy)}" fill="${fill}"/>`);
  // hair / silhouette top
  parts.push(
    `<path d="M ${fmt(cx - headRx * 1.06)} ${fmt(headCy - headRy * 0.18)} C ${fmt(cx - headRx * 1.1)} ${fmt(headCy - headRy * 1.35)} ${fmt(cx + headRx * 1.02)} ${fmt(headCy - headRy * 1.4)} ${fmt(cx + headRx * 1.08)} ${fmt(headCy - headRy * 0.2)} C ${fmt(cx + headRx * 0.82)} ${fmt(headCy - headRy * 0.86)} ${fmt(cx + headRx * 0.2)} ${fmt(headCy - headRy * 1.02)} ${fmt(cx - headRx * 0.3)} ${fmt(headCy - headRy * 0.9)} C ${fmt(cx - headRx * 0.7)} ${fmt(headCy - headRy * 0.82)} ${fmt(cx - headRx * 0.95)} ${fmt(headCy - headRy * 0.55)} ${fmt(cx - headRx * 1.06)} ${fmt(headCy - headRy * 0.18)} Z" fill="${fill}"/>`,
  );
  // rim light: head arc + shoulder edge
  const headArc = rimSide === 'left'
    ? `M ${fmt(cx - headRx * 0.98)} ${fmt(headCy + headRy * 0.05)} C ${fmt(cx - headRx * 1.04)} ${fmt(headCy - headRy * 0.85)} ${fmt(cx - headRx * 0.42)} ${fmt(headCy - headRy * 1.06)} ${fmt(cx - headRx * 0.02)} ${fmt(headCy - headRy * 0.98)}`
    : `M ${fmt(cx + headRx * 0.98)} ${fmt(headCy + headRy * 0.05)} C ${fmt(cx + headRx * 1.04)} ${fmt(headCy - headRy * 0.85)} ${fmt(cx + headRx * 0.42)} ${fmt(headCy - headRy * 1.06)} ${fmt(cx + headRx * 0.02)} ${fmt(headCy - headRy * 0.98)}`;
  const shoulderPath = `M ${fmt(cx + dir * headRx * 0.62)} ${fmt(shoulderY)} C ${fmt(cx + dir * headRx * 1.6)} ${fmt(shoulderY - height * 0.015)} ${fmt(cx + dir * shoulderHalf * 0.82)} ${fmt(shoulderY + height * 0.035)} ${fmt(cx + dir * shoulderHalf * 1.12)} ${fmt(baseY)}`;
  parts.push(
    `<path d="${shoulderPath}" fill="none" stroke="${rim}" stroke-width="${fmt(Math.max(2.4, height * 0.009))}" stroke-linecap="round" opacity="0.9"/>`,
  );
  parts.push(
    `<path d="${headArc}" fill="none" stroke="${rim}" stroke-width="${fmt(Math.max(2.2, height * 0.008))}" stroke-linecap="round" opacity="0.9"/>`,
  );
  if (opts.glowRim !== false) {
    parts.push(
      `<path d="${shoulderPath}" fill="none" stroke="${rim}" stroke-width="${fmt(Math.max(10, height * 0.035))}" stroke-linecap="round" opacity="0.12"/>`,
    );
  }
  // hair highlight sweep
  parts.push(
    `<path d="M ${fmt(cx - headRx * 0.7)} ${fmt(headCy - headRy * 0.96)} Q ${fmt(cx + headRx * 0.1)} ${fmt(headCy - headRy * 1.22)} ${fmt(cx + headRx * 0.82)} ${fmt(headCy - headRy * 0.72)}" fill="none" stroke="${theme.accent2}" stroke-width="${fmt(Math.max(1.2, height * 0.005))}" opacity="0.4"/>`,
  );
  return `<g>${parts.join('')}</g>`;
}

function extremeCloseUpSvg(
  w: number,
  h: number,
  theme: StyleTheme,
  rng: () => number,
  frame: FrameTarget,
): string {
  const cx = w * 0.5;
  const cy = h * 0.43;
  const ew = w * 0.86;
  const eh = Math.min(h * 0.24, ew * 0.4);
  const irisR = eh * 0.94;
  const irisX = cx + w * (frame === 'end' ? -0.035 : 0.025) + (rng() - 0.5) * w * 0.04;
  const parts: string[] = [];
  const ink = theme.lightBase;
  const skin = ink ? '#E7DCC8' : theme.subjectSoft;
  const eyeFill = ink ? '#F6F0E4' : '#0B1424';
  // brow
  parts.push(
    `<path d="M ${fmt(cx - ew * 0.54)} ${fmt(cy - eh * 1.15)} Q ${fmt(cx)} ${fmt(cy - eh * 1.75)} ${fmt(cx + ew * 0.54)} ${fmt(cy - eh * 1.08)}" fill="none" stroke="${ink ? '#1C1917' : theme.subject}" stroke-width="${fmt(eh * 0.16)}" stroke-linecap="round" opacity="0.86"/>`,
  );
  // eye socket shadow
  parts.push(
    `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(ew * 0.62)}" ry="${fmt(eh * 1.5)}" fill="${theme.subject}" opacity="${ink ? 0.08 : 0.55}"/>`,
  );
  // almond eye path
  const eyePath = `M ${fmt(cx - ew / 2)} ${fmt(cy)} Q ${fmt(cx)} ${fmt(cy - eh * 1.45)} ${fmt(cx + ew / 2)} ${fmt(cy)} Q ${fmt(cx)} ${fmt(cy + eh * 1.2)} ${fmt(cx - ew / 2)} ${fmt(cy)} Z`;
  parts.push(`<clipPath id="eyeClip"><path d="${eyePath}"/></clipPath>`);
  parts.push(`<path d="${eyePath}" fill="${eyeFill}"/>`);
  // iris with clip
  parts.push(
    `<g clip-path="url(#eyeClip)"><circle cx="${fmt(irisX)}" cy="${fmt(cy - eh * 0.05)}" r="${fmt(irisR)}" fill="url(#glowA)"/><circle cx="${fmt(irisX)}" cy="${fmt(cy - eh * 0.05)}" r="${fmt(irisR * 0.98)}" fill="none" stroke="${theme.accent}" stroke-width="${fmt(irisR * 0.08)}" opacity="0.7"/><circle cx="${fmt(irisX)}" cy="${fmt(cy - eh * 0.05)}" r="${fmt(irisR * 0.44)}" fill="#05070D"/><circle cx="${fmt(irisX - irisR * 0.38)}" cy="${fmt(cy - eh * 0.42)}" r="${fmt(irisR * 0.2)}" fill="#FFFFFF" opacity="0.92"/><circle cx="${fmt(irisX + irisR * 0.3)}" cy="${fmt(cy + eh * 0.3)}" r="${fmt(irisR * 0.085)}" fill="${theme.accent2}" opacity="0.8"/>${ink ? `<path d="M ${fmt(cx - ew * 0.1)} ${fmt(cy - eh * 0.2)} q ${fmt(ew * 0.12)} ${fmt(-eh * 0.5)} ${fmt(ew * 0.26)} ${fmt(-eh * 0.15)}" fill="none" stroke="${theme.accent2}" stroke-width="${fmt(eh * 0.06)}" opacity="0.4"/>` : `<rect x="${fmt(cx - ew / 2)}" y="${fmt(cy - eh)}" width="${fmt(ew)}" height="${fmt(eh * 0.24)}" fill="#000" opacity="0.4"/>`}</g>`,
  );
  // upper eyelid + lashes
  parts.push(
    `<path d="M ${fmt(cx - ew * 0.53)} ${fmt(cy + eh * 0.02)} Q ${fmt(cx)} ${fmt(cy - eh * 1.62)} ${fmt(cx + ew * 0.53)} ${fmt(cy + eh * 0.02)}" fill="none" stroke="${ink ? '#1C1917' : theme.subject}" stroke-width="${fmt(eh * 0.16)}" stroke-linecap="round"/>`,
  );
  parts.push(
    `<path d="M ${fmt(cx - ew * 0.53)} ${fmt(cy + eh * 0.02)} Q ${fmt(cx)} ${fmt(cy - eh * 1.62)} ${fmt(cx + ew * 0.53)} ${fmt(cy + eh * 0.02)}" fill="none" stroke="${theme.rim}" stroke-width="${fmt(eh * 0.045)}" stroke-linecap="round" opacity="0.5"/>`,
  );
  // lower lid
  parts.push(
    `<path d="M ${fmt(cx - ew * 0.46)} ${fmt(cy + eh * 0.25)} Q ${fmt(cx)} ${fmt(cy + eh * 1.3)} ${fmt(cx + ew * 0.46)} ${fmt(cy + eh * 0.25)}" fill="none" stroke="${ink ? '#292524' : theme.muted}" stroke-width="${fmt(eh * 0.06)}" stroke-linecap="round" opacity="0.65"/>`,
  );
  // lashes
  for (let i = 0; i < 7; i += 1) {
    const t = 0.14 + i * 0.12;
    const lx = cx - ew / 2 + ew * t;
    const progress = 1 - Math.abs(t - 0.5) * 2;
    const ly = cy - eh * (0.65 + progress * 0.52);
    parts.push(
      `<line x1="${fmt(lx)}" y1="${fmt(ly)}" x2="${fmt(lx + w * 0.005)}" y2="${fmt(ly - eh * (0.28 + rng() * 0.16))}" stroke="${ink ? '#1C1917' : theme.subject}" stroke-width="${fmt(eh * 0.035)}" stroke-linecap="round"/>`,
    );
  }
  // skin contour lines
  parts.push(
    `<path d="M ${fmt(cx - ew * 0.7)} ${fmt(cy + eh * 1.55)} Q ${fmt(cx)} ${fmt(cy + eh * 2.1)} ${fmt(cx + ew * 0.7)} ${fmt(cy + eh * 1.5)}" fill="none" stroke="${ink ? '#78716C' : theme.muted}" stroke-width="1.4" opacity="0.3"/>`,
  );
  // mirrored glitch/neon reflection bar
  if (!ink) {
    parts.push(
      `<rect x="${fmt(cx - ew / 2)}" y="${fmt(cy - eh * 0.55)}" width="${fmt(ew)}" height="${fmt(eh * 0.1)}" fill="${theme.accent}" opacity="0.12"/>`,
    );
  }
  return parts.join('');
}

/* -------------------------------------------------------------------------- */
/* HUD overlay                                                                 */
/* -------------------------------------------------------------------------- */

function labelFor<T extends string>(
  options: readonly { value: T; label: string; labelEn: string }[],
  value: T,
): string {
  return options.find((item) => item.value === value)?.label ?? value;
}

function hudOverlay(
  theme: StyleTheme,
  w: number,
  h: number,
  lines: {
    topLeft: string;
    topRight: string;
    metaLeft: string;
    metaRight: string;
    speaker?: string;
    subtitleLines: string[];
    boundLine?: string;
  },
  scale: number,
): string {
  const s = scale;
  const margin = 22 * s;
  const hudColor = theme.lightBase ? '#1C1917' : '#F8FAFC';
  const parts: string[] = [];
  // scrims (always dark for legibility of HUD/subtitles)
  parts.push(`<rect x="0" y="0" width="${w}" height="${fmt(h * 0.17)}" fill="url(#topScrim)"/>`);
  parts.push(`<rect x="0" y="${fmt(h - h * 0.3)}" width="${w}" height="${fmt(h * 0.3)}" fill="url(#bottomScrim)"/>`);

  // rule-of-thirds composition guides (very subtle)
  const guideOpacity = theme.lightBase ? 0.1 : 0.07;
  parts.push(
    `<g stroke="#FFFFFF" stroke-width="1" opacity="${guideOpacity}"><line x1="${fmt(w / 3)}" y1="0" x2="${fmt(w / 3)}" y2="${h}"/><line x1="${fmt((w * 2) / 3)}" y1="0" x2="${fmt((w * 2) / 3)}" y2="${h}"/><line x1="0" y1="${fmt(h / 3)}" x2="${w}" y2="${fmt(h / 3)}"/><line x1="0" y1="${fmt((h * 2) / 3)}" x2="${w}" y2="${fmt((h * 2) / 3)}"/></g>`,
  );

  // corner viewfinder brackets
  const c = 16 * s;
  const len = 26 * s;
  const corners = [
    `M ${margin} ${margin + len} L ${margin} ${margin} L ${margin + len} ${margin}`,
    `M ${w - margin - len} ${margin} L ${w - margin} ${margin} L ${w - margin} ${margin + len}`,
    `M ${margin} ${h - margin - len} L ${margin} ${h - margin} L ${margin + len} ${h - margin}`,
    `M ${w - margin - len} ${h - margin} L ${w - margin} ${h - margin} L ${w - margin} ${h - margin - len}`,
  ];
  parts.push(
    `<g fill="none" stroke="${theme.accent}" stroke-width="${fmt(2 * s)}" opacity="0.72">${corners.map((d) => `<path d="${d}"/>`).join('')}</g>`,
  );

  // top-left: REC + 24FPS + style label
  const recY = margin + 8 * s;
  parts.push(
    `<g><circle cx="${fmt(margin + 22 * s)}" cy="${fmt(recY)}" r="${fmt(4.6 * s)}" fill="#EF4444"/>`,
    `<circle cx="${fmt(margin + 22 * s)}" cy="${fmt(recY)}" r="${fmt(8 * s)}" fill="#EF4444" opacity="0.22"/>`,
    `<text x="${fmt(margin + 36 * s)}" y="${fmt(recY + 4.2 * s)}" font-size="${fmt(12.5 * s)}" font-weight="700" letter-spacing="${fmt(1.1 * s)}" fill="#F8FAFC">REC · 24FPS</text>`,
    `<text x="${fmt(margin + 22 * s)}" y="${fmt(recY + 22 * s)}" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(1 * s)}" fill="#CBD5E1" opacity="0.85">${esc(lines.topLeft)}</text></g>`,
  );

  // top-right: style + frame tag pill
  const pillW = Math.min(w * 0.52, [...lines.topRight].length * 6.2 * s + 20 * s);
  const pillX = w - margin - pillW;
  const pillY = margin - 2 * s;
  parts.push(
    `<g><rect x="${fmt(pillX)}" y="${fmt(pillY)}" width="${fmt(pillW)}" height="${fmt(24 * s)}" rx="${fmt(12 * s)}" fill="#05070D" opacity="0.68" stroke="${theme.accent}" stroke-width="1" stroke-opacity="0.55"/>`,
    `<text x="${fmt(pillX + pillW / 2)}" y="${fmt(pillY + 15.6 * s)}" text-anchor="middle" font-size="${fmt(10.5 * s)}" font-weight="600" letter-spacing="${fmt(0.6 * s)}" fill="#E2E8F0">${esc(lines.topRight)}</text></g>`,
  );

  // bottom subtitle panel (ordered from bottom: meta row, anchors row, subtitle, speaker)
  const metaY = h - 20 * s;
  const boundY = h - 41 * s;
  const subBottom = h - 63 * s;
  const subLineHeight = 27 * s;
  const subLines = lines.subtitleLines.slice(0, 2);
  const subY = subBottom - Math.max(0, subLines.length - 1) * subLineHeight;
  const speakerY = subY - 24 * s;
  const barTop = speakerY - 16 * s;
  const barBottom = subY + Math.max(0, subLines.length - 1) * subLineHeight + 8 * s;
  // accent bar
  parts.push(
    `<rect x="${fmt(margin)}" y="${fmt(barTop)}" width="${fmt(3.5 * s)}" height="${fmt(barBottom - barTop)}" rx="${fmt(2 * s)}" fill="${theme.accent}"/>`,
  );
  if (lines.speaker) {
    parts.push(
      `<text x="${fmt(margin + 14 * s)}" y="${fmt(speakerY)}" font-size="${fmt(12 * s)}" font-weight="700" letter-spacing="${fmt(0.8 * s)}" fill="${theme.accent}">${esc(lines.speaker)}</text>`,
    );
  }
  parts.push(
    multilineText(subLines, margin + 14 * s, subY, subLineHeight, `font-size="${fmt(21 * s)}" font-weight="700" fill="#F8FAFC"`),
  );
  if (lines.boundLine) {
    parts.push(
      `<text x="${fmt(margin)}" y="${fmt(boundY)}" font-size="${fmt(9.5 * s)}" letter-spacing="${fmt(0.4 * s)}" fill="#CBD5E1" opacity="0.72">${esc(lines.boundLine)}</text>`,
    );
  }
  // bottom meta row
  parts.push(
    `<g><text x="${fmt(margin)}" y="${fmt(metaY)}" font-size="${fmt(10.5 * s)}" font-weight="600" letter-spacing="${fmt(0.8 * s)}" fill="#E2E8F0" opacity="0.92">${esc(lines.metaLeft)}</text>`,
    `<text x="${fmt(w - margin)}" y="${fmt(metaY)}" text-anchor="end" font-size="${fmt(10.5 * s)}" font-weight="600" letter-spacing="${fmt(0.8 * s)}" fill="#E2E8F0" opacity="0.92">${esc(lines.metaRight)}</text></g>`,
  );
  return parts.join('');
}

/* -------------------------------------------------------------------------- */
/* Shot frame renderer                                                         */
/* -------------------------------------------------------------------------- */

export function renderShotFrameSvg(input: RenderShotFrameInput): {
  svg: string;
  width: number;
  height: number;
} {
  const { project, shot, boundAssets, frame, scene } = input;
  const { width: w, height: h } = getFrameDimensions(project.aspectRatio);
  const theme = resolveTheme(project.visualStyle);
  const rng = seededRandom(hashString(`${project.id}:${shot.id}:${frame}:${shot.title}:${shot.shotSize}`));
  const scale = Math.min(w / 540, h / 540);
  const horizon = h * (shot.shotSize === 'EWS' ? 0.56 : 0.58);

  const characters = boundAssets.filter((asset) => asset.type === 'character');
  const props = boundAssets.filter((asset) => asset.type === 'prop');
  const sceneAssets = boundAssets.filter((asset) => asset.type === 'scene');
  const contextText = [
    shot.title,
    shot.visualPrompt,
    shot.dialogue,
    shot.emotion,
    ...boundAssets.map((asset) => asset.name),
    scene?.location ?? '',
  ].join(' ');
  const hasUmbrella = /伞|umbrella/i.test(contextText);

  const parts: string[] = [];
  parts.push(commonDefs(theme, w, h));

  const bgRng = seededRandom(hashString(`${project.id}:${shot.id}:${frame}:bg`) + hashString(project.visualStyle));
  parts.push(renderEnvironment(theme, w, h, bgRng, horizon));

  // atmospheric acccent glows tied to frame / composition side
  const side = frame === 'start' ? 0.22 : 0.78;
  parts.push(
    `<ellipse cx="${fmt(w * side)}" cy="${fmt(h * 0.3)}" rx="${fmt(w * 0.55)}" ry="${fmt(h * 0.3)}" fill="url(#glow${theme.kind === 'ink' ? 'A' : frame === 'start' ? 'A' : 'B'})" opacity="${theme.lightBase ? 0.18 : 0.32}"/>`,
  );

  const figureCount = characters.length > 0 ? clamp(characters.length, 1, 3) : 1;
  const rimSide: 'left' | 'right' = frame === 'start' ? 'left' : 'right';
  const subjectLayer: string[] = [];

  switch (shot.shotSize) {
    case 'EWS': {
      const groundY = h * 0.74;
      const figH = h * 0.105;
      for (let i = 0; i < figureCount; i += 1) {
        const spread = figureCount === 1 ? 0.5 : 0.26 + i * (0.48 / Math.max(1, figureCount - 1));
        const cx = w * (spread + (rng() - 0.5) * 0.05);
        subjectLayer.push(
          standingFigureSvg(cx, groundY + (rng() - 0.5) * 6, figH, theme, { rimSide, glowRim: false, umbrella: hasUmbrella }),
        );
      }
      subjectLayer.push(`<ellipse cx="${fmt(w * 0.5)}" cy="${fmt(groundY + 8)}" rx="${fmt(w * 0.42)}" ry="${fmt(h * 0.035)}" fill="${theme.subject}" opacity="0.35"/>`);
      break;
    }
    case 'WS': {
      const groundY = h * 0.86;
      const figH = h * 0.36;
      for (let i = 0; i < figureCount; i += 1) {
        const baseX = figureCount === 1 ? (frame === 'start' ? 0.46 : 0.54) : 0.27 + i * (0.46 / Math.max(1, figureCount - 1));
        const cx = w * baseX + (rng() - 0.5) * w * 0.04;
        subjectLayer.push(standingFigureSvg(cx, groundY, figH, theme, { rimSide, coat: true, umbrella: hasUmbrella && i === 0 }));
      }
      subjectLayer.push(`<ellipse cx="${fmt(w * 0.5)}" cy="${fmt(groundY + 4)}" rx="${fmt(w * 0.34)}" ry="${fmt(h * 0.022)}" fill="${theme.subject}" opacity="0.4"/>`);
      break;
    }
    case 'MS': {
      const baseY = h * 1.03;
      const figH = h * 0.94;
      if (figureCount >= 2) {
        subjectLayer.push(
          bustFigureSvg(w * 0.71, baseY, figH * 0.9, theme, { rimSide, glowRim: false }),
        );
      }
      subjectLayer.push(
        bustFigureSvg(w * (frame === 'start' ? 0.42 : 0.58), baseY, figH, theme, { rimSide }),
      );
      break;
    }
    case 'CU': {
      const baseY = h * 1.06;
      const figH = h * 1.18;
      subjectLayer.push(
        bustFigureSvg(w * (frame === 'start' ? 0.48 : 0.54), baseY, figH, theme, { rimSide }),
      );
      // foreground blurred shoulder silhouette bottom corner
      subjectLayer.push(
        `<ellipse cx="${fmt(frame === 'start' ? w * 0.04 : w * 0.96)}" cy="${fmt(h * 0.98)}" rx="${fmt(w * 0.3)}" ry="${fmt(h * 0.22)}" fill="${theme.subject}" opacity="0.9"/>`,
      );
      break;
    }
    case 'ECU': {
      subjectLayer.push(extremeCloseUpSvg(w, h, theme, rng, frame));
      break;
    }
    case 'OTS': {
      const fgSide = frame === 'start' ? 'left' : 'right';
      const fgX = fgSide === 'left' ? w * 0.04 : w * 0.96;
      subjectLayer.push(
        bustFigureSvg(fgX, h * 1.18, h * 1.34, theme, { rimSide: fgSide === 'left' ? 'right' : 'left', glowRim: false }),
      );
      const mgX = fgSide === 'left' ? w * 0.64 : w * 0.36;
      subjectLayer.push(bustFigureSvg(mgX, h * 1.02, h * 0.76, theme, { rimSide: fgSide === 'left' ? 'left' : 'right' }));
      break;
    }
    case 'POV': {
      // perspective corridor lines
      const vx = w * 0.52;
      const vy = h * 0.44;
      const lines: string[] = [];
      for (const [tx, ty] of [
        [0, 0],
        [w, 0],
        [0, h],
        [w, h],
        [w / 3, 0],
        [(w * 2) / 3, 0],
        [0, h * 0.66],
        [w, h * 0.66],
      ] as const) {
        lines.push(`<line x1="${fmt(vx)}" y1="${fmt(vy)}" x2="${fmt(tx)}" y2="${fmt(ty)}"/>`);
      }
      for (let i = 1; i <= 6; i += 1) {
        const y = vy + (h - vy) * (i / 6) * (i / 6);
        lines.push(`<line x1="0" y1="${fmt(y)}" x2="${w}" y2="${fmt(y)}" opacity="${fmt(0.2 + i * 0.1)}"/>`);
      }
      subjectLayer.push(`<g stroke="${theme.accent}" stroke-width="1.2" opacity="0.32">${lines.join('')}</g>`);
      subjectLayer.push(
        `<ellipse cx="${fmt(vx)}" cy="${fmt(vy)}" rx="${fmt(w * 0.17)}" ry="${fmt(w * 0.17)}" fill="url(#glowB)" opacity="0.85"/><circle cx="${fmt(vx)}" cy="${fmt(vy)}" r="${fmt(Math.min(w, h) * 0.05)}" fill="${theme.lightBase ? '#F6F0E4' : '#FEF3C7'}" opacity="0.92"/>`,
      );
      // hands / device framing bottom corners
      subjectLayer.push(
        `<path d="M 0 ${fmt(h)} L 0 ${fmt(h * 0.82)} Q ${fmt(w * 0.13)} ${fmt(h * 0.84)} ${fmt(w * 0.2)} ${fmt(h)} Z" fill="${theme.subject}"/><path d="M ${w} ${fmt(h)} L ${w} ${fmt(h * 0.82)} Q ${fmt(w * 0.87)} ${fmt(h * 0.84)} ${fmt(w * 0.8)} ${fmt(h)} Z" fill="${theme.subject}"/>`,
      );
      break;
    }
  }

  parts.push(subjectLayer.join(''));

  // prop accent glows (e.g. glowing chip / umbrella) — visual hint in environment
  if (props.length > 0 && shot.shotSize !== 'ECU') {
    const px = w * (frame === 'start' ? 0.78 : 0.22);
    const py = h * (shot.shotSize === 'CU' ? 0.56 : 0.68);
    const pr = Math.min(w, h) * (0.06 + Math.min(props.length, 3) * 0.015);
    parts.push(
      `<g opacity="0.9"><circle cx="${fmt(px)}" cy="${fmt(py)}" r="${fmt(pr * 2.4)}" fill="url(#glow${frame === 'start' ? 'A' : 'B'})" opacity="0.55"/><rect x="${fmt(px - pr * 0.5)}" y="${fmt(py - pr * 0.5)}" width="${fmt(pr)}" height="${fmt(pr)}" rx="${fmt(pr * 0.18)}" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="${fmt(Math.max(1.6, pr * 0.09))}" transform="rotate(45 ${fmt(px)} ${fmt(py)})"/><circle cx="${fmt(px)}" cy="${fmt(py)}" r="${fmt(pr * 0.16)}" fill="${theme.rim}"/></g>`,
    );
  }

  // scene location label floating (if scene data exists)
  if (scene?.location || sceneAssets.length > 0) {
    const loc = scene?.location || sceneAssets[0]?.name || '';
    if (loc && shot.shotSize !== 'ECU') {
      parts.push(
        `<text x="${fmt(w - 22 * scale)}" y="${fmt(h * 0.3)}" text-anchor="end" font-size="${fmt(11 * scale)}" letter-spacing="${fmt(1.4 * scale)}" fill="${theme.lightBase ? '#44403C' : '#E2E8F0'}" opacity="0.7">${esc(`${loc} · ${scene?.timeOfDay || ''}`.trim())}</text>`,
      );
    }
  }

  // frame-wide grain + vignette
  parts.push(grainOverlay(w, h, rng, theme.grain));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#vignetteInv)"/>`);

  // HUD + subtitle
  const speakerAsset = shot.speakerAssetId
    ? boundAssets.find((asset) => asset.id === shot.speakerAssetId)
    : characters[0];
  const dialogueRaw = shot.dialogue?.trim() || shot.visualPrompt?.trim() || shot.title;
  const subFontSize = 21 * scale;
  const maxUnits = (w - 72 * scale) / subFontSize;
  const subtitleLines = wrapText(dialogueRaw, maxUnits, 2);
  const boundLine = boundAssets.length > 0
    ? boundAssets
        .slice(0, 4)
        .map((asset) => `@${asset.name}`)
        .join('  ')
    : `@${project.title}`;
  const styleLabel = `${theme.labelEn} · ${SHOT_SIZES.find((s) => s.value === shot.shotSize)?.label ?? shot.shotSize}`;
  const frameLabel = frame === 'end' ? 'END' : 'START';
  const tc = formatTimecode((hashString(shot.id) % 480) / 10 + shot.durationSec);
  const projTitle = wrapText(`${project.title} · ${styleLabel}`, 13, 1)[0] ?? project.title;
  parts.push(
    hudOverlay(
      theme,
      w,
      h,
      {
        topLeft: projTitle,
        topRight: `${theme.labelEn} · ${frameLabel}`,
        metaLeft: `${labelFor(SHOT_SIZES, shot.shotSize)} ${shot.shotSize}  ·  ${labelFor(CAMERA_MOVES, shot.cameraMove)} ${shot.cameraMove}  ·  ${shot.durationSec.toFixed(1)}s  ·  ${project.aspectRatio}`,
        metaRight: `TC ${tc}  ·  SH-${String(shot.orderIndex + 1).padStart(2, '0')}  ·  DRAMAMESH`,
        speaker: speakerAsset ? speakerAsset.name : shot.emotion || '',
        subtitleLines,
        boundLine,
      },
      scale,
    ),
  );

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT_STACK}">${parts.join('')}</svg>`;
  return { svg, width: w, height: h };
}

export function renderShotFrame(input: RenderShotFrameInput): RenderedImage {
  const { svg, width, height } = renderShotFrameSvg(input);
  const buffer = rasterizeSvg(svg);
  return { buffer, width, height, svg };
}

/* -------------------------------------------------------------------------- */
/* Asset cards                                                                 */
/* -------------------------------------------------------------------------- */

function renderCharacterCardSvg(project: Project, asset: Asset, w: number, h: number): string {
  const theme = resolveTheme(project.visualStyle);
  const rng = seededRandom(hashString(`${project.id}:${asset.id}:character`));
  const s = Math.min(w / 600, h / 800);
  const parts: string[] = [];
  parts.push(commonDefs(theme, w, h));
  const bgRng = seededRandom(hashString(`${project.id}:${asset.id}:cardbg`));
  parts.push(renderEnvironment(theme, w, h, bgRng, h * 0.58));
  parts.push(`<rect width="${w}" height="${h}" fill="${theme.panel}" opacity="${theme.lightBase ? 0.35 : 0.5}"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.5)}" cy="${fmt(h * 0.43)}" rx="${fmt(w * 0.42)}" ry="${fmt(h * 0.3)}" fill="url(#glowA)" opacity="0.6"/>`);
  parts.push(
    `<g opacity="0.5" fill="none" stroke="${theme.accent}" stroke-width="1.5"><circle cx="${fmt(w * 0.5)}" cy="${fmt(h * 0.4)}" r="${fmt(w * 0.31)}"/><circle cx="${fmt(w * 0.5)}" cy="${fmt(h * 0.4)}" r="${fmt(w * 0.36)}" stroke-dasharray="4 10"/></g>`,
  );
  // portrait silhouette
  parts.push(bustFigureSvg(w * 0.5, h * 0.7, h * 0.62, theme, { rimSide: 'left' }));
  // wardrobe mini silhouettes row
  const wardrobeCount = Math.min(asset.wardrobes.length, 3);
  for (let i = 0; i < wardrobeCount; i += 1) {
    const wx = w * (0.16 + i * 0.24);
    const wy = h * 0.63;
    parts.push(
      `<g opacity="0.88"><rect x="${fmt(wx - 43 * s)}" y="${fmt(wy - 22 * s)}" width="${fmt(86 * s)}" height="${fmt(126 * s)}" rx="${fmt(10 * s)}" fill="#05070D" opacity="0.62" stroke="${theme.accent}" stroke-opacity="0.4"/><path d="M ${fmt(wx - 15 * s)} ${fmt(wy + 14 * s)} L ${fmt(wx)} ${fmt(wy + 4 * s)} L ${fmt(wx + 15 * s)} ${fmt(wy + 14 * s)} L ${fmt(wx + 20 * s)} ${fmt(wy + 76 * s)} L ${fmt(wx - 20 * s)} ${fmt(wy + 76 * s)} Z" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="1.4"/><circle cx="${fmt(wx)}" cy="${fmt(wy + 2 * s)}" r="${fmt(7 * s)}" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="1.2"/></g>`,
    );
  }
  // header
  parts.push(
    `<text x="${fmt(32 * s)}" y="${fmt(44 * s)}" font-size="${fmt(11.5 * s)}" letter-spacing="${fmt(1.6 * s)}" fill="${theme.accent}" font-weight="700">DRAMAMESH · 角色定妆卡</text>`,
    `<text x="${fmt(w - 32 * s)}" y="${fmt(44 * s)}" text-anchor="end" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(1 * s)}" fill="${theme.muted}">${esc(theme.labelEn)}</text>`,
  );
  // name & summary
  const nameLines = wrapText(asset.name, 10, 1);
  parts.push(
    `<text x="${fmt(32 * s)}" y="${fmt(84 * s)}" font-size="${fmt(36 * s)}" font-weight="700" fill="${theme.lightBase ? '#F8FAFC' : theme.text}">${esc(nameLines[0] ?? asset.name)}</text>`,
  );
  const sumLines = wrapText(asset.summary || asset.appearancePrompt || '角色定妆档案', 24, 2);
  parts.push(multilineText(sumLines, 32 * s, 108 * s, 18 * s, `font-size="${fmt(12.5 * s)}" fill="${theme.muted}"`));
  // bottom info panel
  const panelY = h - 178 * s;
  parts.push(`<rect x="0" y="${fmt(panelY)}" width="${w}" height="${fmt(h - panelY)}" fill="#04060D" opacity="0.82"/>`);
  parts.push(`<rect x="${fmt(28 * s)}" y="${fmt(panelY + 20 * s)}" width="${fmt(4 * s)}" height="${fmt(96 * s)}" rx="2" fill="${theme.accent}"/>`);
  if (asset.wardrobes.length > 0) {
    const wLines = wrapText(
      asset.wardrobes.map((item, index) => `造型 ${String(index + 1).padStart(2, '0')} · ${item.name}`).join('  /  '),
      (w - 80 * s) / (12.5 * s),
      2,
    );
    parts.push(
      multilineText(wLines, 44 * s, panelY + 40 * s, 19 * s, `font-size="${fmt(13 * s)}" font-weight="600" fill="#F1F5F9"`),
    );
  } else {
    parts.push(
      `<text x="${fmt(44 * s)}" y="${fmt(panelY + 40 * s)}" font-size="${fmt(13 * s)}" fill="#F1F5F9">基础造型</text>`,
    );
  }
  const promptLines = wrapText(asset.appearancePrompt || asset.summary, (w - 80 * s) / (11.5 * s), 2);
  parts.push(multilineText(promptLines, 44 * s, panelY + 86 * s, 17 * s, `font-size="${fmt(11.5 * s)}" fill="#CBD5E1"`));
  parts.push(
    `<text x="${fmt(44 * s)}" y="${fmt(h - 24 * s)}" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(1 * s)}" fill="${theme.accent}">SEED · ${esc(asset.consistencySeed || 'UNSET')}</text>`,
    `<text x="${fmt(w - 32 * s)}" y="${fmt(h - 24 * s)}" text-anchor="end" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(0.8 * s)}" fill="${theme.muted}">${esc(asset.tags.slice(0, 3).map((t) => `#${t}`).join(' ') || 'CHARACTER')}</text>`,
  );
  parts.push(grainOverlay(w, h, rng, theme.grain * 0.8));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#vignetteInv)"/>`);
  parts.push(
    `<g fill="none" stroke="${theme.accent}" stroke-width="2" opacity="0.7"><path d="M 22 ${22 + 26} L 22 22 L 48 22"/><path d="M ${w - 48} 22 L ${w - 22} 22 L ${w - 22} 48"/><path d="M 22 ${h - 48} L 22 ${h - 22} L 48 ${h - 22}"/><path d="M ${w - 48} ${h - 22} L ${w - 22} ${h - 22} L ${w - 22} ${h - 48}"/></g>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT_STACK}">${parts.join('')}</svg>`;
}

function renderSceneCardSvg(project: Project, asset: Asset, w: number, h: number): string {
  const theme = resolveTheme(project.visualStyle);
  const rng = seededRandom(hashString(`${project.id}:${asset.id}:scene`));
  const s = Math.min(w / 960, h / 540);
  const parts: string[] = [];
  parts.push(commonDefs(theme, w, h));
  parts.push(renderEnvironment(theme, w, h, rng, h * 0.6));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#topScrim)"/>`);
  parts.push(`<rect x="0" y="${fmt(h - 150 * s)}" width="${w}" height="${fmt(150 * s)}" fill="url(#bottomScrim)"/>`);
  // grid marks
  parts.push(
    `<g stroke="${theme.accent}" stroke-width="1" opacity="0.55" fill="none"><path d="M ${24 * s} ${24 * s + 30 * s} L ${24 * s} ${24 * s} L ${54 * s} ${24 * s}"/><path d="M ${w - 54 * s} ${24 * s} L ${w - 24 * s} ${24 * s} L ${w - 24 * s} ${54 * s}"/></g>`,
  );
  parts.push(
    `<text x="${fmt(32 * s)}" y="${fmt(44 * s)}" font-size="${fmt(12 * s)}" letter-spacing="${fmt(1.6 * s)}" fill="${theme.accent}" font-weight="700">DRAMAMESH · 场景概念卡</text>`,
    `<text x="${fmt(w - 32 * s)}" y="${fmt(44 * s)}" text-anchor="end" font-size="${fmt(11 * s)}" letter-spacing="${fmt(1 * s)}" fill="${theme.lightBase ? '#1C1917' : '#F8FAFC'}" opacity="0.8">${esc(theme.labelEn)}</text>`,
  );
  // name block
  const nameLines = wrapText(asset.name, 16, 1);
  parts.push(
    `<text x="${fmt(32 * s)}" y="${fmt(h - 88 * s)}" font-size="${fmt(34 * s)}" font-weight="700" fill="#F8FAFC">${esc(nameLines[0] ?? asset.name)}</text>`,
  );
  const sumLines = wrapText(asset.summary || asset.appearancePrompt || '场景概念设计', (w - 80 * s) / (13 * s), 2);
  parts.push(multilineText(sumLines, 32 * s, h - 62 * s, 19 * s, `font-size="${fmt(13 * s)}" fill="${theme.muted}"`));
  parts.push(
    `<text x="${fmt(w - 32 * s)}" y="${fmt(h - 26 * s)}" text-anchor="end" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(0.9 * s)}" fill="${theme.accent}">SEED · ${esc(asset.consistencySeed || 'UNSET')}</text>`,
  );
  parts.push(grainOverlay(w, h, rng, theme.grain * 0.8));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#vignetteInv)"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT_STACK}">${parts.join('')}</svg>`;
}

function propIconSvg(asset: Asset, theme: StyleTheme, cx: number, cy: number, size: number): string {
  const name = `${asset.name} ${asset.summary}`;
  const parts: string[] = [];
  if (/伞|umbrella/i.test(name)) {
    const r = size * 0.72;
    parts.push(
      `<g><ellipse cx="${fmt(cx)}" cy="${fmt(cy + r * 0.35)}" rx="${fmt(r * 1.1)}" ry="${fmt(r * 0.16)}" fill="${theme.subject}" opacity="0.4"/><path d="M ${fmt(cx - r)} ${fmt(cy)} Q ${fmt(cx)} ${fmt(cy - r * 0.92)} ${fmt(cx + r)} ${fmt(cy)} Q ${fmt(cx + r * 0.56)} ${fmt(cy - r * 0.12)} ${fmt(cx)} ${fmt(cy)} Q ${fmt(cx - r * 0.56)} ${fmt(cy - r * 0.12)} ${fmt(cx - r)} ${fmt(cy)} Z" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="${fmt(size * 0.025)}"/><line x1="${fmt(cx)}" y1="${fmt(cy)}" x2="${fmt(cx)}" y2="${fmt(cy + r * 0.82)}" stroke="${theme.rim}" stroke-width="${fmt(size * 0.028)}" stroke-linecap="round"/><path d="M ${fmt(cx)} ${fmt(cy + r * 0.82)} q ${fmt(size * 0.02)} ${fmt(size * 0.09)} ${fmt(size * 0.11)} ${fmt(size * 0.07)}" fill="none" stroke="${theme.rim}" stroke-width="${fmt(size * 0.026)}" stroke-linecap="round"/></g>`,
    );
  } else if (/晶片|芯片|记忆|chip|memory/i.test(name)) {
    const r = size * 0.46;
    const hex = (rad: number) => {
      const pts: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        const angle = (Math.PI / 3) * i - Math.PI / 6;
        pts.push(`${fmt(cx + Math.cos(angle) * rad)},${fmt(cy + Math.sin(angle) * rad)}`);
      }
      return pts.join(' ');
    };
    const traces: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      const angle = (Math.PI / 4) * i;
      const x1 = cx + Math.cos(angle) * r * 1.12;
      const y1 = cy + Math.sin(angle) * r * 1.12;
      const x2 = cx + Math.cos(angle) * r * 1.5;
      const y2 = cy + Math.sin(angle) * r * 1.5;
      const x3 = x2 + Math.cos(angle + Math.PI / 2) * r * 0.22;
      const y3 = y2 + Math.sin(angle + Math.PI / 2) * r * 0.22;
      traces.push(`<path d="M ${fmt(x1)} ${fmt(y1)} L ${fmt(x2)} ${fmt(y2)} L ${fmt(x3)} ${fmt(y3)}" fill="none" stroke="${theme.accent}" stroke-width="${fmt(size * 0.016)}" opacity="0.75"/>`);
    }
    parts.push(
      `<g>${traces.join('')}<polygon points="${hex(r)}" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="${fmt(size * 0.03)}"/><polygon points="${hex(r * 0.68)}" fill="none" stroke="${theme.accent}" stroke-width="1.5" opacity="0.65"/><circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r * 0.28)}" fill="url(#glowA)"/><circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r * 0.11)}" fill="#FFFFFF" opacity="0.95"/></g>`,
    );
  } else if (/剑|刀|sword|blade/i.test(name)) {
    parts.push(
      `<g><path d="M ${fmt(cx - size * 0.07)} ${fmt(cy - size * 0.62)} L ${fmt(cx + size * 0.07)} ${fmt(cy - size * 0.62)} L ${fmt(cx + size * 0.05)} ${fmt(cy + size * 0.32)} L ${fmt(cx)} ${fmt(cy + size * 0.46)} L ${fmt(cx - size * 0.05)} ${fmt(cy + size * 0.32)} Z" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="${fmt(size * 0.02)}"/><rect x="${fmt(cx - size * 0.2)}" y="${fmt(cy + size * 0.3)}" width="${fmt(size * 0.4)}" height="${fmt(size * 0.055)}" rx="4" fill="${theme.rim}"/><rect x="${fmt(cx - size * 0.035)}" y="${fmt(cy + size * 0.35)}" width="${fmt(size * 0.07)}" height="${fmt(size * 0.28)}" rx="3" fill="${theme.subject}" stroke="${theme.accent}" stroke-width="1.5"/></g>`,
    );
  } else {
    // generic faceted artifact with rings
    const r = size * 0.4;
    parts.push(
      `<g><circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r * 1.45)}" fill="none" stroke="${theme.accent}" stroke-width="1.4" stroke-dasharray="8 8" opacity="0.6"/><polygon points="${fmt(cx)},${fmt(cy - r)} ${fmt(cx + r * 0.86)},${fmt(cy - r * 0.28)} ${fmt(cx + r * 0.62)},${fmt(cy + r * 0.82)} ${fmt(cx - r * 0.62)},${fmt(cy + r * 0.82)} ${fmt(cx - r * 0.86)},${fmt(cy - r * 0.28)}" fill="${theme.subject}" stroke="${theme.rim}" stroke-width="${fmt(size * 0.022)}"/><path d="M ${fmt(cx)} ${fmt(cy - r)} L ${fmt(cx)} ${fmt(cy + r * 0.82)} M ${fmt(cx - r * 0.86)} ${fmt(cy - r * 0.28)} L ${fmt(cx + r * 0.86)} ${fmt(cy - r * 0.28)}" stroke="${theme.accent}" stroke-width="1.4" opacity="0.5"/><circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r * 0.2)}" fill="${theme.rim}" opacity="0.85"/></g>`,
    );
  }
  return parts.join('');
}

function renderPropCardSvg(project: Project, asset: Asset, w: number, h: number): string {
  const theme = resolveTheme(project.visualStyle);
  const rng = seededRandom(hashString(`${project.id}:${asset.id}:prop`));
  const s = Math.min(w / 600, h / 800);
  const parts: string[] = [];
  parts.push(commonDefs(theme, w, h));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#bgGrad)"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.5)}" cy="${fmt(h * 0.4)}" rx="${fmt(w * 0.6)}" ry="${fmt(h * 0.38)}" fill="url(#glowA)" opacity="0.65"/>`);
  parts.push(`<ellipse cx="${fmt(w * 0.22)}" cy="${fmt(h * 0.26)}" rx="${fmt(w * 0.4)}" ry="${fmt(h * 0.25)}" fill="url(#glowB)" opacity="0.5"/>`);
  // concentric technical rings
  const cy = h * 0.38;
  parts.push(
    `<g fill="none" stroke="${theme.accent}" opacity="0.3"><circle cx="${fmt(w * 0.5)}" cy="${fmt(cy)}" r="${fmt(w * 0.31)}" stroke-width="1.2"/><circle cx="${fmt(w * 0.5)}" cy="${fmt(cy)}" r="${fmt(w * 0.26)}" stroke-width="1" stroke-dasharray="3 9"/><circle cx="${fmt(w * 0.5)}" cy="${fmt(cy)}" r="${fmt(w * 0.37)}" stroke-width="0.8" opacity="0.5"/></g>`,
  );
  // sparkles
  for (let i = 0; i < 22; i += 1) {
    const sx = w * (0.12 + rng() * 0.76);
    const sy = h * (0.12 + rng() * 0.54);
    parts.push(`<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="${fmt(0.8 + rng() * 1.8)}" fill="${theme.rim}" opacity="${fmt(0.25 + rng() * 0.55)}"/>`);
  }
  parts.push(`<ellipse cx="${fmt(w * 0.5)}" cy="${fmt(cy + h * 0.075)}" rx="${fmt(w * 0.2)}" ry="${fmt(h * 0.022)}" fill="#000" opacity="0.45"/>`);
  parts.push(propIconSvg(asset, theme, w * 0.5, cy, Math.min(w, h) * 0.42));
  // header
  parts.push(
    `<text x="${fmt(32 * s)}" y="${fmt(44 * s)}" font-size="${fmt(11.5 * s)}" letter-spacing="${fmt(1.6 * s)}" fill="${theme.accent}" font-weight="700">DRAMAMESH · 道具设定卡</text>`,
    `<text x="${fmt(w - 32 * s)}" y="${fmt(44 * s)}" text-anchor="end" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(1 * s)}" fill="${theme.muted}">${esc(theme.labelEn)}</text>`,
  );
  // bottom panel
  const panelY = h - 218 * s;
  parts.push(`<rect x="0" y="${fmt(panelY)}" width="${w}" height="${fmt(h - panelY)}" fill="#04060D" opacity="0.82"/>`);
  parts.push(`<rect x="${fmt(28 * s)}" y="${fmt(panelY + 22 * s)}" width="${fmt(4 * s)}" height="${fmt(118 * s)}" rx="2" fill="${theme.accent}"/>`);
  const nameLines = wrapText(asset.name, 16, 1);
  parts.push(
    `<text x="${fmt(44 * s)}" y="${fmt(panelY + 58 * s)}" font-size="${fmt(32 * s)}" font-weight="700" fill="#F8FAFC">${esc(nameLines[0] ?? asset.name)}</text>`,
  );
  const sumLines = wrapText(asset.summary || asset.appearancePrompt || '关键道具', (w - 80 * s) / (12.5 * s), 3);
  parts.push(multilineText(sumLines, 44 * s, panelY + 90 * s, 19 * s, `font-size="${fmt(12.5 * s)}" fill="#CBD5E1"`));
  parts.push(
    `<text x="${fmt(44 * s)}" y="${fmt(h - 24 * s)}" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(1 * s)}" fill="${theme.accent}">SEED · ${esc(asset.consistencySeed || 'UNSET')}</text>`,
    `<text x="${fmt(w - 32 * s)}" y="${fmt(h - 24 * s)}" text-anchor="end" font-size="${fmt(10.5 * s)}" letter-spacing="${fmt(0.8 * s)}" fill="${theme.muted}">${esc(asset.tags.slice(0, 3).map((t) => `#${t}`).join(' ') || 'PROP')}</text>`,
  );
  parts.push(grainOverlay(w, h, rng, theme.grain * 0.8));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#vignetteInv)"/>`);
  parts.push(
    `<g fill="none" stroke="${theme.accent}" stroke-width="2" opacity="0.7"><path d="M 22 ${22 + 26} L 22 22 L 48 22"/><path d="M ${w - 48} 22 L ${w - 22} 22 L ${w - 22} 48"/><path d="M 22 ${h - 48} L 22 ${h - 22} L 48 ${h - 22}"/><path d="M ${w - 48} ${h - 22} L ${w - 22} ${h - 22} L ${w - 22} ${h - 48}"/></g>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT_STACK}">${parts.join('')}</svg>`;
}

export function renderAssetCardSvg(input: RenderAssetCardInput): {
  svg: string;
  width: number;
  height: number;
} {
  const { project, asset } = input;
  if (asset.type === 'character') {
    const w = 600;
    const h = 800;
    return { svg: renderCharacterCardSvg(project, asset, w, h), width: w, height: h };
  }
  if (asset.type === 'scene') {
    const w = 960;
    const h = 540;
    return { svg: renderSceneCardSvg(project, asset, w, h), width: w, height: h };
  }
  const w = 600;
  const h = 800;
  return { svg: renderPropCardSvg(project, asset, w, h), width: w, height: h };
}

export function renderAssetCard(input: RenderAssetCardInput): RenderedImage {
  const { svg, width, height } = renderAssetCardSvg(input);
  const buffer = rasterizeSvg(svg);
  return { buffer, width, height, svg };
}

/* -------------------------------------------------------------------------- */
/* Title card (empty episode export fallback)                                  */
/* -------------------------------------------------------------------------- */

export function renderTitleCardSvg(input: RenderTitleCardInput): {
  svg: string;
  width: number;
  height: number;
} {
  const { project } = input;
  const { width: w, height: h } = getFrameDimensions(project.aspectRatio);
  const theme = resolveTheme(project.visualStyle);
  const rng = seededRandom(hashString(`${project.id}:title:${project.visualStyle}`));
  const scale = Math.min(w / 540, h / 540);
  const parts: string[] = [];
  parts.push(commonDefs(theme, w, h));
  parts.push(renderEnvironment(theme, w, h, rng, h * 0.6));
  parts.push(`<rect width="${w}" height="${h}" fill="#02040A" opacity="0.42"/>`);
  parts.push(`<rect x="${fmt(w * 0.1)}" y="${fmt(h * 0.3)}" width="${fmt(w * 0.012)}" height="${fmt(h * 0.34)}" fill="${theme.accent}"/>`);
  parts.push(
    `<text x="${fmt(w * 0.14)}" y="${fmt(h * 0.35)}" font-size="${fmt(13 * scale)}" letter-spacing="${fmt(2.2 * scale)}" fill="${theme.accent}" font-weight="700">DRAMAMESH · ${esc(theme.labelEn)}</text>`,
  );
  const titleLines = wrapText(input.title ?? project.title, 13, 2);
  parts.push(multilineText(titleLines, w * 0.14, h * 0.43, 44 * scale, `font-size="${fmt(38 * scale)}" font-weight="700" fill="#F8FAFC"`));
  const sub = input.subtitle ?? input.episodeTitle ?? project.logline ?? project.genre;
  const subLines = wrapText(sub, 26, 2);
  parts.push(multilineText(subLines, w * 0.14, h * 0.61, 22 * scale, `font-size="${fmt(15 * scale)}" fill="#E2E8F0"`));
  parts.push(
    `<text x="${fmt(w * 0.14)}" y="${fmt(h * 0.83)}" font-size="${fmt(11 * scale)}" letter-spacing="${fmt(1.2 * scale)}" fill="${theme.accent}">SEED · ${esc(hashCode(project.id + project.title))}  ·  ${esc(project.aspectRatio)}  ·  ${esc(project.genre)}</text>`,
  );
  parts.push(grainOverlay(w, h, rng, theme.grain));
  parts.push(`<rect width="${w}" height="${h}" fill="url(#vignetteInv)"/>`);
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT_STACK}">${parts.join('')}</svg>`,
    width: w,
    height: h,
  };
}

export function renderTitleCard(input: RenderTitleCardInput): RenderedImage {
  const { svg, width, height } = renderTitleCardSvg(input);
  const buffer = rasterizeSvg(svg);
  return { buffer, width, height, svg };
}

/* -------------------------------------------------------------------------- */
/* Validation helpers                                                          */
/* -------------------------------------------------------------------------- */

export function isValidPng(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return signature.every((byte, index) => buffer[index] === byte);
}

export function isValidAspectRatio(value: string): value is AspectRatio {
  return ASPECT_RATIOS.some((item) => item.value === value);
}

export function frameAspectLabel(aspectRatio: AspectRatio): string {
  return ASPECT_RATIOS.find((item) => item.value === aspectRatio)?.label ?? aspectRatio;
}
