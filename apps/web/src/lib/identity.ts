import {
  COLLAB_COLORS,
  STUDIO_ROLES,
  STUDIO_ROLE_VALUES,
  getStudioRoleMeta,
  type StudioRole,
} from '@drama-mesh/shared';

export interface LocalIdentity {
  clientId: string;
  name: string;
  role: StudioRole;
  color: string;
}

const CLIENT_ID_KEY = 'dramamesh.clientId';
const SESSION_PROFILE_KEY = 'dramamesh.identity.session';
const LOCAL_PROFILE_KEY = 'dramamesh.identity.profile';
const ROOM_PIN_KEY = 'dramamesh.roomPin';

type ProfileFields = Pick<LocalIdentity, 'name' | 'role' | 'color'>;

const DEFAULT_NAMES: Record<StudioRole, readonly string[]> = {
  director: ['导演·林', '导演·陈', '导演·顾', '导演·周'],
  writer: ['编剧·苏', '编剧·沈', '编剧·唐', '编剧·夏'],
  artist: ['美术·阿林', '美术·白', '美术·南', '美术·乔'],
  storyboard: ['分镜师·周', '分镜师·江', '分镜师·许', '分镜师·陆'],
  editor: ['剪辑·阿九', '剪辑·夏', '剪辑·程', '剪辑·姜'],
};

let cachedIdentity: LocalIdentity | null = null;

function safeGet(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: Storage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode / quota). Identity still works in memory.
  }
}

function safeRemove(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // ignore
  }
}

function isStudioRole(value: unknown): value is StudioRole {
  return (
    typeof value === 'string' &&
    (STUDIO_ROLE_VALUES as readonly string[]).includes(value)
  );
}

function parseProfile(raw: string | null): ProfileFields | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as Record<string, unknown>;
    if (!isStudioRole(candidate.role)) return null;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!name) return null;
    const color =
      typeof candidate.color === 'string' && candidate.color.trim()
        ? candidate.color.trim()
        : getStudioRoleMeta(candidate.role).color;
    return { name: name.slice(0, 32), role: candidate.role, color };
  } catch {
    return null;
  }
}

function randomItem<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `client-${crypto.randomUUID()}`;
  }
  const random = Math.random().toString(36).slice(2, 10);
  return `client-${Date.now().toString(36)}-${random}`;
}

function generateDefaultProfile(): ProfileFields {
  const roleMeta = randomItem(STUDIO_ROLES);
  const role = roleMeta.role;
  const roleIndex = STUDIO_ROLES.findIndex((item) => item.role === role);
  const color =
    COLLAB_COLORS[roleIndex >= 0 && roleIndex < COLLAB_COLORS.length ? roleIndex : 0] ??
    roleMeta.color;
  return {
    name: randomItem(DEFAULT_NAMES[role]),
    role,
    color,
  };
}

/**
 * Loads (or initialises) the local collaborator identity.
 *
 * - `clientId` lives in `sessionStorage`: every browser tab becomes its own
 *   independent LAN collaborator, which makes dual-tab local testing effortless.
 * - Profile fields (name / role / color) prefer the tab-scoped session override,
 *   then a previously saved local profile, and finally a fresh high-contrast
 *   default identity such as 「导演·林」 or 「编剧·苏」.
 */
export function getLocalIdentity(): LocalIdentity {
  if (cachedIdentity) return cachedIdentity;

  let clientId = safeGet(window.sessionStorage, CLIENT_ID_KEY);
  if (!clientId) {
    clientId = createClientId();
    safeSet(window.sessionStorage, CLIENT_ID_KEY, clientId);
  }

  const sessionProfile = parseProfile(safeGet(window.sessionStorage, SESSION_PROFILE_KEY));
  const localProfile = parseProfile(safeGet(window.localStorage, LOCAL_PROFILE_KEY));

  let profile: ProfileFields;
  if (sessionProfile) {
    profile = sessionProfile;
  } else if (localProfile) {
    profile = localProfile;
    safeSet(window.sessionStorage, SESSION_PROFILE_KEY, JSON.stringify(profile));
  } else {
    profile = generateDefaultProfile();
    safeSet(window.sessionStorage, SESSION_PROFILE_KEY, JSON.stringify(profile));
  }

  cachedIdentity = { clientId, ...profile };
  return cachedIdentity;
}

/**
 * Updates and persists the local identity. Writes the tab override to
 * sessionStorage and remembers the profile in localStorage so a refreshed
 * browser session restores the same crew persona.
 */
export function saveLocalIdentity(patch: Partial<ProfileFields>): LocalIdentity {
  const current = getLocalIdentity();
  const nextRole: StudioRole = patch.role && isStudioRole(patch.role) ? patch.role : current.role;
  const nextNameRaw = patch.name !== undefined ? patch.name.trim() : current.name;
  const nextName = (nextNameRaw || current.name).slice(0, 32);
  const nextColorRaw = patch.color !== undefined ? patch.color.trim() : current.color;
  const nextColor = nextColorRaw || getStudioRoleMeta(nextRole).color;
  const next: LocalIdentity = {
    clientId: current.clientId,
    name: nextName,
    role: nextRole,
    color: nextColor,
  };
  cachedIdentity = next;
  const profile: ProfileFields = { name: next.name, role: next.role, color: next.color };
  const serialized = JSON.stringify(profile);
  safeSet(window.sessionStorage, SESSION_PROFILE_KEY, serialized);
  safeSet(window.localStorage, LOCAL_PROFILE_KEY, serialized);
  return next;
}

/** Room PIN is shared by the browser so reloads and extra tabs stay unlocked. */
export function getStoredRoomPin(): string {
  const value = safeGet(window.localStorage, ROOM_PIN_KEY);
  return value && /^\d{4,8}$/.test(value) ? value : '';
}

export function setStoredRoomPin(pin: string): void {
  if (/^\d{4,8}$/.test(pin)) {
    safeSet(window.localStorage, ROOM_PIN_KEY, pin);
  }
}

export function clearStoredRoomPin(): void {
  safeRemove(window.localStorage, ROOM_PIN_KEY);
}
