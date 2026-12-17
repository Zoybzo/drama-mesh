import { timingSafeEqual } from 'node:crypto';
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { getStudioRoleMeta, type ActorInfo, type Project, type StudioRole } from '@drama-mesh/shared';
import { DEFAULT_ACTOR, actorPayload, resolveRole, type Actor } from '../lib/common.js';
import { StoreError, type StudioStore } from '../db/store.js';
import type { MediaStore } from '../lib/media.js';
import type { CollabHub } from '../collab/hub.js';
import type { ExportManager } from '../services/export-manager.js';

export interface RoomPinProvider {
  getPin(): string | null;
  setPin(pin: string | null): void;
  isEnabled(): boolean;
  verify(candidate: string): boolean;
}

/** In-memory (process lifetime) room PIN gate. 4–8 digits, null = disabled. */
export class RoomPinState implements RoomPinProvider {
  private pin: string | null = null;

  constructor(initial?: string | null) {
    if (typeof initial === 'string' && /^\d{4,8}$/.test(initial)) this.pin = initial;
  }

  getPin(): string | null {
    return this.pin;
  }

  setPin(pin: string | null): void {
    this.pin = pin && /^\d{4,8}$/.test(pin) ? pin : null;
  }

  isEnabled(): boolean {
    return this.pin !== null;
  }

  verify(candidate: string): boolean {
    const expected = this.pin;
    if (!expected) return true;
    if (typeof candidate !== 'string' || candidate.length === 0) return false;
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}

export const PIN_RATE_WINDOW_MS = 60_000;
export const PIN_RATE_MAX_FAILURES = 12;

export interface PinRateLimiterOptions {
  windowMs?: number;
  maxFailures?: number;
}

/** Per-IP sliding failure window shared by HTTP PIN gate, verify-pin and WS upgrades. */
export class PinRateLimiter {
  readonly windowMs: number;
  readonly maxFailures: number;
  private readonly failures = new Map<string, number[]>();

  constructor(options: PinRateLimiterOptions = {}) {
    this.windowMs = options.windowMs ?? PIN_RATE_WINDOW_MS;
    this.maxFailures = options.maxFailures ?? PIN_RATE_MAX_FAILURES;
  }

  private prune(now: number): void {
    for (const [ip, timestamps] of this.failures) {
      const alive = timestamps.filter((timestamp) => now - timestamp < this.windowMs);
      if (alive.length === 0) this.failures.delete(ip);
      else if (alive.length !== timestamps.length) this.failures.set(ip, alive);
    }
  }

  /** Remove expired per-IP buckets so long-lived processes cannot grow unbounded. */
  pruneExpired(now = Date.now()): void {
    this.prune(now);
  }

  /** True when the IP is still below the failure threshold for the current window. */
  check(ip: string, now = Date.now()): boolean {
    this.prune(now);
    const recent = this.failures.get(ip);
    return !recent || recent.length < this.maxFailures;
  }

  recordFailure(ip: string, now = Date.now()): number {
    this.prune(now);
    const recent = (this.failures.get(ip) ?? []).filter((timestamp) => now - timestamp < this.windowMs);
    recent.push(now);
    if (recent.length > this.maxFailures) recent.splice(0, recent.length - this.maxFailures);
    this.failures.set(ip, recent);
    return recent.length;
  }

  reset(ip: string): void {
    this.failures.delete(ip);
  }
}

export interface RouteContext {
  store: StudioStore;
  media: MediaStore;
  hub: CollabHub;
  roomPin: RoomPinProvider;
  pinRateLimiter: PinRateLimiter;
  exportManager: ExportManager;
  getPort(): number;
  getHost(): string;
  getFfmpegAvailable(): boolean;
  version: string;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, message: string, code = 'REQUEST_ERROR', details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface SafeParser<T> {
  safeParse(
    input: unknown,
  ):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: Array<{ path: PropertyKey[]; message: string }> };
      };
}

export function parseWith<T>(schema: SafeParser<T>, input: unknown, code = 'VALIDATION_ERROR'): T {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
  const first = issues[0];
  const detail = first ? (first.path ? `${first.path}: ${first.message}` : first.message) : 'Invalid input';
  throw new HttpError(400, detail, code, issues);
}

export function parseBody<T>(schema: SafeParser<T>, req: Request): T {
  return parseWith(schema, req.body, 'VALIDATION_ERROR');
}

export function queryString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

export function getActor(req: Request): Actor {
  return (req as Request & { actor?: Actor }).actor ?? DEFAULT_ACTOR;
}

export function getActorInfo(req: Request): ActorInfo {
  return actorPayload(getActor(req));
}

export function requireProject(ctx: RouteContext, projectId: string): Project {
  const project = ctx.store.getProject(projectId);
  if (!project) throw new HttpError(404, '项目不存在', 'PROJECT_NOT_FOUND');
  return project;
}

/* -------------------------------------------------------------------------- */
/* Middlewares                                                                 */
/* -------------------------------------------------------------------------- */

type RequestWithActor = Request & { actor?: Actor };

function sanitizeColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z]{3,20}$/.test(trimmed)) return trimmed;
  return undefined;
}

function decodeActorName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded.slice(0, 60) : undefined;
  } catch {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed.slice(0, 60) : undefined;
  }
}

/** Extract actor identity from headers (x-actor-name is URI-encoded to support Chinese). */
export const actorMiddleware: RequestHandler = (req, _res, next) => {
  const target = req as RequestWithActor;
  const name = decodeActorName(req.header('x-actor-name')) ?? DEFAULT_ACTOR.name;
  const role: StudioRole = resolveRole(req.header('x-actor-role'));
  const color = sanitizeColor(req.header('x-actor-color')) ?? getRoleColor(role);
  const clientId = req.header('x-client-id')?.trim() || undefined;
  target.actor = { name, role, color, ...(clientId ? { clientId } : {}) };
  next();
};

function getRoleColor(role: StudioRole): string {
  return getStudioRoleMeta(role).color;
}

function isPrivateIpv4Octets(hostname: string, expectedPrefix: '10' | '192.168' | '172'): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  if (parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  if (expectedPrefix === '10') return parts[0] === '10';
  if (expectedPrefix === '192.168') return parts[0] === '192' && parts[1] === '168';
  const second = Number(parts[1]);
  return parts[0] === '172' && second >= 16 && second <= 31;
}

/**
 * Allows same-origin/non-browser requests plus Loopback, RFC1918 LAN and
 * `.local` mDNS origins. Public cross-site origins are rejected unless listed
 * in `DRAMA_MESH_ALLOWED_ORIGINS` (comma-separated origins or hostnames).
 */
export function isAllowedLanOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  const trimmed = origin.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const hostname = parsed.hostname.toLowerCase();
  const normalizedOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
  const allowList = (process.env.DRAMA_MESH_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);
  if (
    allowList.includes('*') ||
    allowList.includes(normalizedOrigin) ||
    allowList.includes(hostname)
  ) {
    return true;
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1') {
    return true;
  }
  if (hostname.endsWith('.local') && hostname.length > '.local'.length) return true;
  return (
    isPrivateIpv4Octets(hostname, '10') ||
    isPrivateIpv4Octets(hostname, '192.168') ||
    isPrivateIpv4Octets(hostname, '172')
  );
}

const PIN_EXEMPT: Array<{ method: string; path: string }> = [
  { method: 'GET', path: '/api/health' },
  { method: 'GET', path: '/api/network/info' },
  { method: 'POST', path: '/api/network/verify-pin' },
];

function stripTrailingSlashes(pathname: string): string {
  if (!pathname) return '/';
  let end = pathname.length;
  while (end > 1 && pathname.charCodeAt(end - 1) === 47) end -= 1;
  return pathname.slice(0, end) || '/';
}

/** Normalizes a request path for security checks: lowercase + no trailing slashes. */
export function normalizePathname(pathname: string): string {
  return stripTrailingSlashes(pathname || '/').toLowerCase();
}

interface SourceAddressRequest {
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string | null };
  ip?: string;
}

export function normalizeSourceIp(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^::ffff:/, '');
}

export function requestSourceIp(req: SourceAddressRequest): string {
  let raw: string | undefined;
  if (process.env.DRAMA_MESH_TRUST_PROXY === '1') {
    const forwarded = req.headers['x-forwarded-for'];
    const header = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    raw = header?.split(',')[0];
  }
  return normalizeSourceIp(raw ?? req.socket.remoteAddress) || '127.0.0.1';
}

export function isLoopbackRequest(req: SourceAddressRequest): boolean {
  const candidates = [req.socket.remoteAddress, req.ip].map(normalizeSourceIp);
  return candidates.some((value) => value === '127.0.0.1' || value === '::1');
}

function isPinExempt(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const p = normalizePathname(path);
  return PIN_EXEMPT.some((item) => item.method === m && item.path === p);
}

export function createPinMiddleware(
  roomPin: RoomPinProvider,
  pinRateLimiter: PinRateLimiter = new PinRateLimiter(),
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }
    if (!roomPin.isEnabled()) {
      next();
      return;
    }
    if (isPinExempt(req.method, req.path)) {
      next();
      return;
    }
    // Static frontend assets (and the SPA shell) stay reachable so users can
    // enter the room PIN in the UI; API + media namespaces require the PIN.
    const pathname = normalizePathname(req.path);
    const gated =
      pathname === '/api' ||
      pathname.startsWith('/api/') ||
      pathname === '/media' ||
      pathname.startsWith('/media/');
    if (!gated) {
      next();
      return;
    }
    const sourceIp = requestSourceIp(req);
    if (!pinRateLimiter.check(sourceIp)) {
      res.status(429).json({ error: 'PIN 尝试次数过多，请稍后再试', code: 'TOO_MANY_ATTEMPTS' });
      return;
    }
    const headerPin = req.header('x-room-pin');
    const queryPin = queryString(req.query.pin);
    const candidate = headerPin && headerPin.trim() ? headerPin.trim() : (queryPin ?? '').trim();
    if (roomPin.verify(candidate)) {
      pinRateLimiter.reset(sourceIp);
      next();
      return;
    }
    pinRateLimiter.recordFailure(sourceIp);
    res.status(401).json({ error: 'Room PIN required', code: 'PIN_REQUIRED' });
  };
}

/** Applies PIN gate only to API + media namespaces; static SPA assets stay public. */
export const pinGateMiddleware = (
  roomPin: RoomPinProvider,
  pinRateLimiter: PinRateLimiter = new PinRateLimiter(),
): RequestHandler => createPinMiddleware(roomPin, pinRateLimiter);

const LOCKABLE_ROUTE = /^\/api\/(scenes|assets|shots)\/([^/]+)$/i;
const LOCKABLE_SHOT_POST_ROUTE = /^\/api\/shots\/([^/]+)\/(claim|generate-frame|generate-video|generate-audio|takes\/select|extract-last-frame)$/i;
const LOCKABLE_ASSET_POST_ROUTE = /^\/api\/assets\/([^/]+)\/(generate-image|generate-view)$/i;
const LOCK_ROUTE_ENTITY: Record<string, 'scene' | 'asset' | 'shot'> = {
  scenes: 'scene',
  assets: 'asset',
  shots: 'shot',
};

function matchSoftLockTarget(
  method: string,
  requestPath: string,
): { entityType: 'scene' | 'asset' | 'shot'; entityId: string } | null {
  const path = stripTrailingSlashes(requestPath);
  if (method === 'POST') {
    const shotMatch = LOCKABLE_SHOT_POST_ROUTE.exec(path);
    if (shotMatch?.[1]) return { entityType: 'shot', entityId: shotMatch[1] };
    const assetMatch = LOCKABLE_ASSET_POST_ROUTE.exec(path);
    if (assetMatch?.[1]) return { entityType: 'asset', entityId: assetMatch[1] };
    return null;
  }
  if (method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') return null;
  const match = LOCKABLE_ROUTE.exec(path);
  if (!match) return null;
  const entityType = LOCK_ROUTE_ENTITY[(match[1] ?? '').toLowerCase()];
  const entityId = match[2] ?? '';
  if (!entityType || !entityId) return null;
  return { entityType, entityId };
}

/** Enforces hub soft locks on mutating REST routes across clients/tabs. */
export function createSoftLockMiddleware(hub: CollabHub): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    const target = matchSoftLockTarget(method, req.path);
    if (!target) {
      next();
      return;
    }
    const { entityType } = target;
    let entityId = target.entityId;
    try {
      entityId = decodeURIComponent(entityId);
    } catch {
      // Keep the raw id when it is not URI-encoded.
    }
    const lock = hub.getEntityLock(entityType, entityId);
    if (!lock) {
      next();
      return;
    }
    const actor = getActor(req);
    if (lock.clientId === actor.clientId) {
      next();
      return;
    }
    const forceHeader = req.header('x-lock-force')?.trim();
    if (forceHeader === '1' && actor.role === 'director') {
      hub.evictEntityLock(entityType, entityId);
      next();
      return;
    }
    next(new HttpError(423, '该对象正由其他成员编辑中', 'ENTITY_LOCKED', { lock }));
  };
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                      */
/* -------------------------------------------------------------------------- */

export const notFoundHandler: RequestHandler = (req, res) => {
  const pathname = normalizePathname(req.path);
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    res.status(404).json({ error: `未找到接口: ${req.method} ${req.path}`, code: 'NOT_FOUND' });
    return;
  }
  res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) return;
  if (err instanceof HttpError) {
    const body: { error: string; code: string; details?: unknown } = { error: err.message, code: err.code };
    if (err.details !== undefined) body.details = err.details;
    res.status(err.status).json(body);
    return;
  }
  if (err instanceof StoreError) {
    res.status(400).json({ error: err.message, code: err.code });
    return;
  }
  const errObj = err as { type?: string; status?: number; message?: string; code?: string } | null;
  if (errObj?.type === 'entity.parse.failed') {
    res.status(400).json({ error: '请求体不是合法的 JSON', code: 'INVALID_JSON' });
    return;
  }
  if (errObj?.type === 'entity.too.large') {
    res.status(413).json({ error: '请求体过大', code: 'PAYLOAD_TOO_LARGE' });
    return;
  }
  if (errObj && errObj.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: '文件超过 100MB 上限', code: 'FILE_TOO_LARGE' });
    return;
  }
  if (errObj?.message && /multipart|Unexpected end of form|Malformed part header/i.test(errObj.message)) {
    res.status(400).json({ error: '上传表单格式错误', code: 'INVALID_UPLOAD' });
    return;
  }
  console.error(`[drama-mesh] unhandled error on ${req.method} ${req.originalUrl}:`, err);
  res.status(500).json({ error: '服务器内部错误', code: 'INTERNAL_ERROR' });
};
