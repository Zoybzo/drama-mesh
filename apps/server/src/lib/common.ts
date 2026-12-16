import { customAlphabet } from 'nanoid';
import { getStudioRoleMeta, STUDIO_ROLE_VALUES, type StudioRole } from '@drama-mesh/shared';

const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const generateId = customAlphabet(alphabet, 12);

export function newId(prefix?: string): string {
  const id = generateId();
  return prefix ? `${prefix}_${id}` : id;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export interface Actor {
  clientId?: string;
  name: string;
  role: StudioRole;
  color: string;
}

export const DEFAULT_ACTOR: Actor = {
  name: '本地创作者',
  role: 'director',
  color: getStudioRoleMeta('director').color,
};

export function resolveRole(value: unknown): StudioRole {
  if (typeof value === 'string' && (STUDIO_ROLE_VALUES as readonly string[]).includes(value)) {
    return value as StudioRole;
  }
  return 'director';
}

export function actorPayload(actor: Actor): {
  clientId?: string;
  name: string;
  role: StudioRole;
  color: string;
} {
  const base: { clientId?: string; name: string; role: StudioRole; color: string } = {
    name: actor.name,
    role: actor.role,
    color: actor.color,
  };
  if (actor.clientId) base.clientId = actor.clientId;
  return base;
}

/** Small deterministic 32-bit FNV-1a hash — used for seeds & visual variations. */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function hashCode(value: string): string {
  return hashString(value).toString(36).toUpperCase().padStart(6, '0');
}

/** Deterministic seed derived from a project + entity name. */
export function makeConsistencySeed(prefix: string, value: string): string {
  return `${prefix}-${hashCode(value)}`;
}

/** Seeded pseudo-random generator (mulberry32) for deterministic SVG variation. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
