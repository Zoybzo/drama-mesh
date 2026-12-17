import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  MessageSquare,
  Mic,
  Minus,
  Network,
  Plus,
  SlidersHorizontal,
  Video,
  Wand2,
} from 'lucide-react';
import type {
  Asset,
  AssetType,
  EntityLock,
  ScriptScene,
  Shot,
} from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import {
  STATUS_UI,
  assetTypeLabel,
  cameraMoveLabel,
  cn,
  formatMemberTag,
  formatShortDuration,
  shotSizeLabel,
  shotStatusLabel,
} from '../lib/ui';

/* -------------------------------------------------------------------------- */
/* Layout constants                                                            */
/* -------------------------------------------------------------------------- */

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.5;

const SCENE_X = 0;
const SCENE_W = 244;
const SCENE_H = 144;

const ASSET_X = 340;
const ASSET_W = 232;
const ASSET_H = 108;

const SHOT_X = 704;
const SHOT_W = 300;
const SHOT_H = 220;

const SHOT_GAP = 26;
const ASSET_GAP = 20;
const GROUP_GAP = 64;

const ASSET_ACCENT: Record<AssetType, string> = {
  character: '#F59E0B',
  scene: '#22D3EE',
  prop: '#A78BFA',
};

const EDGE_ORDER: Record<EdgeKind, number> = {
  sequence: 0,
  asset: 1,
  scene: 2,
};

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export interface InfiniteCanvasViewProps {
  episodeTitle: string;
  scenes: ScriptScene[];
  shots: Shot[];
  assets: Asset[];
  locks: EntityLock[];
  selfClientId: string;
  selectedShotId: string | null;
  shotNumberMap: ReadonlyMap<string, number>;
  unresolvedPinsByShot: ReadonlyMap<string, number>;
  onSelectShot: (shotId: string) => void;
  onUpdateShotPosition: (
    shotId: string,
    x: number,
    y: number,
  ) => Promise<unknown> | void;
  onGenerateFrame: (shotId: string) => Promise<unknown> | void;
  onGenerateVideo: (shotId: string) => Promise<unknown> | void;
  onCreateShot?: () => void;
  onArrangeComplete?: (count: number) => void;
}

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Viewport {
  panX: number;
  panY: number;
  zoom: number;
}

interface DraftPosition {
  x: number;
  y: number;
  baseUpdatedAt: string;
}

interface SceneNodeLayout {
  scene: ScriptScene;
  index: number;
  shotIds: string[];
  position: Point;
}

interface AssetNodeLayout {
  asset: Asset;
  shotIds: string[];
  position: Point;
}

type EdgeKind = 'scene' | 'asset' | 'sequence';

interface CanvasEdge {
  id: string;
  kind: EdgeKind;
  fromId: string;
  toId: string;
  path: string;
  color: string;
  dashed: boolean;
}

interface PanState {
  pointerId: number;
  startX: number;
  startY: number;
  originPanX: number;
  originPanY: number;
  moved: boolean;
}

interface ShotDragState {
  shotId: string;
  pointerId: number;
  offsetX: number;
  offsetY: number;
  startClientX: number;
  startClientY: number;
  moved: boolean;
  baseUpdatedAt: string;
  lastX: number;
  lastY: number;
}

/* -------------------------------------------------------------------------- */
/* Geometry helpers                                                            */
/* -------------------------------------------------------------------------- */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Cubic bezier from a source card edge to a shot card edge. */
function linkPath(from: Rect, to: Rect, targetAnchor: number): string {
  const fromCenterX = from.x + from.w / 2;
  const toCenterX = to.x + to.w / 2;
  const goRight = toCenterX >= fromCenterX;
  const startX = goRight ? from.x + from.w : from.x;
  const startY = from.y + from.h / 2;
  const endX = goRight ? to.x : to.x + to.w;
  const endY = to.y + to.h * targetAnchor;
  const dx = endX - startX;
  const offset = Math.max(52, Math.min(240, Math.abs(dx) * 0.55));
  const c1x = startX + (goRight ? offset : -offset);
  const c2x = endX - (goRight ? offset : -offset);
  return `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;
}

/** Soft bezier between two adjacent shots (direction-agnostic). */
function sequencePath(from: Rect, to: Rect): string {
  const fromCenterX = from.x + from.w / 2;
  const fromCenterY = from.y + from.h / 2;
  const toCenterX = to.x + to.w / 2;
  const toCenterY = to.y + to.h / 2;
  const dx = toCenterX - fromCenterX;
  const dy = toCenterY - fromCenterY;

  if (Math.abs(dy) >= Math.abs(dx) * 0.75) {
    const down = dy >= 0;
    const startX = fromCenterX;
    const startY = down ? from.y + from.h : from.y;
    const endX = toCenterX;
    const endY = down ? to.y : to.y + to.h;
    const offset = Math.max(26, Math.min(170, Math.abs(dy) * 0.45 || 32));
    const c1y = startY + (down ? offset : -offset);
    const c2y = endY - (down ? offset : -offset);
    return `M ${startX} ${startY} C ${startX} ${c1y}, ${endX} ${c2y}, ${endX} ${endY}`;
  }

  const right = dx >= 0;
  const startX = right ? from.x + from.w : from.x;
  const startY = fromCenterY;
  const endX = right ? to.x : to.x + to.w;
  const endY = toCenterY;
  const offset = Math.max(26, Math.min(170, Math.abs(dx) * 0.45 || 32));
  const c1x = startX + (right ? offset : -offset);
  const c2x = endX - (right ? offset : -offset);
  return `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

export default function InfiniteCanvasView({
  episodeTitle,
  scenes,
  shots,
  assets,
  locks,
  selfClientId,
  selectedShotId,
  shotNumberMap,
  unresolvedPinsByShot,
  onSelectShot,
  onUpdateShotPosition,
  onGenerateFrame,
  onGenerateVideo,
  onCreateShot,
  onArrangeComplete,
}: InfiniteCanvasViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewportState] = useState<Viewport>({
    panX: 36,
    panY: 36,
    zoom: 0.85,
  });
  const viewportRef = useRef<Viewport>(viewport);

  const setViewport = useCallback(
    (updater: Viewport | ((prev: Viewport) => Viewport)) => {
      setViewportState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        viewportRef.current = next;
        return next;
      });
    },
    [],
  );

  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draftPositions, setDraftPositions] = useState<
    Record<string, DraftPosition>
  >({});
  const [draggingShotId, setDraggingShotId] = useState<string | null>(null);
  const draggingShotIdRef = useRef<string | null>(null);
  const [panning, setPanning] = useState(false);
  const panRef = useRef<PanState | null>(null);
  const dragRef = useRef<ShotDragState | null>(null);
  const suppressClickRef = useRef<string | null>(null);
  const initialFitDoneRef = useRef(false);
  const [arranging, setArranging] = useState(false);
  const [busyActions, setBusyActions] = useState<
    Record<string, 'frame' | 'video' | undefined>
  >({});
  const busyRef = useRef<Set<string>>(new Set());

  /* ------------------------------ Derived data ----------------------------- */

  const orderedScenes = useMemo(
    () =>
      [...scenes].sort(
        (a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id),
      ),
    [scenes],
  );

  const orderedShots = useMemo(
    () =>
      [...shots].sort(
        (a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id),
      ),
    [shots],
  );

  const shotById = useMemo(() => {
    const map = new Map<string, Shot>();
    for (const shot of shots) map.set(shot.id, shot);
    return map;
  }, [shots]);

  const relatedAssets = useMemo(() => {
    const assetById = new Map(assets.map((asset) => [asset.id, asset]));
    const map = new Map<string, { asset: Asset; shotIds: string[] }>();
    for (const shot of orderedShots) {
      const referencedIds = new Set<string>(shot.boundAssetIds);
      if (shot.speakerAssetId) referencedIds.add(shot.speakerAssetId);
      for (const assetId of referencedIds) {
        const asset = assetById.get(assetId);
        if (!asset) continue;
        const entry = map.get(assetId);
        if (entry) {
          if (!entry.shotIds.includes(shot.id)) entry.shotIds.push(shot.id);
        } else {
          map.set(assetId, { asset, shotIds: [shot.id] });
        }
      }
    }
    const typeOrder: Record<AssetType, number> = {
      character: 0,
      scene: 1,
      prop: 2,
    };
    return Array.from(map.values()).sort(
      (a, b) =>
        typeOrder[a.asset.type] - typeOrder[b.asset.type] ||
        a.asset.name.localeCompare(b.asset.name),
    );
  }, [orderedShots, assets]);

  const layout = useMemo(() => {
    const sceneIdSet = new Set(orderedScenes.map((scene) => scene.id));
    const shotsByScene = new Map<string, Shot[]>();
    for (const scene of orderedScenes) shotsByScene.set(scene.id, []);
    const orphans: Shot[] = [];
    for (const shot of orderedShots) {
      if (shot.sceneId && sceneIdSet.has(shot.sceneId)) {
        shotsByScene.get(shot.sceneId)!.push(shot);
      } else {
        orphans.push(shot);
      }
    }

    const shotPositions = new Map<string, Point>();
    const sceneEntries: SceneNodeLayout[] = [];
    let cursorY = 0;

    orderedScenes.forEach((scene, index) => {
      const group = shotsByScene.get(scene.id) ?? [];
      if (group.length === 0) {
        sceneEntries.push({
          scene,
          index,
          shotIds: [],
          position: { x: SCENE_X, y: cursorY },
        });
        cursorY += SCENE_H + GROUP_GAP;
        return;
      }
      const startY = cursorY;
      group.forEach((shot, shotIndex) => {
        shotPositions.set(shot.id, {
          x: SHOT_X,
          y: startY + shotIndex * (SHOT_H + SHOT_GAP),
        });
      });
      const groupHeight =
        group.length * SHOT_H + (group.length - 1) * SHOT_GAP;
      sceneEntries.push({
        scene,
        index,
        shotIds: group.map((shot) => shot.id),
        position: {
          x: SCENE_X,
          y: Math.round(startY + Math.max(0, (groupHeight - SCENE_H) / 2)),
        },
      });
      cursorY = startY + Math.max(groupHeight, SCENE_H) + GROUP_GAP;
    });

    orphans.forEach((shot, index) => {
      shotPositions.set(shot.id, {
        x: SHOT_X,
        y: cursorY + index * (SHOT_H + SHOT_GAP),
      });
    });
    if (orphans.length > 0) {
      cursorY +=
        orphans.length * SHOT_H + (orphans.length - 1) * SHOT_GAP + GROUP_GAP;
    }

    const totalHeight = Math.max(cursorY - GROUP_GAP, SCENE_H, SHOT_H);
    const assetsHeight =
      relatedAssets.length > 0
        ? relatedAssets.length * ASSET_H +
          (relatedAssets.length - 1) * ASSET_GAP
        : 0;
    const assetStartY = Math.max(
      0,
      Math.round((totalHeight - assetsHeight) / 2),
    );
    const assetEntries: AssetNodeLayout[] = relatedAssets.map(
      (entry, index) => ({
        asset: entry.asset,
        shotIds: entry.shotIds,
        position: {
          x: ASSET_X,
          y: assetStartY + index * (ASSET_H + ASSET_GAP),
        },
      }),
    );

    return { shotPositions, sceneEntries, assetEntries, totalHeight };
  }, [orderedScenes, orderedShots, relatedAssets]);

  /* --------------------------- Position reconciliation --------------------- */

  // Keep optimistic local positions in sync with server-confirmed coordinates.
  useEffect(() => {
    if (Object.keys(draftPositions).length === 0) return;
    setDraftPositions((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [shotId, draft] of Object.entries(prev)) {
        const shot = shotById.get(shotId);
        if (!shot) {
          delete next[shotId];
          changed = true;
          continue;
        }
        if (shot.canvasX === draft.x && shot.canvasY === draft.y) {
          delete next[shotId];
          changed = true;
          continue;
        }
        if (
          shot.updatedAt !== draft.baseUpdatedAt &&
          draggingShotIdRef.current !== shotId
        ) {
          // A newer remote update won; accept its coordinates.
          delete next[shotId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [shotById, draftPositions]);

  const shotPositions = useMemo(() => {
    const map = new Map<string, Point>();
    for (const shot of orderedShots) {
      const draft = draftPositions[shot.id];
      if (draft) {
        map.set(shot.id, { x: draft.x, y: draft.y });
        continue;
      }
      if (
        typeof shot.canvasX === 'number' &&
        Number.isFinite(shot.canvasX) &&
        typeof shot.canvasY === 'number' &&
        Number.isFinite(shot.canvasY)
      ) {
        map.set(shot.id, { x: shot.canvasX, y: shot.canvasY });
        continue;
      }
      const auto = layout.shotPositions.get(shot.id);
      if (auto) map.set(shot.id, auto);
    }
    return map;
  }, [orderedShots, draftPositions, layout]);

  const bounds = useMemo(() => {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    const include = (point: Point, width: number, height: number) => {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x + width);
      maxY = Math.max(maxY, point.y + height);
    };
    for (const entry of layout.sceneEntries) {
      include(entry.position, SCENE_W, SCENE_H);
    }
    for (const entry of layout.assetEntries) {
      include(entry.position, ASSET_W, ASSET_H);
    }
    for (const shot of orderedShots) {
      const position = shotPositions.get(shot.id);
      if (position) include(position, SHOT_W, SHOT_H);
    }
    if (!Number.isFinite(minX)) {
      return {
        minX: 0,
        minY: 0,
        maxX: 1200,
        maxY: 620,
        width: 1200,
        height: 620,
      };
    }
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }, [layout, orderedShots, shotPositions]);

  const svgBox = useMemo(() => {
    const pad = 240;
    return {
      left: bounds.minX - pad,
      top: bounds.minY - pad,
      width: bounds.width + pad * 2,
      height: bounds.height + pad * 2,
    };
  }, [bounds]);

  /* ------------------------------- Viewport -------------------------------- */

  const fitView = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const padding = 72;
    const availableWidth = Math.max(160, rect.width - padding * 2);
    const availableHeight = Math.max(160, rect.height - padding * 2);
    const zoom = clamp(
      Math.min(availableWidth / bounds.width, availableHeight / bounds.height),
      MIN_ZOOM,
      MAX_ZOOM,
    );
    const panX = (rect.width - bounds.width * zoom) / 2 - bounds.minX * zoom;
    const panY = (rect.height - bounds.height * zoom) / 2 - bounds.minY * zoom;
    setViewport({ panX, panY, zoom });
  }, [bounds, setViewport]);

  const fitViewRef = useRef(fitView);
  useEffect(() => {
    fitViewRef.current = fitView;
  }, [fitView]);

  useEffect(() => {
    if (initialFitDoneRef.current) return;
    if (orderedShots.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      if (initialFitDoneRef.current) return;
      initialFitDoneRef.current = true;
      fitViewRef.current();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [orderedShots.length]);

  const zoomAt = useCallback(
    (clientX: number, clientY: number, factor: number) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const centerX = clientX - rect.left;
      const centerY = clientY - rect.top;
      setViewport((prev) => {
        const nextZoom = clamp(prev.zoom * factor, MIN_ZOOM, MAX_ZOOM);
        if (Math.abs(nextZoom - prev.zoom) < 0.0001) return prev;
        const worldX = (centerX - prev.panX) / prev.zoom;
        const worldY = (centerY - prev.panY) / prev.zoom;
        return {
          zoom: nextZoom,
          panX: centerX - worldX * nextZoom,
          panY: centerY - worldY * nextZoom,
        };
      });
    },
    [setViewport],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1;
      const factor = clamp(
        Math.exp(-event.deltaY * unit * 0.0015),
        0.55,
        1.8,
      );
      zoomAt(event.clientX, event.clientY, factor);
    };
    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [zoomAt]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinnedId(null);
        setHoveredId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const zoomByStep = (direction: 1 | -1) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    zoomAt(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      direction > 0 ? 1.15 : 1 / 1.15,
    );
  };

  const resetZoom = () => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    setViewport((prev) => {
      const worldX = (centerX - prev.panX) / prev.zoom;
      const worldY = (centerY - prev.panY) / prev.zoom;
      return {
        zoom: 1,
        panX: centerX - worldX,
        panY: centerY - worldY,
      };
    });
  };

  /* ----------------------------- Pan handlers ----------------------------- */

  const handleCanvasPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;
    const target = event.target as Element;
    if (
      target.closest('[data-canvas-node]') ||
      target.closest('[data-canvas-hud]')
    ) {
      return;
    }
    event.preventDefault();
    try {
      container.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }
    const current = viewportRef.current;
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originPanX: current.panX,
      originPanY: current.panY,
      moved: false,
    };
    setPanning(true);
    setHoveredId(null);
  };

  const handleCanvasPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
      pan.moved = true;
    }
    setViewport((prev) => ({
      ...prev,
      panX: pan.originPanX + dx,
      panY: pan.originPanY + dy,
    }));
  };

  const finishCanvasPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* ignore */
    }
    if (!pan.moved) setPinnedId(null);
  };

  /* ---------------------------- Shot drag handlers ------------------------ */

  const handleShotPointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    shot: Shot,
  ) => {
    if (event.button !== 0) return;
    const target = event.target as Element;
    if (target.closest('[data-canvas-action]')) return;
    const position = shotPositions.get(shot.id);
    const container = containerRef.current;
    if (!position || !container) return;
    event.stopPropagation();
    const rect = container.getBoundingClientRect();
    const current = viewportRef.current;
    const worldX =
      (event.clientX - rect.left - current.panX) / current.zoom;
    const worldY = (event.clientY - rect.top - current.panY) / current.zoom;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }
    dragRef.current = {
      shotId: shot.id,
      pointerId: event.pointerId,
      offsetX: worldX - position.x,
      offsetY: worldY - position.y,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
      baseUpdatedAt: shot.updatedAt,
      lastX: position.x,
      lastY: position.y,
    };
    draggingShotIdRef.current = shot.id;
    setDraggingShotId(shot.id);
  };

  const handleShotPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    if (
      !drag.moved &&
      (Math.abs(event.clientX - drag.startClientX) > 3 ||
        Math.abs(event.clientY - drag.startClientY) > 3)
    ) {
      drag.moved = true;
    }
    if (!drag.moved) return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const current = viewportRef.current;
    const worldX =
      (event.clientX - rect.left - current.panX) / current.zoom;
    const worldY = (event.clientY - rect.top - current.panY) / current.zoom;
    const nextX = Math.round(worldX - drag.offsetX);
    const nextY = Math.round(worldY - drag.offsetY);
    drag.lastX = nextX;
    drag.lastY = nextY;
    setDraftPositions((prev) => ({
      ...prev,
      [drag.shotId]: { x: nextX, y: nextY, baseUpdatedAt: drag.baseUpdatedAt },
    }));
  };

  const finishShotDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
    draggingShotIdRef.current = null;
    setDraggingShotId(null);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* ignore */
    }
    if (cancelled) {
      setDraftPositions((prev) => {
        if (!(drag.shotId in prev)) return prev;
        const next = { ...prev };
        delete next[drag.shotId];
        return next;
      });
      return;
    }
    if (!drag.moved) return;
    suppressClickRef.current = drag.shotId;
    window.setTimeout(() => {
      if (suppressClickRef.current === drag.shotId) {
        suppressClickRef.current = null;
      }
    }, 0);
    setDraftPositions((prev) => ({
      ...prev,
      [drag.shotId]: {
        x: drag.lastX,
        y: drag.lastY,
        baseUpdatedAt: drag.baseUpdatedAt,
      },
    }));
    // Persist once on pointerup only — never during the drag move stream.
    void (async () => {
      let updated: unknown = null;
      try {
        updated = await onUpdateShotPosition(drag.shotId, drag.lastX, drag.lastY);
      } catch {
        updated = null;
      }
      if (updated === null) {
        setDraftPositions((prev) => {
          if (!(drag.shotId in prev)) return prev;
          const next = { ...prev };
          delete next[drag.shotId];
          return next;
        });
      }
    })();
  };

  const handleShotClick = (
    event: ReactMouseEvent<HTMLDivElement>,
    shotId: string,
  ) => {
    event.stopPropagation();
    if (suppressClickRef.current === shotId) {
      suppressClickRef.current = null;
      return;
    }
    togglePinned(`shot:${shotId}`);
  };

  /* ------------------------------ Interactions ---------------------------- */

  const togglePinned = (nodeId: string) => {
    setPinnedId((prev) => (prev === nodeId ? null : nodeId));
  };

  const handleAutoArrange = async () => {
    if (arranging || orderedShots.length === 0) return;
    const targets: Array<{ shot: Shot; target: Point }> = [];
    for (const shot of orderedShots) {
      const target = layout.shotPositions.get(shot.id);
      if (target) targets.push({ shot, target });
    }
    if (targets.length === 0) return;
    const changed = targets.filter(
      ({ shot, target }) =>
        shot.canvasX !== target.x || shot.canvasY !== target.y,
    );
    setArranging(true);
    setPinnedId(null);
    setDraftPositions((prev) => {
      const next = { ...prev };
      for (const { shot, target } of targets) {
        next[shot.id] = {
          x: target.x,
          y: target.y,
          baseUpdatedAt: shot.updatedAt,
        };
      }
      return next;
    });
    try {
      let succeeded = 0;
      const failedIds = new Set<string>();
      for (const { shot, target } of changed) {
        try {
          const updated = await onUpdateShotPosition(shot.id, target.x, target.y);
          if (updated === null) {
            failedIds.add(shot.id);
          } else {
            succeeded += 1;
          }
        } catch {
          failedIds.add(shot.id);
        }
      }
      if (failedIds.size > 0) {
        setDraftPositions((prev) => {
          let changedDraft = false;
          const next = { ...prev };
          for (const shotId of failedIds) {
            if (shotId in next) {
              delete next[shotId];
              changedDraft = true;
            }
          }
          return changedDraft ? next : prev;
        });
      }
      if (succeeded > 0) {
        onArrangeComplete?.(succeeded);
      }
      // Wait a frame so the latest auto-layout bounds are reflected before fit.
      window.requestAnimationFrame(() => fitViewRef.current());
    } finally {
      setArranging(false);
    }
  };

  const handleShotAction = async (shotId: string, kind: 'frame' | 'video') => {
    if (busyRef.current.has(shotId)) return;
    busyRef.current.add(shotId);
    setBusyActions((prev) => ({ ...prev, [shotId]: kind }));
    try {
      if (kind === 'frame') {
        await onGenerateFrame(shotId);
      } else {
        await onGenerateVideo(shotId);
      }
    } catch {
      /* store reports generation errors via toast */
    } finally {
      busyRef.current.delete(shotId);
      setBusyActions((prev) => {
        if (!(shotId in prev)) return prev;
        const next = { ...prev };
        delete next[shotId];
        return next;
      });
    }
  };

  /* ------------------------------- Graph data ----------------------------- */

  const lockByShot = useMemo(() => {
    const map = new Map<string, EntityLock>();
    for (const lock of locks) {
      if (lock.entityType !== 'shot') continue;
      if (lock.clientId === selfClientId) continue;
      map.set(lock.entityId, lock);
    }
    return map;
  }, [locks, selfClientId]);

  const nodeIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of layout.sceneEntries) ids.add(`scene:${entry.scene.id}`);
    for (const entry of layout.assetEntries) ids.add(`asset:${entry.asset.id}`);
    for (const shot of orderedShots) ids.add(`shot:${shot.id}`);
    return ids;
  }, [layout, orderedShots]);

  const activeId = useMemo(() => {
    if (draggingShotId) {
      const id = `shot:${draggingShotId}`;
      if (nodeIdSet.has(id)) return id;
    }
    if (hoveredId && nodeIdSet.has(hoveredId)) return hoveredId;
    if (pinnedId && nodeIdSet.has(pinnedId)) return pinnedId;
    return null;
  }, [draggingShotId, hoveredId, pinnedId, nodeIdSet]);

  const edges = useMemo<CanvasEdge[]>(() => {
    const list: CanvasEdge[] = [];
    const shotRect = (shotId: string): Rect | null => {
      const point = shotPositions.get(shotId);
      return point ? { x: point.x, y: point.y, w: SHOT_W, h: SHOT_H } : null;
    };

    for (const entry of layout.sceneEntries) {
      const from: Rect = {
        x: entry.position.x,
        y: entry.position.y,
        w: SCENE_W,
        h: SCENE_H,
      };
      for (const shotId of entry.shotIds) {
        const to = shotRect(shotId);
        if (!to) continue;
        list.push({
          id: `scene:${entry.scene.id}->shot:${shotId}`,
          kind: 'scene',
          fromId: `scene:${entry.scene.id}`,
          toId: `shot:${shotId}`,
          path: linkPath(from, to, 0.34),
          color: '#22D3EE',
          dashed: false,
        });
      }
    }

    for (const entry of layout.assetEntries) {
      const from: Rect = {
        x: entry.position.x,
        y: entry.position.y,
        w: ASSET_W,
        h: ASSET_H,
      };
      const color = entry.asset.type === 'prop' ? '#A78BFA' : '#F59E0B';
      for (const shotId of entry.shotIds) {
        const to = shotRect(shotId);
        if (!to) continue;
        list.push({
          id: `asset:${entry.asset.id}->shot:${shotId}`,
          kind: 'asset',
          fromId: `asset:${entry.asset.id}`,
          toId: `shot:${shotId}`,
          path: linkPath(from, to, 0.68),
          color,
          dashed: true,
        });
      }
    }

    for (let index = 0; index < orderedShots.length - 1; index += 1) {
      const current = orderedShots[index]!;
      const next = orderedShots[index + 1]!;
      const from = shotRect(current.id);
      const to = shotRect(next.id);
      if (!from || !to) continue;
      list.push({
        id: `sequence:${current.id}->${next.id}`,
        kind: 'sequence',
        fromId: `shot:${current.id}`,
        toId: `shot:${next.id}`,
        path: sequencePath(from, to),
        color: '#94A3B8',
        dashed: false,
      });
    }

    return list.sort((a, b) => EDGE_ORDER[a.kind] - EDGE_ORDER[b.kind]);
  }, [layout, orderedShots, shotPositions]);

  const { activeEdgeIds, activeNodeIds } = useMemo(() => {
    const edgeIds = new Set<string>();
    const nodeIds = new Set<string>();
    if (!activeId) return { activeEdgeIds: edgeIds, activeNodeIds: nodeIds };
    nodeIds.add(activeId);
    const addEdge = (edge: CanvasEdge) => {
      edgeIds.add(edge.id);
      nodeIds.add(edge.fromId);
      nodeIds.add(edge.toId);
    };
    for (const edge of edges) {
      if (edge.fromId === activeId || edge.toId === activeId) addEdge(edge);
    }
    // Scene/asset focus: also surface the peer assets / scenes of its shots.
    if (activeId.startsWith('scene:') || activeId.startsWith('asset:')) {
      const relatedShotIds = new Set<string>();
      for (const id of nodeIds) {
        if (id.startsWith('shot:')) relatedShotIds.add(id);
      }
      for (const edge of edges) {
        if (
          edge.kind === 'asset' &&
          relatedShotIds.has(edge.toId)
        ) {
          addEdge(edge);
        }
        if (
          edge.kind === 'scene' &&
          activeId.startsWith('asset:') &&
          relatedShotIds.has(edge.toId)
        ) {
          addEdge(edge);
        }
        if (
          edge.kind === 'sequence' &&
          relatedShotIds.has(edge.fromId) &&
          relatedShotIds.has(edge.toId)
        ) {
          addEdge(edge);
        }
      }
    }
    return { activeEdgeIds: edgeIds, activeNodeIds: nodeIds };
  }, [activeId, edges]);

  const hasActive = activeId !== null;
  const isFocusNode = (nodeId: string) => activeId === nodeId;
  const isRelatedNode = (nodeId: string) => activeNodeIds.has(nodeId);

  /* --------------------------------- Render ------------------------------- */

  const backgroundStyle: CSSProperties = {
    backgroundColor: '#06080c',
    backgroundImage:
      'radial-gradient(circle, rgba(92, 110, 148, 0.34) 1px, transparent 1.2px), radial-gradient(ellipse at 50% 0%, rgba(34, 211, 238, 0.055), transparent 58%), radial-gradient(ellipse at 78% 100%, rgba(245, 158, 11, 0.045), transparent 55%)',
    backgroundSize: `${Math.max(12, 26 * viewport.zoom)}px ${Math.max(12, 26 * viewport.zoom)}px, 100% 100%, 100% 100%`,
    backgroundPosition: `${viewport.panX}px ${viewport.panY}px, 0 0, 0 0`,
  };

  const empty = orderedShots.length === 0;

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative h-full w-full touch-none overflow-hidden',
        panning ? 'cursor-grabbing' : 'cursor-grab',
      )}
      style={backgroundStyle}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={finishCanvasPan}
      onPointerCancel={finishCanvasPan}
    >
      {/* World layer: SVG edges + node cards share one pan/zoom transform */}
      <div
        className="absolute top-0 left-0"
        style={{
          transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
          transformOrigin: '0 0',
        }}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{
            left: svgBox.left,
            top: svgBox.top,
            width: svgBox.width,
            height: svgBox.height,
            overflow: 'visible',
          }}
          width={svgBox.width}
          height={svgBox.height}
        >
          <g transform={`translate(${-svgBox.left}, ${-svgBox.top})`}>
            {edges.map((edge) => {
              const isActive = activeEdgeIds.has(edge.id);
              const dimmed = hasActive && !isActive;
              let strokeWidth = edge.kind === 'sequence' ? 1.3 : 1.7;
              let opacity = edge.kind === 'sequence' ? 0.5 : 0.62;
              if (isActive) {
                strokeWidth += 0.9;
                opacity = 0.98;
              } else if (dimmed) {
                opacity = 0.1;
              }
              return (
                <g key={edge.id}>
                  {edge.kind === 'scene' ? (
                    <path
                      d={edge.path}
                      fill="none"
                      stroke={edge.color}
                      strokeWidth={strokeWidth + 5}
                      strokeOpacity={
                        isActive ? 0.18 : dimmed ? 0.02 : 0.06
                      }
                      strokeLinecap="round"
                    />
                  ) : null}
                  {isActive ? (
                    <path
                      d={edge.path}
                      fill="none"
                      stroke={edge.color}
                      strokeWidth={strokeWidth + 5}
                      strokeOpacity={0.12}
                      strokeLinecap="round"
                    />
                  ) : null}
                  <path
                    d={edge.path}
                    fill="none"
                    stroke={edge.color}
                    strokeWidth={strokeWidth}
                    strokeOpacity={opacity}
                    strokeDasharray={edge.dashed ? '7 6' : undefined}
                    strokeLinecap="round"
                  />
                </g>
              );
            })}
          </g>
        </svg>

        {/* Scene nodes (left column) */}
        {layout.sceneEntries.map((entry) => {
          const nodeId = `scene:${entry.scene.id}`;
          const focus = isFocusNode(nodeId);
          const related = isRelatedNode(nodeId);
          const dim = hasActive && !related;
          const blocking = entry.scene.staging?.blockingText?.trim() ?? '';
          const hasBlocking = blocking.length > 0;
          return (
            <div
              key={entry.scene.id}
              data-canvas-node
              onPointerDown={(event) => event.stopPropagation()}
              onPointerEnter={() => setHoveredId(nodeId)}
              onPointerLeave={() =>
                setHoveredId((prev) => (prev === nodeId ? null : prev))
              }
              onClick={(event) => {
                event.stopPropagation();
                togglePinned(nodeId);
              }}
              className="absolute top-0 left-0 cursor-pointer select-none"
              style={{
                width: SCENE_W,
                height: SCENE_H,
                transform: `translate3d(${entry.position.x}px, ${entry.position.y}px, 0)`,
                opacity: dim ? 0.35 : 1,
                transition: 'opacity 140ms ease',
                zIndex: focus ? 20 : 10,
                pointerEvents: 'auto',
              }}
            >
              <div
                className={cn(
                  'flex h-full flex-col overflow-hidden rounded-2xl border bg-studio-panel/90 shadow-[0_18px_44px_-26px_rgba(0,0,0,0.95)] backdrop-blur-sm transition duration-150',
                  focus
                    ? 'border-cyan-400/80 shadow-[0_0_0_1px_rgba(34,211,238,0.45),0_20px_48px_-24px_rgba(34,211,238,0.65)]'
                    : related
                      ? 'border-cyan-400/45'
                      : 'border-studio-border/85 hover:border-cyan-400/50',
                )}
              >
                <div className="flex items-center justify-between gap-2 border-b border-cyan-400/15 bg-cyan-400/[0.06] px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[9px] font-bold tracking-[0.16em] text-cyan-300/90 uppercase">
                    <MapPin className="h-3 w-3" />
                    SCENE {String(entry.index + 1).padStart(2, '0')}
                  </span>
                  <span className="timecode rounded-full border border-cyan-400/25 bg-black/30 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                    {entry.shotIds.length} 镜
                  </span>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-1 px-3 py-2">
                  <div className="line-clamp-2 text-[11px] leading-4 font-bold text-slate-100">
                    {entry.scene.heading || `场次 ${entry.index + 1}`}
                  </div>
                  <div className="line-clamp-1 text-[9px] text-slate-500">
                    {entry.scene.location || '未设置场景'}
                    {entry.scene.timeOfDay ? ` · ${entry.scene.timeOfDay}` : ''}
                  </div>
                  <div
                    className={cn(
                      'mt-auto flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[9px] font-medium',
                      hasBlocking
                        ? 'border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-200/90'
                        : 'border-amber-400/25 bg-amber-400/[0.05] text-amber-200/85',
                    )}
                    title={
                      hasBlocking
                        ? `开场走位：${blocking}`
                        : '尚未设置开场走位句'
                    }
                  >
                    {hasBlocking ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    ) : (
                      <MapPin className="h-3 w-3 shrink-0" />
                    )}
                    <span className="min-w-0 truncate">
                      {hasBlocking ? `走位：${blocking}` : '未设置开场走位'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Asset nodes (middle anchor column) */}
        {layout.assetEntries.map((entry) => {
          const nodeId = `asset:${entry.asset.id}`;
          const focus = isFocusNode(nodeId);
          const related = isRelatedNode(nodeId);
          const dim = hasActive && !related;
          const accent = ASSET_ACCENT[entry.asset.type];
          const locked = Boolean(entry.asset.lockPhrase?.trim());
          const preview =
            entry.asset.referenceImageUrl ||
            entry.asset.wardrobes.find((wardrobe) => wardrobe.imageUrl)
              ?.imageUrl ||
            '';
          return (
            <div
              key={entry.asset.id}
              data-canvas-node
              onPointerDown={(event) => event.stopPropagation()}
              onPointerEnter={() => setHoveredId(nodeId)}
              onPointerLeave={() =>
                setHoveredId((prev) => (prev === nodeId ? null : prev))
              }
              onClick={(event) => {
                event.stopPropagation();
                togglePinned(nodeId);
              }}
              className="absolute top-0 left-0 cursor-pointer select-none"
              style={{
                width: ASSET_W,
                height: ASSET_H,
                transform: `translate3d(${entry.position.x}px, ${entry.position.y}px, 0)`,
                opacity: dim ? 0.35 : 1,
                transition: 'opacity 140ms ease',
                zIndex: focus ? 20 : 10,
                pointerEvents: 'auto',
              }}
            >
              <div
                className={cn(
                  'flex h-full items-center gap-2.5 overflow-hidden rounded-2xl border bg-studio-panel/90 p-2.5 shadow-[0_18px_44px_-26px_rgba(0,0,0,0.95)] backdrop-blur-sm transition duration-150',
                  focus ? '' : 'border-studio-border/85',
                )}
                style={
                  focus
                    ? {
                        borderColor: accent,
                        boxShadow: `0 0 0 1px ${accent}66, 0 20px 46px -24px ${accent}99`,
                      }
                    : related
                      ? { borderColor: `${accent}77` }
                      : undefined
                }
              >
                <div className="relative h-full w-14 shrink-0 overflow-hidden rounded-xl border border-studio-border/80 bg-black">
                  {preview ? (
                    <img
                      src={mediaUrl(preview)}
                      alt={entry.asset.name}
                      loading="lazy"
                      draggable={false}
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <div
                      className="flex h-full w-full items-center justify-center bg-gradient-to-br from-studio-raised to-black"
                      style={{ color: accent }}
                    >
                      <Layers className="h-4 w-4 opacity-70" />
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="inline-flex shrink-0 items-center rounded-full border px-1.5 py-px text-[8px] font-bold"
                      style={{
                        borderColor: `${accent}55`,
                        backgroundColor: `${accent}18`,
                        color: accent,
                      }}
                    >
                      {assetTypeLabel(entry.asset.type)}
                    </span>
                    <span
                      className="truncate text-[11px] font-bold text-slate-100"
                      title={entry.asset.name}
                    >
                      {entry.asset.name}
                    </span>
                  </div>
                  <div
                    className={cn(
                      'inline-flex w-fit max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-medium',
                      locked
                        ? 'border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-200/90'
                        : 'border-amber-400/25 bg-amber-400/[0.05] text-amber-200/85',
                    )}
                    title={
                      locked
                        ? `连戏锁定词：${entry.asset.lockPhrase}`
                        : '尚未设置连戏锁定词'
                    }
                  >
                    <Lock className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">
                      {locked ? '连戏锁定词已设' : '缺连戏锁定词'}
                    </span>
                  </div>
                  <div className="mt-auto flex items-center">
                    <span className="timecode rounded border border-studio-border bg-black/25 px-1 py-px text-[9px] font-semibold text-slate-300">
                      被引用 {entry.shotIds.length} 镜
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Shot nodes (right streaming main trunk) */}
        {orderedShots.map((shot) => {
          const position = shotPositions.get(shot.id);
          if (!position) return null;
          const nodeId = `shot:${shot.id}`;
          const focus = isFocusNode(nodeId);
          const related = isRelatedNode(nodeId);
          const dim = hasActive && !related;
          const dragging = draggingShotId === shot.id;
          const lock = lockByShot.get(shot.id);
          const busy = busyActions[shot.id];
          const frameReady = Boolean(shot.startFrameUrl);
          const audioReady =
            Boolean(shot.audioUrl) || !shot.dialogue.trim();
          const videoReady = Boolean(shot.videoUrl);
          const unresolved = unresolvedPinsByShot.get(shot.id) ?? 0;
          const shotNumber = shotNumberMap.get(shot.id) ?? 0;
          const inspectorOpen = selectedShotId === shot.id;
          return (
            <div
              key={shot.id}
              data-canvas-node
              onPointerDown={(event) => handleShotPointerDown(event, shot)}
              onPointerMove={handleShotPointerMove}
              onPointerUp={(event) => finishShotDrag(event, false)}
              onPointerCancel={(event) => finishShotDrag(event, true)}
              onPointerEnter={() => setHoveredId(nodeId)}
              onPointerLeave={() =>
                setHoveredId((prev) => (prev === nodeId ? null : prev))
              }
              onClick={(event) => handleShotClick(event, shot.id)}
              onDoubleClick={(event) => {
                if ((event.target as Element).closest('[data-canvas-action]')) {
                  return;
                }
                event.stopPropagation();
                onSelectShot(shot.id);
              }}
              className={cn(
                'absolute top-0 left-0 select-none',
                dragging ? 'cursor-grabbing' : 'cursor-grab',
              )}
              style={{
                width: SHOT_W,
                height: SHOT_H,
                transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
                opacity: dim ? 0.35 : 1,
                transition: dragging ? 'none' : 'opacity 140ms ease',
                zIndex: dragging ? 30 : focus ? 20 : 10,
                touchAction: 'none',
                pointerEvents: 'auto',
              }}
            >
              <div
                className={cn(
                  'group relative flex h-full flex-col overflow-hidden rounded-2xl border bg-studio-panel/95 shadow-[0_18px_44px_-26px_rgba(0,0,0,0.95)] backdrop-blur-sm',
                  dragging
                    ? 'shadow-[0_30px_70px_-24px_rgba(0,0,0,0.98)]'
                    : 'transition duration-150',
                  lock
                    ? ''
                    : focus || inspectorOpen
                      ? 'border-amber-400/80'
                      : related
                        ? 'border-amber-400/40'
                        : 'border-studio-border/85 hover:border-amber-400/50',
                )}
                style={
                  lock
                    ? {
                        borderColor: `${lock.holderColor}aa`,
                        boxShadow: `0 0 0 1px ${lock.holderColor}44, 0 22px 52px -26px ${lock.holderColor}aa`,
                      }
                    : focus || inspectorOpen
                      ? {
                          boxShadow:
                            '0 0 0 1px rgba(245,158,11,0.4), 0 22px 52px -24px rgba(245,158,11,0.55)',
                        }
                      : undefined
                }
              >
                <div className="relative h-[98px] shrink-0 overflow-hidden bg-black">
                  {shot.startFrameUrl ? (
                    <img
                      src={mediaUrl(shot.startFrameUrl)}
                      alt={shot.title}
                      loading="lazy"
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[radial-gradient(circle_at_50%_28%,rgba(245,158,11,0.14),transparent_62%),linear-gradient(160deg,#0b0f17,#171d2c)] text-slate-600">
                      <Clapperboard className="h-6 w-6 opacity-55" />
                      <span className="text-[8px] tracking-[0.2em] uppercase">
                        No Frame
                      </span>
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/80 via-black/25 to-transparent" />

                  <div className="absolute top-1.5 left-2 flex max-w-[62%] items-center gap-1">
                    <span className="timecode inline-flex items-center rounded-md border border-white/10 bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 backdrop-blur-sm">
                      #{String(shotNumber).padStart(2, '0')}
                    </span>
                    {shot.groupId ? (
                      <span
                        className="inline-flex min-w-0 items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/25 px-1.5 py-0.5 font-mono text-[9px] font-bold text-violet-100 backdrop-blur-sm"
                        title={`多镜合生分组 ${shot.groupId}`}
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-300" />
                        <span className="truncate">{shot.groupId}</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="absolute top-1.5 right-2 flex max-w-[44%] flex-col items-end gap-1">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-bold backdrop-blur-sm',
                        STATUS_UI[shot.status].badge,
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          STATUS_UI[shot.status].dot,
                        )}
                      />
                      {shotStatusLabel(shot.status)}
                    </span>
                    {lock ? (
                      <span
                        className="inline-flex max-w-full items-center gap-1 truncate rounded-full border px-1.5 py-0.5 text-[9px] font-semibold backdrop-blur-sm"
                        style={{
                          color: lock.holderColor,
                          borderColor: `${lock.holderColor}88`,
                          backgroundColor: `${lock.holderColor}22`,
                        }}
                        title={`${formatMemberTag(lock.holderRole, lock.holderName)} 正在编辑`}
                      >
                        <Lock className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">
                          {formatMemberTag(lock.holderRole, lock.holderName)}
                        </span>
                      </span>
                    ) : null}
                    {unresolved > 0 ? (
                      <span
                        className="inline-flex items-center gap-1 rounded-full border border-rose-400/45 bg-rose-950/85 px-1.5 py-0.5 text-[9px] font-bold text-rose-200 backdrop-blur-sm"
                        title={`${unresolved} 条未解决审片批注`}
                      >
                        <MessageSquare className="h-2.5 w-2.5" />
                        {unresolved}
                      </span>
                    ) : null}
                  </div>

                  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/95 via-black/50 to-transparent px-2 pt-6 pb-1.5">
                    <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[9px] font-medium text-slate-200 backdrop-blur-sm">
                      {shotSizeLabel(shot.shotSize)}
                    </span>
                    <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[9px] font-medium text-slate-200 backdrop-blur-sm">
                      {cameraMoveLabel(shot.cameraMove)}
                    </span>
                    <span className="timecode ml-auto rounded bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200 backdrop-blur-sm">
                      {formatShortDuration(shot.durationSec)}
                    </span>
                  </div>
                </div>

                <div className="flex min-h-0 flex-1 flex-col gap-1 p-2.5">
                  <h3 className="line-clamp-1 min-w-0 text-xs font-bold text-slate-100">
                    {shot.title}
                  </h3>
                  <p className="line-clamp-1 text-[10px] leading-4 text-slate-500">
                    {shot.visualPrompt ||
                      shot.dialogue ||
                      '尚未填写画面提示词'}
                  </p>

                  <div className="flex items-center gap-2.5 text-[9px] text-slate-400">
                    <span
                      className="inline-flex items-center gap-1"
                      title={frameReady ? '首帧已生成' : '首帧待生成'}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          frameReady
                            ? 'bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.85)]'
                            : 'bg-slate-700',
                        )}
                      />
                      首帧
                    </span>
                    <span
                      className="inline-flex items-center gap-1"
                      title={
                        shot.audioUrl
                          ? '配音已生成'
                          : !shot.dialogue.trim()
                            ? '本镜无对白，无需配音'
                            : '配音待生成'
                      }
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          audioReady
                            ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]'
                            : 'bg-slate-700',
                        )}
                      />
                      <Mic className="h-2.5 w-2.5" />
                      配音
                    </span>
                    <span
                      className="inline-flex items-center gap-1"
                      title={videoReady ? '视频已生成' : '视频待生成'}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          videoReady
                            ? 'bg-cyan-300 shadow-[0_0_6px_rgba(103,232,249,0.85)]'
                            : 'bg-slate-700',
                        )}
                      />
                      <Video className="h-2.5 w-2.5" />
                      视频
                    </span>
                  </div>

                  <div className="mt-auto flex items-center gap-1.5">
                    <button
                      type="button"
                      data-canvas-action
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectShot(shot.id);
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-studio-border-strong/80 bg-black/30 px-1.5 py-1 text-[9px] font-semibold text-slate-200 transition hover:border-amber-400/50 hover:bg-amber-400/10 hover:text-amber-100"
                      title="打开精修面板"
                    >
                      <SlidersHorizontal className="h-2.5 w-2.5" />
                      打开精修
                    </button>
                    <button
                      type="button"
                      data-canvas-action
                      disabled={Boolean(busy)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleShotAction(shot.id, 'frame');
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/[0.08] px-1.5 py-1 text-[9px] font-semibold text-amber-100 transition hover:bg-amber-400/20 disabled:cursor-wait disabled:opacity-50"
                      title="生成首帧关键帧"
                    >
                      {busy === 'frame' ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : (
                        <ImageIcon className="h-2.5 w-2.5" />
                      )}
                      {busy === 'frame' ? '生成中' : '生成首帧'}
                    </button>
                    <button
                      type="button"
                      data-canvas-action
                      disabled={Boolean(busy)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleShotAction(shot.id, 'video');
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-cyan-400/30 bg-cyan-400/[0.08] px-1.5 py-1 text-[9px] font-semibold text-cyan-100 transition hover:bg-cyan-400/20 disabled:cursor-wait disabled:opacity-50"
                      title="生成镜头视频"
                    >
                      {busy === 'video' ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : (
                        <Video className="h-2.5 w-2.5" />
                      )}
                      {busy === 'video' ? '生成中' : '生成视频'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Empty state guide */}
      {empty ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6">
          <div
            className="panel pointer-events-auto max-w-md p-7 text-center"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 text-cyan-300">
              <Network className="h-6 w-6" />
            </div>
            <h2 className="text-base font-bold text-white">
              《{episodeTitle}》的无限画布还没有分镜节点
            </h2>
            <p className="mt-1.5 text-xs leading-5 text-slate-400">
              新增镜头后，场次、关联资产与分镜卡片会自动按生产拓扑排布并连线。
            </p>
            {onCreateShot ? (
              <button
                type="button"
                onClick={onCreateShot}
                className="btn btn-primary btn-sm mt-4"
              >
                <Plus className="h-3.5 w-3.5" />
                新增第一个镜头
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Top-left legend */}
      <div
        data-canvas-hud
        onPointerDown={(event) => event.stopPropagation()}
        className="absolute top-3 left-3 z-30 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-studio-border/80 bg-studio-panel/90 px-3 py-2 shadow-[0_18px_44px_-26px_rgba(0,0,0,0.95)] backdrop-blur-md"
      >
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-white">
          <Network className="h-3.5 w-3.5 text-amber-300" />
          无限画布
        </span>
        <span className="hidden max-w-[180px] truncate text-[10px] text-slate-500 md:inline">
          {episodeTitle}
        </span>
        <span className="hidden h-3.5 w-px bg-studio-border sm:block" />
        <span className="inline-flex items-center gap-1.5 text-[9px] text-slate-400">
          <span className="h-0.5 w-5 rounded-full bg-cyan-400/85 shadow-[0_0_6px_rgba(34,211,238,0.6)]" />
          场次→分镜
        </span>
        <span className="inline-flex items-center gap-1.5 text-[9px] text-slate-400">
          <span className="h-0.5 w-5 rounded-full border-t-2 border-dashed border-amber-400/80" />
          资产→分镜
        </span>
        <span className="inline-flex items-center gap-1.5 text-[9px] text-slate-400">
          <span className="h-0.5 w-5 rounded-full bg-slate-400/60" />
          相邻分镜顺序
        </span>
      </div>

      {/* Top-right controls */}
      <div
        data-canvas-hud
        onPointerDown={(event) => event.stopPropagation()}
        className="absolute top-3 right-3 z-30 flex flex-wrap items-center justify-end gap-1.5"
      >
        <button
          type="button"
          onClick={() => void handleAutoArrange()}
          disabled={arranging || empty}
          className="btn btn-secondary btn-xs !h-8 !px-2.5 !text-[10px] shadow-[0_16px_36px_-24px_rgba(0,0,0,0.95)] backdrop-blur-md"
          title="按场次拓扑自动重新排布全部分镜节点并保存坐标"
        >
          {arranging ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Wand2 className="h-3 w-3 text-amber-300" />
          )}
          {arranging ? '整理中…' : '自动整理拓扑'}
        </button>
        <button
          type="button"
          onClick={fitView}
          className="btn btn-secondary btn-xs !h-8 !px-2.5 !text-[10px] shadow-[0_16px_36px_-24px_rgba(0,0,0,0.95)] backdrop-blur-md"
          title="缩放并居中以显示全部节点"
        >
          <Maximize2 className="h-3 w-3 text-cyan-300" />
          适应视图
        </button>
        <div className="flex items-center gap-0.5 rounded-lg border border-studio-border/80 bg-studio-panel/90 p-0.5 shadow-[0_16px_36px_-24px_rgba(0,0,0,0.95)] backdrop-blur-md">
          <button
            type="button"
            onClick={() => zoomByStep(-1)}
            disabled={viewport.zoom <= MIN_ZOOM + 0.001}
            aria-label="缩小画布"
            title="缩小画布"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-studio-raised hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={resetZoom}
            className="timecode inline-flex h-7 min-w-[46px] items-center justify-center rounded-md px-1 text-[10px] font-semibold text-slate-200 transition hover:bg-studio-raised hover:text-white"
            title="重置为 100%"
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => zoomByStep(1)}
            disabled={viewport.zoom >= MAX_ZOOM - 0.001}
            aria-label="放大画布"
            title="放大画布"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-studio-raised hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-left stats */}
      <div
        data-canvas-hud
        onPointerDown={(event) => event.stopPropagation()}
        className="absolute bottom-3 left-3 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-studio-border/70 bg-studio-panel/85 px-3 py-1.5 text-[10px] text-slate-400 shadow-[0_16px_36px_-24px_rgba(0,0,0,0.95)] backdrop-blur-md"
      >
        <span>场次 {orderedScenes.length}</span>
        <span className="text-slate-600">·</span>
        <span>资产 {layout.assetEntries.length}</span>
        <span className="text-slate-600">·</span>
        <span>分镜 {orderedShots.length}</span>
        <span className="h-3 w-px bg-studio-border" />
        <span className="inline-flex items-center gap-1.5 text-emerald-300/85">
          <span className="live-dot !h-1.5 !w-1.5" />
          拖拽松手即保存并同步全剧组
        </span>
      </div>

      {/* Bottom-right hint */}
      <div className="pointer-events-none absolute right-3 bottom-3 z-30 hidden rounded-lg border border-studio-border/60 bg-black/45 px-2.5 py-1.5 text-[10px] text-slate-500 shadow-[0_16px_36px_-24px_rgba(0,0,0,0.95)] backdrop-blur-md lg:block">
        拖拽空白平移 · 滚轮/按钮缩放 · 点击节点高亮关联 · 双击卡片打开精修
      </div>
    </div>
  );
}
