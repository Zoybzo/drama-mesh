import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronUp,
  Loader2,
  MapPin,
  Package,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  UserRound,
  Video,
  X,
} from 'lucide-react';
import {
  STAGING_FACINGS,
  STAGING_POSTURES,
  buildStagingBlockingText,
} from '@drama-mesh/shared';
import type {
  ScriptScene,
  SceneStaging,
  StagingActorKind,
  StagingActorPlacement,
  StagingFacing,
  StagingPosture,
} from '@drama-mesh/shared';
import { cn, makeId, messageOf } from '../lib/ui';
import { useStudioStore } from '../store/useStudioStore';

const ACTOR_KIND_META: Record<
  StagingActorKind,
  { label: string; ring: string; chip: string; icon: typeof UserRound }
> = {
  character: {
    label: '角色',
    ring: 'border-amber-300/80 bg-amber-500/20 text-amber-100',
    chip: 'border-amber-400/40 bg-amber-400/10 text-amber-200',
    icon: UserRound,
  },
  prop: {
    label: '道具',
    ring: 'border-cyan-300/80 bg-cyan-500/20 text-cyan-100',
    chip: 'border-cyan-400/40 bg-cyan-400/10 text-cyan-200',
    icon: Package,
  },
  camera: {
    label: '机位',
    ring: 'border-emerald-300/80 bg-emerald-500/20 text-emerald-100',
    chip: 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200',
    icon: Video,
  },
};

const FACING_ANGLE: Record<StagingFacing, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
};

const FACING_CELL: Record<StagingFacing, { col: number; row: number }> = {
  NW: { col: 1, row: 1 },
  N: { col: 2, row: 1 },
  NE: { col: 3, row: 1 },
  W: { col: 1, row: 2 },
  E: { col: 3, row: 2 },
  SW: { col: 1, row: 3 },
  S: { col: 2, row: 3 },
  SE: { col: 3, row: 3 },
};

const CAMERA_PRESETS: Array<{ name: string; x: number; y: number; facing: StagingFacing }> = [
  { name: '主机位', x: 50, y: 88, facing: 'N' },
  { name: '侧机位', x: 16, y: 72, facing: 'E' },
  { name: '过肩机位', x: 82, y: 40, facing: 'W' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 10) / 10;
}

const DEFAULT_POSITION = { x: 32, y: 52 };

export interface StagingCanvasModalProps {
  open: boolean;
  scene: ScriptScene | null;
  onClose: () => void;
}

export default function StagingCanvasModal({ open, scene, onClose }: StagingCanvasModalProps) {
  const bundle = useStudioStore((state) => state.bundle);
  const updateScene = useStudioStore((state) => state.updateScene);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [actors, setActors] = useState<StagingActorPlacement[]>([]);
  const [roomLabel, setRoomLabel] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manualText, setManualText] = useState<string | null>(null);
  const [customName, setCustomName] = useState('');
  const [customKind, setCustomKind] = useState<StagingActorKind>('prop');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);

  // Sync from scene whenever the modal opens or switches scene.
  useEffect(() => {
    if (!open || !scene) return;
    const saved = scene.staging;
    const placements = (saved?.placements ?? []).map((placement) => ({ ...placement }));
    setActors(placements);
    setRoomLabel((saved?.roomLabel ?? scene.location ?? '').trim());
    setSelectedId(placements.length > 0 ? placements[0].id : null);
    setError('');
    setSaving(false);
    setCustomName('');
    setCustomKind('prop');
    dragRef.current = null;
    if (saved && saved.blockingText) {
      const auto = buildStagingBlockingText({
        roomLabel: (saved.roomLabel ?? scene.location ?? '').trim() || undefined,
        placements,
        blockingText: '',
      });
      setManualText(saved.blockingText.trim() === auto.trim() ? null : saved.blockingText);
    } else {
      setManualText(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scene?.id]);

  // Escape to close + best-effort presence lock on the scene while staging.
  useEffect(() => {
    if (!open || !scene) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, scene, saving, onClose]);

  const autoBlockingText = useMemo(() => {
    return buildStagingBlockingText({
      roomLabel: roomLabel.trim() || undefined,
      placements: actors,
      blockingText: '',
    });
  }, [actors, roomLabel]);

  const blockingPreview = manualText !== null ? manualText : autoBlockingText;
  const selectedActor = actors.find((actor) => actor.id === selectedId) ?? null;

  const projectAssets = useMemo(() => {
    const assets = bundle?.assets ?? [];
    return assets
      .filter((asset) => asset.type === 'character' || asset.type === 'prop')
      .slice()
      .sort((a, b) => {
        const order: Record<string, number> = { character: 0, prop: 1, scene: 2 };
        return (order[a.type] ?? 9) - (order[b.type] ?? 9);
      });
  }, [bundle?.assets]);

  if (!open || !scene) return null;

  const nextPosition = (index: number, kind: StagingActorKind): { x: number; y: number } => {
    const base = DEFAULT_POSITION;
    if (kind === 'camera' && actors.length === 0) return { x: 50, y: 86 };
    const dx = ((index * 17) % 46) - 14;
    const dy = ((index * 11) % 26) - 10;
    return {
      x: clamp(Math.round(base.x + dx), 12, 88),
      y: clamp(Math.round(base.y + dy), 18, 84),
    };
  };

  const addPlacement = (placement: Omit<StagingActorPlacement, 'id'>) => {
    const id = makeId('stage');
    const next: StagingActorPlacement = { ...placement, id };
    setActors((prev) => [...prev, next]);
    setSelectedId(id);
    setManualText(null);
    setError('');
  };

  const handleAddAsset = (assetId: string) => {
    const asset = projectAssets.find((item) => item.id === assetId);
    if (!asset) return;
    if (actors.some((actor) => actor.assetId === asset.id)) {
      setSelectedId(actors.find((actor) => actor.assetId === asset.id)?.id ?? null);
      return;
    }
    const kind: StagingActorKind = asset.type === 'character' ? 'character' : 'prop';
    const pos = nextPosition(actors.length, kind);
    addPlacement({
      assetId: asset.id,
      name: asset.name,
      kind,
      x: pos.x,
      y: kind === 'prop' ? clamp(pos.y + 6, 18, 84) : pos.y,
      facing: kind === 'character' ? 'S' : 'N',
      posture: 'standing',
      anchorNote: '',
    });
  };

  const handleAddCamera = (preset: (typeof CAMERA_PRESETS)[number]) => {
    addPlacement({
      name: preset.name,
      kind: 'camera',
      x: preset.x,
      y: preset.y,
      facing: preset.facing,
      posture: 'standing',
      anchorNote: '',
    });
  };

  const handleAddCustom = () => {
    const name = customName.trim();
    if (!name) return;
    const pos = nextPosition(actors.length, customKind);
    addPlacement({
      name,
      kind: customKind,
      x: pos.x,
      y: pos.y,
      facing: customKind === 'character' ? 'S' : 'N',
      posture: 'standing',
      anchorNote: '',
    });
    setCustomName('');
  };

  const updateActor = (id: string, patch: Partial<StagingActorPlacement>) => {
    setActors((prev) => prev.map((actor) => (actor.id === id ? { ...actor, ...patch } : actor)));
  };

  const removeActor = (id: string) => {
    setActors((prev) => prev.filter((actor) => actor.id !== id));
    setSelectedId((prev) => (prev === id ? null : prev));
    setManualText(null);
  };

  const clearAll = () => {
    setActors([]);
    setSelectedId(null);
    setManualText(null);
    setError('');
  };

  const handleNodePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    actor: StagingActorPlacement,
  ) => {
    const stage = stageRef.current;
    if (!stage) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedId(actor.id);
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pointerX = ((event.clientX - rect.left) / rect.width) * 100;
    const pointerY = ((event.clientY - rect.top) / rect.height) * 100;
    dragRef.current = {
      id: actor.id,
      pointerId: event.pointerId,
      offsetX: pointerX - actor.x,
      offsetY: pointerY - actor.y,
    };
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture support is best-effort */
    }
  };

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || drag.pointerId !== event.pointerId) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = clamp(
      roundCoord(((event.clientX - rect.left) / rect.width) * 100 - drag.offsetX),
      4,
      96,
    );
    const y = clamp(
      roundCoord(((event.clientY - rect.top) / rect.height) * 100 - drag.offsetY),
      5,
      95,
    );
    setActors((prev) =>
      prev.map((actor) => (actor.id === drag.id ? { ...actor, x, y } : actor)),
    );
    setManualText(null);
  };

  const endDrag = (event?: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (event && drag.pointerId !== event.pointerId) return;
    const stage = stageRef.current;
    if (stage && event) {
      try {
        stage.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    }
    dragRef.current = null;
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (actors.length === 0) {
        await updateScene(scene.id, { staging: null });
        pushToast({ tone: 'success', title: '已清空开场站位', message: `${scene.heading || scene.location} 不再包含开场走位句` });
        onClose();
        return;
      }
      const cleanedPlacements = actors.map((actor) => ({
        ...actor,
        name: actor.name.trim() || `${ACTOR_KIND_META[actor.kind].label}节点`,
        x: roundCoord(clamp(actor.x, 0, 100)),
        y: roundCoord(clamp(actor.y, 0, 100)),
        anchorNote: actor.anchorNote?.trim() || undefined,
      }));
      const staging: SceneStaging = {
        roomLabel: roomLabel.trim() || undefined,
        placements: cleanedPlacements,
        blockingText: (manualText ?? buildStagingBlockingText({
          roomLabel: roomLabel.trim() || undefined,
          placements: cleanedPlacements,
          blockingText: '',
        })).trim(),
        updatedAt: new Date().toISOString(),
      };
      await updateScene(scene.id, { staging });
      pushToast({
        tone: 'success',
        title: '开场站位已保存',
        message: '开场走位句已同步写入场次，并会自动拼入该场次的分镜提示词',
      });
      onClose();
    } catch (err) {
      setError(messageOf(err, '保存开场站位失败，请稍后重试'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-[3px] sm:p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="modal-card max-w-6xl"
        role="dialog"
        aria-modal="true"
        aria-label="2D 开场站位调度画布"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-studio-border/80 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <MapPin className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="eyebrow flex items-center gap-2">
                <span>2D Blocking Canvas</span>
                <span className="timecode text-[9px] text-slate-500">
                  {actors.length} 个节点
                </span>
              </div>
              <h2 className="truncate text-base font-bold text-white">
                开场站位调度 · {scene.heading || scene.location || '未命名场次'}
              </h2>
              <p className="truncate text-[11px] text-slate-500">
                {scene.location || '未知场景'} · {scene.timeOfDay || '未设置时间'}
                {scene.staging?.updatedAt ? ' · 已保存过站位' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
            aria-label="关闭开场站位画布"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px] lg:items-start">
            {/* Left: canvas */}
            <div className="min-w-0 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="studio-label !mb-0 !text-[10px]">舞台区域</span>
                  <input
                    type="text"
                    value={roomLabel}
                    onChange={(event) => setRoomLabel(event.target.value)}
                    placeholder="空间标签（如：林家客厅 / 红木桌旁）"
                    className="studio-input !h-8 !w-56 max-w-full !py-1 !text-[11px]"
                  />
                </div>
                <span className="text-[10px] text-slate-600">
                  拖拽节点改变位置 · 上方为背景 / 下方为前景
                </span>
              </div>

              <div
                ref={stageRef}
                className="relative aspect-[16/10] w-full touch-none overflow-hidden rounded-2xl border border-studio-border bg-[#070c15] select-none"
                style={{
                  touchAction: 'none',
                  backgroundImage:
                    'linear-gradient(to bottom, rgba(56,189,248,0.06), rgba(8,12,22,0.15) 50%, rgba(251,191,36,0.06))',
                }}
                onPointerDown={(event) => {
                  if (event.target === event.currentTarget) setSelectedId(null);
                }}
                onPointerMove={handleStagePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                {/* Zone shading */}
                <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-cyan-400/[0.03]" />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-amber-400/[0.04]" />
                {/* Grid lines */}
                <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-slate-500/20" />
                <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-slate-500/20" />
                <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-slate-500/20" />
                <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-slate-500/20" />
                {/* Depth labels */}
                <div className="pointer-events-none absolute top-[15%] left-2 -translate-y-1/2 text-[9px] font-semibold tracking-widest text-cyan-300/55">
                  背景
                </div>
                <div className="pointer-events-none absolute top-[50%] left-2 -translate-y-1/2 text-[9px] font-semibold tracking-widest text-slate-500/80">
                  中景
                </div>
                <div className="pointer-events-none absolute top-[85%] left-2 -translate-y-1/2 text-[9px] font-semibold tracking-widest text-amber-300/60">
                  前景
                </div>
                {/* Horizontal labels */}
                <div className="pointer-events-none absolute top-1.5 left-[16.5%] -translate-x-1/2 text-[9px] font-semibold tracking-widest text-slate-600">
                  左
                </div>
                <div className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 text-[9px] font-semibold tracking-widest text-slate-600">
                  中
                </div>
                <div className="pointer-events-none absolute top-1.5 left-[83.5%] -translate-x-1/2 text-[9px] font-semibold tracking-widest text-slate-600">
                  右
                </div>

                {actors.length === 0 ? (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
                    <MapPin className="h-7 w-7 text-slate-700" />
                    <p className="text-xs font-semibold text-slate-500">
                      舞台还是空的
                    </p>
                    <p className="max-w-[260px] text-[10px] leading-4 text-slate-600">
                      从右侧一键添加项目角色 / 道具 / 机位，或添加自定义节点后拖拽摆位。
                    </p>
                  </div>
                ) : null}

                {/* Actor nodes */}
                {actors.map((actor) => {
                  const meta = ACTOR_KIND_META[actor.kind];
                  const ActorIcon = meta.icon;
                  const isSelected = actor.id === selectedId;
                  const isDragging = dragRef.current?.id === actor.id;
                  return (
                    <div
                      key={actor.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${meta.label} ${actor.name}`}
                      onPointerDown={(event) => handleNodePointerDown(event, actor)}
                      onDoubleClick={() => setSelectedId(actor.id)}
                      className="absolute flex -translate-x-1/2 -translate-y-1/2 cursor-grab flex-col items-center active:cursor-grabbing"
                      style={{
                        left: `${actor.x}%`,
                        top: `${actor.y}%`,
                        zIndex: isSelected ? 30 : 10,
                      }}
                    >
                      <div
                        className={cn(
                          'relative flex h-12 w-12 items-center justify-center rounded-full border-2 shadow-lg backdrop-blur-sm transition-[transform,box-shadow] sm:h-14 sm:w-14',
                          meta.ring,
                          isSelected && 'scale-110 ring-2 ring-amber-300/80 ring-offset-2 ring-offset-[#070c15]',
                          isDragging && 'ring-2 ring-amber-300/70 shadow-amber-500/30',
                        )}
                      >
                        {/* Facing arrow */}
                        <div
                          className="pointer-events-none absolute inset-0"
                          style={{ transform: `rotate(${FACING_ANGLE[actor.facing]}deg)` }}
                        >
                          <span className="absolute -top-2.5 left-1/2 flex h-4 w-4 -translate-x-1/2 items-center justify-center text-amber-300 drop-shadow">
                            <ChevronUp className="h-4 w-4" strokeWidth={3} />
                          </span>
                        </div>
                        <ActorIcon className="h-5 w-5 sm:h-6 sm:w-6" />
                        <span className="absolute -right-1 -bottom-1 rounded-full border border-studio-border bg-black/85 px-1 text-[8px] font-bold text-slate-300">
                          {STAGING_POSTURES.find((p) => p.value === actor.posture)?.label?.[0] ?? '站'}
                        </span>
                      </div>
                      <span
                        className={cn(
                          'mt-1.5 max-w-[86px] truncate rounded-md border bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold shadow',
                          isSelected
                            ? 'border-amber-300/60 text-amber-100'
                            : 'border-studio-border-soft text-slate-300',
                        )}
                      >
                        {actor.name}
                      </span>
                    </div>
                  );
                })}
              </div>

              {error ? (
                <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {error}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <UserRound className="h-3 w-3 text-amber-300" /> 角色
                </span>
                <span className="inline-flex items-center gap-1">
                  <Package className="h-3 w-3 text-cyan-300" /> 道具
                </span>
                <span className="inline-flex items-center gap-1">
                  <Video className="h-3 w-3 text-emerald-300" /> 机位
                </span>
                <span className="inline-flex items-center gap-1 text-amber-300/80">
                  <ChevronUp className="h-3 w-3" /> 旋转箭头 = 朝向
                </span>
                <span className="ml-auto">坐标范围：横 0–100% · 纵 0–100%</span>
              </div>
            </div>

            {/* Right: assets + inspector */}
            <div className="min-w-0 space-y-3 rounded-xl border border-studio-border-soft bg-black/20 p-3">
              {/* Add from project assets */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="studio-label !mb-0 !text-[10px]">从项目资产添加</span>
                  <span className="text-[10px] text-slate-600">{projectAssets.length} 项</span>
                </div>
                {projectAssets.length === 0 ? (
                  <p className="text-[10px] leading-4 text-slate-600">
                    项目还没有资产，可先到资产库创建，或直接在下方添加自定义节点。
                  </p>
                ) : (
                  <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {projectAssets.map((asset) => {
                      const kind: StagingActorKind =
                        asset.type === 'character' ? 'character' : 'prop';
                      const added = actors.some((actor) => actor.assetId === asset.id);
                      return (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => handleAddAsset(asset.id)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-semibold transition',
                            added
                              ? 'border-amber-400/50 bg-amber-400/12 text-amber-200'
                              : 'border-studio-border bg-studio-panel/60 text-slate-300 hover:border-amber-400/40 hover:text-amber-200',
                          )}
                          title={added ? '已在舞台上，点击选中' : `添加${ACTOR_KIND_META[kind].label}「${asset.name}」`}
                        >
                          {!added ? <Plus className="h-2.5 w-2.5" /> : null}
                          {asset.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Camera quick add */}
              <section className="space-y-2">
                <span className="studio-label !mb-0 !text-[10px]">快速添加机位</span>
                <div className="flex flex-wrap gap-1.5">
                  {CAMERA_PRESETS.map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => handleAddCamera(preset)}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-400/[0.08] px-2 py-1 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-400/15"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      {preset.name}
                    </button>
                  ))}
                </div>
              </section>

              {/* Custom node */}
              <section className="space-y-1.5">
                <span className="studio-label !mb-0 !text-[10px]">添加自定义节点</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customName}
                    onChange={(event) => setCustomName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        handleAddCustom();
                      }
                    }}
                    placeholder="节点名称，如：红木桌 / 保镖"
                    className="studio-input !h-8 min-w-0 flex-1 !py-1 !text-[11px]"
                  />
                  <select
                    value={customKind}
                    onChange={(event) => setCustomKind(event.target.value as StagingActorKind)}
                    className="studio-input !h-8 !w-auto !py-1 !text-[11px]"
                    aria-label="自定义节点类型"
                  >
                    <option value="character">角色</option>
                    <option value="prop">道具</option>
                    <option value="camera">机位</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddCustom}
                    disabled={!customName.trim()}
                    className="btn btn-secondary btn-xs shrink-0"
                  >
                    <Plus className="h-3 w-3" />
                    添加
                  </button>
                </div>
              </section>

              <div className="h-px bg-studio-border-soft" />

              {/* Selected inspector */}
              {selectedActor ? (
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold',
                          ACTOR_KIND_META[selectedActor.kind].chip,
                        )}
                      >
                        {ACTOR_KIND_META[selectedActor.kind].label}
                      </span>
                      <span className="timecode text-[10px] text-slate-500">
                        ({selectedActor.x.toFixed(0)}%, {selectedActor.y.toFixed(0)}%)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeActor(selectedActor.id)}
                      className="btn btn-ghost btn-xs !text-rose-300 hover:!bg-rose-500/10"
                      title="从舞台移除该节点"
                    >
                      <Trash2 className="h-3 w-3" />
                      移除
                    </button>
                  </div>

                  <label className="block">
                    <span className="studio-label !text-[10px]">节点名称</span>
                    <input
                      type="text"
                      value={selectedActor.name}
                      onChange={(event) =>
                        updateActor(selectedActor.id, { name: event.target.value })
                      }
                      className="studio-input !h-8 !py-1 !text-[11px]"
                    />
                  </label>

                  <label className="block">
                    <span className="studio-label !text-[10px]">节点类型</span>
                    <select
                      value={selectedActor.kind}
                      onChange={(event) =>
                        updateActor(selectedActor.id, {
                          kind: event.target.value as StagingActorKind,
                        })
                      }
                      className="studio-input !h-8 !py-1 !text-[11px]"
                    >
                      <option value="character">角色</option>
                      <option value="prop">道具</option>
                      <option value="camera">机位</option>
                    </select>
                  </label>

                  <div>
                    <span className="studio-label !text-[10px]">姿势 Posture</span>
                    <div className="grid grid-cols-5 gap-1">
                      {STAGING_POSTURES.map((posture) => (
                        <button
                          key={posture.value}
                          type="button"
                          onClick={() =>
                            updateActor(selectedActor.id, { posture: posture.value })
                          }
                          className={cn(
                            'rounded-md border px-1 py-1.5 text-[10px] font-semibold transition',
                            selectedActor.posture === posture.value
                              ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                              : 'border-studio-border bg-studio-panel/50 text-slate-400 hover:text-slate-200',
                          )}
                        >
                          {posture.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="studio-label !text-[10px]">朝向 Facing（8 方向）</span>
                    <div className="mx-auto grid w-[174px] grid-cols-3 grid-rows-3 gap-1">
                      {STAGING_FACINGS.map((facing) => {
                        const cell = FACING_CELL[facing.value];
                        const active = selectedActor.facing === facing.value;
                        return (
                          <button
                            key={facing.value}
                            type="button"
                            onClick={() =>
                              updateActor(selectedActor.id, { facing: facing.value })
                            }
                            style={{ gridColumn: cell.col, gridRow: cell.row }}
                            className={cn(
                              'flex h-11 flex-col items-center justify-center gap-0.5 rounded-md border text-[9px] font-semibold transition',
                              active
                                ? 'border-amber-400/65 bg-amber-400/15 text-amber-200'
                                : 'border-studio-border bg-studio-panel/50 text-slate-400 hover:text-slate-200',
                            )}
                            title={`${facing.label}（${facing.labelEn}）`}
                          >
                            <ChevronUp
                              className="h-3 w-3"
                              style={{
                                transform: `rotate(${FACING_ANGLE[facing.value]}deg)`,
                              }}
                            />
                            {facing.value}
                          </button>
                        );
                      })}
                      <div className="col-start-2 row-start-2 flex items-center justify-center rounded-full border border-studio-border-soft bg-black/40 text-[9px] text-slate-600">
                        {selectedActor.kind === 'character'
                          ? selectedActor.name.slice(0, 1) || '人'
                          : selectedActor.kind === 'camera'
                            ? '机'
                            : '物'}
                      </div>
                    </div>
                  </div>

                  <label className="block">
                    <span className="studio-label !text-[10px]">锚点备注（如：坐在红木桌左侧）</span>
                    <input
                      type="text"
                      value={selectedActor.anchorNote ?? ''}
                      onChange={(event) =>
                        updateActor(selectedActor.id, { anchorNote: event.target.value })
                      }
                      placeholder="补充与道具 / 环境的相对关系"
                      className="studio-input !h-8 !py-1 !text-[11px]"
                    />
                  </label>
                </section>
              ) : (
                <div className="rounded-lg border border-dashed border-studio-border bg-studio-panel/30 px-3 py-5 text-center text-[11px] text-slate-500">
                  点击舞台上的节点，或从上方添加节点后，在这里调节姿势、朝向与锚点备注。
                </div>
              )}
            </div>
          </div>

          {/* Blocking text preview / manual tuning */}
          <section className="panel-inset space-y-2 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="studio-label !mb-0 flex items-center gap-1.5 !text-[10px]">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                开场走位句预览（buildStagingBlockingText 实时生成）
              </span>
              <div className="flex items-center gap-1.5">
                {manualText !== null ? (
                  <>
                    <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[9px] font-bold text-amber-200">
                      已手动微调
                    </span>
                    <button
                      type="button"
                      onClick={() => setManualText(null)}
                      className="btn btn-secondary btn-xs !py-0.5"
                      title="丢弃手动修改，恢复为自动生成的走位句"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复自动生成
                    </button>
                  </>
                ) : (
                  <span className="rounded-full border border-emerald-400/30 bg-emerald-400/[0.08] px-2 py-0.5 text-[9px] font-bold text-emerald-200">
                    自动同步中
                  </span>
                )}
              </div>
            </div>
            <textarea
              value={blockingPreview}
              onChange={(event) => setManualText(event.target.value)}
              rows={3}
              placeholder="添加角色 / 道具 / 机位并摆位后，这里会自动生成标准中文开场走位句；也可以手动微调。"
              className="studio-input min-h-[76px] resize-y text-[12px] leading-6"
            />
            <div className="flex items-center justify-between text-[10px] text-slate-600">
              <span>
                保存后会写入场次 `staging.blockingText`，并在首帧 / 视频提示词编译时自动带上。
              </span>
              <span className="timecode">{blockingPreview.length} 字</span>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-studio-border/80 bg-black/25 px-5 py-3.5">
          <div className="flex items-center gap-2 text-[10px] text-slate-500">
            <span className="timecode rounded border border-studio-border-soft px-1.5 py-0.5">
              {scene.heading || scene.location || '未命名场次'}
            </span>
            <span>· 拖拽节点 / 触控均可丝滑摆位</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={clearAll}
              disabled={saving || actors.length === 0}
              className="btn btn-secondary btn-sm !text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空舞台
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="btn btn-secondary btn-sm"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="btn btn-primary btn-sm"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? '保存中…' : '保存站位到场次'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
