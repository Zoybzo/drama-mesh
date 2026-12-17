import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Columns3,
  GripVertical,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Lock,
  LockOpen,
  MessageSquare,
  Mic,
  Network,
  Plus,
  Sparkles,
  Table2,
  UserCheck,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import {
  CAMERA_MOVES,
  SHOT_SIZES,
  SHOT_STATUSES,
  formatTimecode,
  type Asset,
  type AssetType,
  type BatchDryRunPreview,
  type BatchShotTarget,
  type CameraMove,
  type CreateShotInput,
  type EntityLock,
  type Episode,
  type PeerPresence,
  type ProjectBundle,
  type Shot,
  type ShotSize,
  type ShotStatus,
  type StudioRole,
} from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { previewBatchShots } from '../lib/api-director';
import { listEpisodeRenderJobs, useStudioStore } from '../store/useStudioStore';
import {
  STATUS_UI,
  aspectShortLabel,
  assetTypeLabel,
  cameraMoveLabel,
  cn,
  formatMemberTag,
  formatShortDuration,
  initialsOf,
  messageOf,
  roleColor,
  shotSizeLabel,
  shotStatusLabel,
} from '../lib/ui';
import BatchDryRunModal from './BatchDryRunModal';
import InfiniteCanvasView from './InfiniteCanvasView';
import ShotInspector from './ShotInspector';

type ViewMode = 'grid' | 'canvas' | 'table' | 'kanban';
type StatusFilter = 'all' | ShotStatus;

const VIEWS: Array<{ value: ViewMode; label: string; icon: typeof LayoutGrid }> = [
  { value: 'grid', label: '九宫格', icon: LayoutGrid },
  { value: 'canvas', label: '无限画布', icon: Network },
  { value: 'table', label: '导演表', icon: Table2 },
  { value: 'kanban', label: '分工看板', icon: Columns3 },
];

const ASSET_ACCENT: Record<AssetType, string> = {
  character: '#F59E0B',
  scene: '#22D3EE',
  prop: '#A78BFA',
};

const TRANSITIONS = [
  { value: 'cut', label: '硬切 Cut' },
  { value: 'fade', label: '淡入淡出 Fade' },
  { value: 'dissolve', label: '叠化 Dissolve' },
  { value: 'wipe', label: '划像 Wipe' },
  { value: 'whip_pan', label: '甩镜 Whip Pan' },
  { value: 'match_cut', label: '匹配剪辑 Match Cut' },
  { value: 'zoom', label: '变焦 Zoom' },
];

function aspectCss(ratio: string): string {
  return ratio.replace(':', ' / ');
}

function clampDuration(raw: string): number {
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 4;
  return Math.round(Math.min(120, Math.max(0.5, value)) * 10) / 10;
}

function assigneeKey(shot: Shot): string {
  return shot.assigneeName
    ? `${shot.assigneeRole ?? ''}|${shot.assigneeName}`
    : 'unassigned';
}

export default function StoryboardDesk() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const selectedShotId = useStudioStore((state) => state.selectedShotId);
  const peers = useStudioStore((state) => state.peers);
  const locks = useStudioStore((state) => state.locks);
  const identity = useStudioStore((state) => state.identity);

  const selectShot = useStudioStore((state) => state.selectShot);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const createShot = useStudioStore((state) => state.createShot);
  const updateShot = useStudioStore((state) => state.updateShot);
  const generateShotFrame = useStudioStore((state) => state.generateShotFrame);
  const generateShotVideo = useStudioStore((state) => state.generateShotVideo);
  const reorderShots = useStudioStore((state) => state.reorderShots);
  const claimShot = useStudioStore((state) => state.claimShot);
  const acquireLock = useStudioStore((state) => state.acquireLock);
  const startBatchGenerateShots = useStudioStore((state) => state.startBatchGenerateShots);
  const retryFailedRenderJob = useStudioStore((state) => state.retryFailedRenderJob);
  const loadEpisodeJobs = useStudioStore((state) => state.loadEpisodeJobs);
  const renderJobs = useStudioStore((state) => state.renderJobs);
  const pushToast = useStudioStore((state) => state.pushToast);
  const [batchBusy, setBatchBusy] = useState<BatchShotTarget | null>(null);
  const [dryRun, setDryRun] = useState<{
    target: BatchShotTarget;
    preview: BatchDryRunPreview;
  } | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  const [view, setView] = useState<ViewMode>('grid');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverShotId, setDragOverShotId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<ShotStatus | null>(null);
  const dragEndAtRef = useRef(0);

  const episode = useMemo(() => {
    if (!bundle) return null;
    return (
      bundle.episodes.find((item) => item.id === activeEpisodeId) ??
      bundle.episodes[0] ??
      null
    );
  }, [bundle, activeEpisodeId]);

  useEffect(() => {
    if (episode && episode.id !== activeEpisodeId) {
      setActiveEpisodeId(episode.id);
    }
  }, [episode, activeEpisodeId, setActiveEpisodeId]);

  useEffect(() => {
    if (view === 'kanban' && statusFilter !== 'all') {
      setStatusFilter('all');
    }
  }, [view, statusFilter]);

  const episodeShots = useMemo(() => {
    if (!bundle || !episode) return [];
    return bundle.shots
      .filter((shot) => shot.episodeId === episode.id)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  }, [bundle, episode]);

  const episodeScenes = useMemo(() => {
    if (!bundle || !episode) return [];
    return bundle.scenes
      .filter((scene) => scene.episodeId === episode.id)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  }, [bundle, episode]);

  const assetMap = useMemo(() => {
    const map = new Map<string, Asset>();
    for (const asset of bundle?.assets ?? []) map.set(asset.id, asset);
    return map;
  }, [bundle]);

  const sortedAssets = useMemo(() => {
    const order: Record<AssetType, number> = { character: 0, scene: 1, prop: 2 };
    return [...(bundle?.assets ?? [])].sort(
      (a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name),
    );
  }, [bundle]);

  const episodeShotIdSet = useMemo(
    () => new Set(episodeShots.map((shot) => shot.id)),
    [episodeShots],
  );

  useEffect(() => {
    if (episode?.id) void loadEpisodeJobs(episode.id);
  }, [episode?.id, loadEpisodeJobs]);

  const shotNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    episodeShots.forEach((shot, index) => map.set(shot.id, index + 1));
    return map;
  }, [episodeShots]);

  const activeBatchJobs = useMemo(
    () =>
      listEpisodeRenderJobs(renderJobs, episode?.id).filter(
        (job) =>
          (job.type === 'batch_frames' ||
            job.type === 'batch_videos' ||
            job.type === 'batch_audio') &&
          (job.status === 'queued' || job.status === 'running'),
      ),
    [renderJobs, episode?.id],
  );

  const failedBatchJobs = useMemo(
    () =>
      listEpisodeRenderJobs(renderJobs, episode?.id).filter(
        (job) =>
          (job.type === 'batch_frames' ||
            job.type === 'batch_videos' ||
            job.type === 'batch_audio') &&
          (job.status === 'failed' || job.status === 'completed') &&
          (job.failedItemIds?.length ?? 0) > 0,
      ),
    [renderJobs, episode?.id],
  );

  const unresolvedPinsByShot = useMemo(() => {
    const map = new Map<string, number>();
    for (const pin of bundle?.pins ?? []) {
      if (pin.resolved) continue;
      if (!episodeShotIdSet.has(pin.shotId)) continue;
      map.set(pin.shotId, (map.get(pin.shotId) ?? 0) + 1);
    }
    return map;
  }, [bundle, episodeShotIdSet]);

  const lockByShot = useMemo(() => {
    const map = new Map<string, EntityLock>();
    for (const lock of locks) {
      if (lock.entityType !== 'shot') continue;
      if (lock.clientId === identity.clientId) continue;
      map.set(lock.entityId, lock);
    }
    return map;
  }, [locks, identity.clientId]);

  const viewersByShot = useMemo(() => {
    const map = new Map<string, PeerPresence[]>();
    for (const peer of peers) {
      if (peer.clientId === identity.clientId) continue;
      if (peer.activeEntityType !== 'shot' || !peer.activeEntityId) continue;
      const list = map.get(peer.activeEntityId) ?? [];
      list.push(peer);
      map.set(peer.activeEntityId, list);
    }
    return map;
  }, [peers, identity.clientId]);

  const assigneeOptions = useMemo(() => {
    const map = new Map<string, { key: string; name: string; role: StudioRole | null }>();
    for (const shot of episodeShots) {
      if (!shot.assigneeName) continue;
      const key = assigneeKey(shot);
      if (!map.has(key)) {
        map.set(key, {
          key,
          name: shot.assigneeName,
          role: shot.assigneeRole ?? null,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [episodeShots]);

  const filteredShots = useMemo(() => {
    return episodeShots.filter((shot) => {
      if (statusFilter !== 'all' && shot.status !== statusFilter) return false;
      if (assigneeFilter !== 'all' && assigneeKey(shot) !== assigneeFilter) return false;
      return true;
    });
  }, [episodeShots, statusFilter, assigneeFilter]);

  const stats = useMemo(() => {
    const total = episodeShots.length;
    const totalDuration = episodeShots.reduce((sum, shot) => sum + shot.durationSec, 0);
    const approved = episodeShots.filter((shot) => shot.status === 'approved').length;
    const frames = episodeShots.filter((shot) => Boolean(shot.startFrameUrl)).length;
    const videos = episodeShots.filter((shot) => Boolean(shot.videoUrl)).length;
    const audios = episodeShots.filter(
      (shot) => Boolean(shot.audioUrl) || !shot.dialogue.trim(),
    ).length;
    const approvalRate = total > 0 ? Math.round((approved / total) * 100) : 0;
    const unresolvedPins = Array.from(unresolvedPinsByShot.values()).reduce(
      (sum, count) => sum + count,
      0,
    );
    return {
      total,
      totalDuration,
      approved,
      approvalRate,
      unresolvedPins,
      frames,
      videos,
      audios,
    };
  }, [episodeShots, unresolvedPinsByShot]);

  const filtersActive = statusFilter !== 'all' || assigneeFilter !== 'all';
  const resetFilters = () => {
    setStatusFilter('all');
    setAssigneeFilter('all');
  };
  const showCanvas =
    view === 'canvas' &&
    Boolean(episode) &&
    episodeShots.length > 0 &&
    filteredShots.length > 0;

  if (!bundle) return null;

  const project = bundle.project;
  const ratio = aspectCss(project.aspectRatio);
  const selectedShot = selectedShotId
    ? bundle.shots.find((shot) => shot.id === selectedShotId) ?? null
    : null;

  const openShot = (shot: Shot) => {
    if (Date.now() - dragEndAtRef.current < 140) return;
    selectShot(shot.id);
  };

  const handleBatchGenerate = async (target: BatchShotTarget) => {
    if (!episode || batchBusy) return;
    setBatchBusy(target);
    try {
      const { preview } = await previewBatchShots(episode.id, {
        target,
        onlyMissing: true,
      });
      setDryRun({ target, preview });
    } catch (error) {
      pushToast({
        tone: 'error',
        title: '预算预览失败',
        message: messageOf(error, '无法获取批量任务预览，请稍后重试'),
      });
    } finally {
      setBatchBusy(null);
    }
  };

  const handleConfirmBatch = async () => {
    if (!episode || !dryRun || batchBusy) return;
    setBatchBusy(dryRun.target);
    try {
      const job = await startBatchGenerateShots(episode.id, {
        target: dryRun.target,
        onlyMissing: true,
      });
      if (job) setDryRun(null);
    } finally {
      setBatchBusy(null);
    }
  };

  const handleRetryFailedJob = async (jobId: string) => {
    if (retryingJobId) return;
    setRetryingJobId(jobId);
    await retryFailedRenderJob(jobId);
    setRetryingJobId(null);
  };

  const handleClaim = async (event: ReactMouseEvent, shot: Shot) => {
    event.stopPropagation();
    if (claimingId || lockByShot.has(shot.id)) return;
    setClaimingId(shot.id);
    await claimShot(shot.id);
    setClaimingId(null);
  };

  const handleDragStart = (event: ReactDragEvent, shot: Shot) => {
    setDraggingId(shot.id);
    setDragOverShotId(null);
    setDragOverColumn(null);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', shot.id);
  };

  const handleDragEnd = () => {
    dragEndAtRef.current = Date.now();
    setDraggingId(null);
    setDragOverShotId(null);
    setDragOverColumn(null);
  };

  const handleDropOnShot = async (
    event: ReactDragEvent,
    target: Shot,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const sourceId = event.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDragOverShotId(null);
    setDragOverColumn(null);
    if (!sourceId || sourceId === target.id || !episode) return;
    const orderedIds = episodeShots.map((shot) => shot.id);
    const from = orderedIds.indexOf(sourceId);
    const to = orderedIds.indexOf(target.id);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...orderedIds];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    const ok = await reorderShots(episode.id, next);
    if (ok) {
      pushToast({ tone: 'success', message: '镜头顺序已重排并实时同步给全剧组' });
    }
  };

  const handleDragOverShot = (event: ReactDragEvent, shot: Shot) => {
    if (!draggingId || draggingId === shot.id) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverShotId !== shot.id) setDragOverShotId(shot.id);
  };

  const handleDropOnColumn = async (event: ReactDragEvent, status: ShotStatus) => {
    event.preventDefault();
    const sourceId = event.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDragOverColumn(null);
    setDragOverShotId(null);
    if (!sourceId) return;
    const shot = episodeShots.find((item) => item.id === sourceId);
    if (!shot || shot.status === status) return;
    const lock = lockByShot.get(shot.id);
    if (lock) {
      pushToast({
        tone: 'warning',
        title: '镜头已被锁定',
        message: `${formatMemberTag(lock.holderRole, lock.holderName)} 正在编辑此镜头，暂时无法流转状态。`,
      });
      return;
    }
    await updateShot(
      shot.id,
      { status },
      {
        successMessage: `镜头「${shot.title}」已流转至「${shotStatusLabel(status)}」并同步全剧组`,
      },
    );
  };

  const handleColumnDragOver = (event: ReactDragEvent, status: ShotStatus) => {
    if (!draggingId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverColumn !== status) setDragOverColumn(status);
  };

  const handleColumnDragLeave = (
    event: ReactDragEvent<HTMLDivElement>,
    status: ShotStatus,
  ) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    if (dragOverColumn === status) setDragOverColumn(null);
  };

  const handleTakeover = async (event: ReactMouseEvent, shot: Shot) => {
    event.stopPropagation();
    if (identity.role !== 'director') {
      pushToast({ tone: 'warning', message: '仅导演角色可强制接管镜头编辑权。' });
      return;
    }
    const sent = acquireLock('shot', shot.id, true);
    if (!sent) {
      pushToast({ tone: 'warning', message: '实时协作未连接，无法接管编辑锁。' });
    }
  };

  const gridCols =
    project.aspectRatio === '16:9'
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
      : project.aspectRatio === '3:4'
        ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6';

  const renderLockStrip = (shot: Shot, compact = false) => {
    const lock = lockByShot.get(shot.id);
    const viewers = viewersByShot.get(shot.id) ?? [];
    if (lock) {
      return (
        <div
          className={cn(
            'flex items-center gap-1.5 border-b px-2.5 font-semibold',
            compact ? 'py-1 text-[9px]' : 'py-1.5 text-[10px]',
          )}
          style={{
            borderColor: `${lock.holderColor}44`,
            backgroundColor: `${lock.holderColor}18`,
            color: lock.holderColor,
          }}
        >
          <span
            className="live-dot shrink-0"
            style={{ backgroundColor: lock.holderColor }}
          />
          <span className="min-w-0 flex-1 truncate">
            {formatMemberTag(lock.holderRole, lock.holderName)} 正在编辑
          </span>
          {identity.role === 'director' ? (
            <button
              type="button"
              onClick={(event) => void handleTakeover(event, shot)}
              className="inline-flex shrink-0 items-center gap-0.5 rounded border border-white/15 bg-black/30 px-1 py-0.5 text-[9px] font-bold text-white hover:bg-black/50"
              title="导演强制接管此镜头编辑锁"
            >
              <LockOpen className="h-2.5 w-2.5" />
              接管
            </button>
          ) : (
            <Lock className="h-2.5 w-2.5 shrink-0 opacity-80" />
          )}
        </div>
      );
    }
    if (viewers.length > 0) {
      return (
        <div
          className={cn(
            'flex items-center gap-1.5 border-b border-cyan-400/15 bg-cyan-400/[0.05] px-2.5 text-cyan-200/85',
            compact ? 'py-1 text-[9px]' : 'py-1.5 text-[10px]',
          )}
        >
          <span className="live-dot shrink-0 bg-cyan-400" />
          <span className="min-w-0 truncate">
            {viewers
              .slice(0, 2)
              .map((peer) => formatMemberTag(peer.role, peer.name))
              .join('、')}
            {viewers.length > 2 ? ` 等 ${viewers.length} 人` : ''} 正在查看
          </span>
        </div>
      );
    }
    return null;
  };

  const renderAssignee = (shot: Shot, compact = false) => {
    if (!shot.assigneeName) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
          <span className="flex h-4 w-4 items-center justify-center rounded-full border border-dashed border-studio-border text-[8px] text-slate-600">
            ?
          </span>
          未认领
        </span>
      );
    }
    const color = shot.assigneeRole ? roleColor(shot.assigneeRole) : '#94A3B8';
    return (
      <span
        className="inline-flex min-w-0 items-center gap-1.5 rounded-full border py-0.5 pr-1.5 pl-0.5"
        style={{
          borderColor: `${color}55`,
          backgroundColor: `${color}14`,
          color,
        }}
        title={formatMemberTag(shot.assigneeRole, shot.assigneeName)}
      >
        <span
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[8px] font-bold text-black"
          style={{ backgroundColor: color }}
        >
          {initialsOf(shot.assigneeName)}
        </span>
        <span className={cn('truncate font-semibold', compact ? 'text-[9px]' : 'text-[10px]')}>
          {formatMemberTag(shot.assigneeRole, shot.assigneeName)}
        </span>
      </span>
    );
  };

  const renderClaimButton = (shot: Shot, small = false) => {
    const isMine =
      shot.assigneeName === identity.name && shot.assigneeRole === identity.role;
    const locked = lockByShot.has(shot.id);
    const busy = claimingId === shot.id;
    if (isMine) {
      return (
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1 font-semibold text-emerald-300',
            small ? 'text-[9px]' : 'text-[10px]',
          )}
        >
          <UserCheck className={small ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
          我的
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={(event) => void handleClaim(event, shot)}
        disabled={busy || locked}
        title={locked ? '镜头正被他人锁定，无法认领' : '认领此镜头'}
        className={cn(
          'inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-400/40 bg-amber-400/10 font-semibold text-amber-200 transition hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40',
          small ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]',
        )}
      >
        {busy ? (
          <Loader2 className={cn('animate-spin', small ? 'h-2.5 w-2.5' : 'h-3 w-3')} />
        ) : (
          <UserPlus className={small ? 'h-2.5 w-2.5' : 'h-3 w-3'} />
        )}
        {busy ? '认领中' : '认领'}
      </button>
    );
  };

  const renderGrid = () => (
    <div className={cn('grid gap-3.5', gridCols)}>
      {filteredShots.map((shot, index) => {
        const shotNumber = shotNumberMap.get(shot.id) ?? 0;
        const lock = lockByShot.get(shot.id);
        const unresolved = unresolvedPinsByShot.get(shot.id) ?? 0;
        const isDragging = draggingId === shot.id;
        const isDragOver = dragOverShotId === shot.id;
        return (
          <article
            key={shot.id}
            draggable
            onDragStart={(event) => handleDragStart(event, shot)}
            onDragEnd={handleDragEnd}
            onDragOver={(event) => handleDragOverShot(event, shot)}
            onDragLeave={() => {
              if (dragOverShotId === shot.id) setDragOverShotId(null);
            }}
            onDrop={(event) => void handleDropOnShot(event, shot)}
            onClick={() => openShot(shot)}
            className={cn(
              'group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-studio-panel/85 shadow-[0_14px_36px_-24px_rgba(0,0,0,0.95)] transition duration-200 hover:-translate-y-0.5 hover:bg-studio-raised/80',
              lock ? '' : 'border-studio-border/85 hover:border-amber-400/45',
              isDragging ? 'scale-[0.98] opacity-35' : '',
              isDragOver ? 'ring-2 ring-amber-400/75 ring-offset-2 ring-offset-studio-bg' : '',
            )}
            style={
              lock
                ? {
                    borderColor: `${lock.holderColor}88`,
                    boxShadow: `0 0 0 1px ${lock.holderColor}33, 0 18px 40px -24px ${lock.holderColor}aa`,
                  }
                : undefined
            }
          >
            <div
              className="relative w-full overflow-hidden bg-black"
              style={{ aspectRatio: ratio }}
            >
              {shot.startFrameUrl ? (
                <img
                  src={mediaUrl(shot.startFrameUrl)}
                  alt={shot.title}
                  loading="lazy"
                  draggable={false}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[radial-gradient(circle_at_50%_28%,rgba(245,158,11,0.14),transparent_62%),linear-gradient(160deg,#0b0f17,#171d2c)] text-slate-600">
                  <Clapperboard className="h-7 w-7 opacity-55" />
                  <span className="text-[9px] tracking-[0.2em] text-slate-600 uppercase">
                    No Frame
                  </span>
                </div>
              )}

              <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/80 via-black/25 to-transparent" />

              <div className="absolute top-2 left-2 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/65 px-1.5 py-0.5 backdrop-blur-sm">
                  <GripVertical className="h-3 w-3 text-slate-500" />
                  <span className="timecode text-[10px] font-bold text-amber-200">
                    #{String(shotNumber).padStart(2, '0')}
                  </span>
                </span>
                {shot.groupId ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/25 px-1.5 py-0.5 font-mono text-[9px] font-bold text-violet-100 backdrop-blur-sm"
                    title={`多镜合生分组 ${shot.groupId}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-violet-300" />
                    {shot.groupId}
                  </span>
                ) : null}
                {shot.videoUrl ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200 backdrop-blur-sm"
                    title="已生成镜头视频"
                  >
                    <Video className="h-2.5 w-2.5" />
                    视频
                  </span>
                ) : null}
                {shot.audioUrl ? (
                  <span
                    className="inline-flex items-center justify-center rounded-md border border-emerald-400/30 bg-black/65 p-1 text-emerald-200 backdrop-blur-sm"
                    title="已生成角色配音"
                  >
                    <Mic className="h-2.5 w-2.5" />
                  </span>
                ) : null}
              </div>

              <div className="absolute top-2 right-2 flex flex-col items-end gap-1">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-bold backdrop-blur-sm',
                    STATUS_UI[shot.status].badge,
                  )}
                >
                  <span
                    className={cn('h-1.5 w-1.5 rounded-full', STATUS_UI[shot.status].dot)}
                  />
                  {shotStatusLabel(shot.status)}
                </span>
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

              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/95 via-black/55 to-transparent px-2 pt-8 pb-2">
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

            {renderLockStrip(shot)}

            <div className="flex flex-1 flex-col gap-1.5 p-2.5">
              <h3 className="line-clamp-1 text-xs font-bold text-slate-100">
                {shot.title}
              </h3>
              <p className="line-clamp-1 text-[10px] leading-4 text-slate-500">
                {shot.visualPrompt || shot.dialogue || '尚未填写画面提示词'}
              </p>
              <div className="mt-auto flex items-center justify-between gap-1.5 pt-1.5">
                <div className="min-w-0">{renderAssignee(shot)}</div>
                {renderClaimButton(shot)}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );

  const renderTable = () => (
    <div className="panel overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1180px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-studio-border bg-black/30 text-[10px] tracking-wider text-slate-500 uppercase">
              <th className="px-3 py-2.5 font-semibold">镜号</th>
              <th className="px-3 py-2.5 font-semibold">缩略图</th>
              <th className="px-3 py-2.5 font-semibold">景别 / 运镜</th>
              <th className="px-3 py-2.5 font-semibold">时长</th>
              <th className="px-3 py-2.5 font-semibold">画面提示词</th>
              <th className="px-3 py-2.5 font-semibold">对白</th>
              <th className="px-3 py-2.5 font-semibold">绑定 @资产</th>
              <th className="px-3 py-2.5 font-semibold">负责人</th>
              <th className="px-3 py-2.5 font-semibold">状态</th>
              <th className="px-3 py-2.5 text-right font-semibold">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-studio-border-soft/70">
            {filteredShots.map((shot) => {
              const shotNumber = shotNumberMap.get(shot.id) ?? 0;
              const lock = lockByShot.get(shot.id);
              const unresolved = unresolvedPinsByShot.get(shot.id) ?? 0;
              const viewers = viewersByShot.get(shot.id) ?? [];
              const isDragOver = dragOverShotId === shot.id;
              const speaker = shot.speakerAssetId
                ? assetMap.get(shot.speakerAssetId)
                : null;
              return (
                <tr
                  key={shot.id}
                  draggable
                  onDragStart={(event) => handleDragStart(event, shot)}
                  onDragEnd={handleDragEnd}
                  onDragOver={(event) => handleDragOverShot(event, shot)}
                  onDragLeave={() => {
                    if (dragOverShotId === shot.id) setDragOverShotId(null);
                  }}
                  onDrop={(event) => void handleDropOnShot(event, shot)}
                  onClick={() => openShot(shot)}
                  className={cn(
                    'cursor-pointer align-top transition hover:bg-studio-raised/50',
                    draggingId === shot.id ? 'opacity-40' : '',
                    isDragOver ? 'bg-amber-400/[0.06] outline outline-1 outline-amber-400/60' : '',
                  )}
                  style={
                    lock
                      ? {
                          boxShadow: `inset 3px 0 0 ${lock.holderColor}`,
                          backgroundColor: `${lock.holderColor}0a`,
                        }
                      : undefined
                  }
                >
                  <td className="px-3 py-3 whitespace-nowrap">
                    <div className="timecode flex items-center gap-1 text-xs font-bold text-amber-200">
                      <GripVertical className="h-3 w-3 cursor-grab text-slate-600" />
                      #{String(shotNumber).padStart(2, '0')}
                    </div>
                    {shot.groupId ? (
                      <div className="mt-1">
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-violet-400/45 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-violet-100"
                          title={`多镜合生分组 ${shot.groupId}`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-violet-300" />
                          {shot.groupId}
                        </span>
                      </div>
                    ) : null}
                    {unresolved > 0 ? (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200">
                        <MessageSquare className="h-2.5 w-2.5" />
                        {unresolved}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <div
                      className="relative h-14 w-20 overflow-hidden rounded-lg border border-studio-border bg-black"
                      style={{ aspectRatio: ratio }}
                    >
                      {shot.startFrameUrl ? (
                        <img
                          src={mediaUrl(shot.startFrameUrl)}
                          alt={shot.title}
                          loading="lazy"
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-600">
                          <Clapperboard className="h-4 w-4" />
                        </div>
                      )}
                      {shot.videoUrl ? (
                        <span className="absolute right-1 bottom-1 inline-flex items-center gap-0.5 rounded bg-black/75 px-1 py-0.5 text-[8px] font-semibold text-cyan-200">
                          <Video className="h-2 w-2" />
                          VIDEO
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <div className="font-semibold text-slate-200">
                      {shotSizeLabel(shot.shotSize)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {cameraMoveLabel(shot.cameraMove)}
                    </div>
                  </td>
                  <td className="timecode px-3 py-3 whitespace-nowrap text-slate-300">
                    {shot.durationSec.toFixed(1)}s
                  </td>
                  <td className="max-w-[280px] px-3 py-3">
                    <div className="line-clamp-1 font-semibold text-slate-100">
                      {shot.title}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-slate-400">
                      {shot.visualPrompt || '—'}
                    </div>
                  </td>
                  <td className="max-w-[200px] px-3 py-3">
                    {shot.dialogue ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="rounded border border-amber-400/25 bg-amber-400/10 px-1.5 py-px text-[9px] font-semibold text-amber-200">
                            {speaker ? speaker.name : '旁白'}
                          </span>
                          {shot.emotion ? (
                            <span className="text-[9px] text-slate-500">
                              {shot.emotion}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-slate-300">
                          “{shot.dialogue}”
                        </div>
                      </>
                    ) : (
                      <span className="text-[10px] text-slate-600">—</span>
                    )}
                  </td>
                  <td className="max-w-[200px] px-3 py-3">
                    {shot.boundAssetIds.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {shot.boundAssetIds.slice(0, 3).map((assetId) => {
                          const asset = assetMap.get(assetId);
                          if (!asset) return null;
                          const accent = ASSET_ACCENT[asset.type];
                          return (
                            <span
                              key={assetId}
                              className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-medium"
                              style={{
                                borderColor: `${accent}55`,
                                backgroundColor: `${accent}14`,
                                color: accent,
                              }}
                            >
                              @{asset.name}
                            </span>
                          );
                        })}
                        {shot.boundAssetIds.length > 3 ? (
                          <span className="rounded-full border border-studio-border px-1.5 py-0.5 text-[9px] text-slate-500">
                            +{shot.boundAssetIds.length - 3}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-[10px] text-slate-600">—</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-col gap-1">
                      {renderAssignee(shot)}
                      {lock ? (
                        <span
                          className="inline-flex items-center gap-1 text-[9px] font-semibold"
                          style={{ color: lock.holderColor }}
                        >
                          <Lock className="h-2.5 w-2.5" />
                          {formatMemberTag(lock.holderRole, lock.holderName)} 编辑中
                        </span>
                      ) : viewers.length > 0 ? (
                        <span className="inline-flex items-center gap-1 text-[9px] text-cyan-300/85">
                          <span className="live-dot bg-cyan-400" />
                          {formatMemberTag(viewers[0]!.role, viewers[0]!.name)} 在看
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap',
                        STATUS_UI[shot.status].badge,
                      )}
                    >
                      <span
                        className={cn('h-1.5 w-1.5 rounded-full', STATUS_UI[shot.status].dot)}
                      />
                      {shotStatusLabel(shot.status)}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          openShot(shot);
                        }}
                        className="btn btn-secondary btn-xs"
                      >
                        详情
                      </button>
                      {renderClaimButton(shot, true)}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderKanban = () => (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {SHOT_STATUSES.map((statusMeta) => {
        const status = statusMeta.value;
        const columnShots = filteredShots.filter((shot) => shot.status === status);
        const totalDuration = columnShots.reduce(
          (sum, shot) => sum + shot.durationSec,
          0,
        );
        const isOver = dragOverColumn === status;
        return (
          <div
            key={status}
            onDragOver={(event) => handleColumnDragOver(event, status)}
            onDragLeave={(event) => handleColumnDragLeave(event, status)}
            onDrop={(event) => void handleDropOnColumn(event, status)}
            className={cn(
              'flex min-h-[380px] flex-col rounded-2xl border p-2.5 transition',
              isOver
                ? 'border-amber-400/65 bg-amber-400/[0.045] shadow-[inset_0_0_0_1px_rgba(245,158,11,0.25)]'
                : 'border-studio-border/70 bg-black/20',
            )}
          >
            <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5">
                <span
                  className={cn('h-2 w-2 rounded-full', STATUS_UI[status].dot)}
                />
                <span
                  className={cn(
                    'text-xs font-bold',
                    STATUS_UI[status].columnHeader,
                  )}
                >
                  {statusMeta.label}
                </span>
                <span className="timecode rounded-full border border-studio-border bg-black/30 px-1.5 py-0.5 text-[9px] text-slate-400">
                  {columnShots.length}
                </span>
              </div>
              <span className="timecode text-[9px] text-slate-600">
                {totalDuration.toFixed(1)}s
              </span>
            </div>

            <div className="flex flex-1 flex-col gap-2">
              {columnShots.map((shot) => {
                const shotNumber = shotNumberMap.get(shot.id) ?? 0;
                const lock = lockByShot.get(shot.id);
                const unresolved = unresolvedPinsByShot.get(shot.id) ?? 0;
                const isDragging = draggingId === shot.id;
                return (
                  <article
                    key={shot.id}
                    draggable
                    onDragStart={(event) => handleDragStart(event, shot)}
                    onDragEnd={handleDragEnd}
                    onClick={() => openShot(shot)}
                    className={cn(
                      'group relative cursor-pointer overflow-hidden rounded-xl border bg-studio-panel/90 shadow-[0_10px_26px_-20px_rgba(0,0,0,0.95)] transition hover:bg-studio-raised/85',
                      lock ? '' : 'border-studio-border/85 hover:border-amber-400/40',
                      isDragging ? 'scale-[0.98] opacity-35' : '',
                    )}
                    style={
                      lock
                        ? {
                            borderColor: `${lock.holderColor}88`,
                            boxShadow: `0 0 0 1px ${lock.holderColor}33`,
                          }
                        : undefined
                    }
                  >
                    {renderLockStrip(shot, true)}
                    <div className="flex gap-2.5 p-2.5">
                      <div
                        className="relative w-14 shrink-0 self-start overflow-hidden rounded-lg border border-studio-border/80 bg-black"
                        style={{ aspectRatio: ratio }}
                      >
                        {shot.startFrameUrl ? (
                          <img
                            src={mediaUrl(shot.startFrameUrl)}
                            alt={shot.title}
                            loading="lazy"
                            draggable={false}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-slate-600">
                            <Clapperboard className="h-4 w-4" />
                          </div>
                        )}
                        {shot.videoUrl ? (
                          <span className="absolute right-0.5 bottom-0.5 rounded bg-black/75 p-0.5 text-cyan-200">
                            <Video className="h-2.5 w-2.5" />
                          </span>
                        ) : null}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="timecode inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-200">
                            <GripVertical className="h-2.5 w-2.5 text-slate-600" />
                            #{String(shotNumber).padStart(2, '0')}
                          </span>
                          <span className="flex min-w-0 items-center gap-1">
                            {shot.groupId ? (
                              <span
                                className="truncate rounded border border-violet-400/40 bg-violet-500/15 px-1 py-px font-mono text-[8px] font-bold text-violet-100"
                                title={`多镜合生分组 ${shot.groupId}`}
                              >
                                {shot.groupId}
                              </span>
                            ) : null}
                            {unresolved > 0 ? (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-rose-400/40 bg-rose-500/10 px-1 py-px text-[8px] font-bold text-rose-200">
                                <MessageSquare className="h-2 w-2" />
                                {unresolved}
                              </span>
                            ) : null}
                          </span>
                        </div>
                        <h4 className="mt-0.5 line-clamp-2 text-[11px] leading-4 font-bold text-slate-100">
                          {shot.title}
                        </h4>
                        <div className="mt-1 flex flex-wrap items-center gap-x-1 text-[9px] text-slate-500">
                          <span>{shotSizeLabel(shot.shotSize)}</span>
                          <span>·</span>
                          <span>{cameraMoveLabel(shot.cameraMove)}</span>
                          <span>·</span>
                          <span className="timecode text-amber-200/80">
                            {formatShortDuration(shot.durationSec)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1">
                          <div className="min-w-0">{renderAssignee(shot, true)}</div>
                          {renderClaimButton(shot, true)}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
              {columnShots.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-studio-border/70 px-2 py-8 text-center text-[10px] leading-4 text-slate-600">
                  {draggingId ? '松开鼠标流转到此状态' : '暂无镜头 · 可拖拽卡片到此列'}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div className="shrink-0 space-y-3 border-b border-studio-border/70 bg-studio-bg/55 px-4 py-3.5 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div>
              <div className="eyebrow">Storyboard Desk</div>
              <h1 className="text-lg font-bold tracking-tight text-white">
                分镜导演台
              </h1>
            </div>
            <div className="flex items-center gap-1.5">
              <label htmlFor="storyboard-episode" className="sr-only">
                选择集数
              </label>
              <select
                id="storyboard-episode"
                value={episode?.id ?? ''}
                onChange={(event) => setActiveEpisodeId(event.target.value)}
                disabled={!episode}
                className="studio-input !w-auto max-w-[260px] !py-1.5 text-xs"
              >
                {bundle.episodes.length === 0 ? (
                  <option value="">暂无剧集</option>
                ) : (
                  bundle.episodes.map((item) => (
                    <option key={item.id} value={item.id}>
                      第 {item.episodeNumber} 集 · {item.title}
                    </option>
                  ))
                )}
              </select>
              <span className="hidden rounded-md border border-studio-border bg-black/25 px-2 py-1 text-[10px] text-slate-400 sm:inline-flex">
                {aspectShortLabel(project.aspectRatio)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-xl border border-studio-border bg-black/30 p-0.5"
              role="tablist"
              aria-label="分镜视图切换"
            >
              {VIEWS.map((item) => {
                const Icon = item.icon;
                const active = view === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setView(item.value)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition',
                      active
                        ? 'bg-amber-400/15 text-amber-200 shadow-[inset_0_0_0_1px_rgba(245,158,11,0.35)]'
                        : 'text-slate-400 hover:text-slate-100',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              disabled={!episode}
              className="btn btn-primary btn-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              新增镜头
            </button>
          </div>
        </div>

        {episode ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="panel-inset flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500">总镜头</span>
                <span className="timecode text-sm font-bold text-white">
                  {stats.total}
                </span>
              </div>
              <div className="h-4 w-px bg-studio-border" />
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500">总时长</span>
                <span className="timecode text-sm font-bold text-amber-200">
                  {formatTimecode(stats.totalDuration)}
                </span>
              </div>
              <div className="h-4 w-px bg-studio-border" />
              <div className="flex items-center gap-1.5" title="已生成首帧的镜头数">
                <ImageIcon className="h-3 w-3 text-amber-300" />
                <span className="text-[10px] text-slate-500">首帧</span>
                <span className="timecode text-xs font-bold text-amber-200">
                  {stats.frames}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5" title="已生成视频的镜头数">
                <Video className="h-3 w-3 text-cyan-300" />
                <span className="text-[10px] text-slate-500">视频</span>
                <span className="timecode text-xs font-bold text-cyan-200">
                  {stats.videos}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5" title="已配音或无需配音的镜头数">
                <Mic className="h-3 w-3 text-emerald-300" />
                <span className="text-[10px] text-slate-500">配音</span>
                <span className="timecode text-xs font-bold text-emerald-300">
                  {stats.audios}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3 text-emerald-300" />
                <span className="text-[10px] text-slate-500">已通过</span>
                <span className="timecode text-xs font-bold text-emerald-300">
                  {stats.approved}/{stats.total}
                </span>
              </div>
              <div className="flex min-w-[110px] flex-1 items-center gap-2">
                <div className="h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full bg-black/50">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300 transition-all duration-500"
                    style={{ width: `${stats.approvalRate}%` }}
                  />
                </div>
                <span className="timecode text-[10px] font-semibold text-emerald-300">
                  {stats.approvalRate}%
                </span>
              </div>
              {stats.unresolvedPins > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                  <MessageSquare className="h-3 w-3" />
                  {stats.unresolvedPins} 条批注待解决
                </span>
              ) : null}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {filtersActive ? (
                <span className="text-[10px] text-amber-200/80">
                  筛选显示 {filteredShots.length} / {episodeShots.length}
                </span>
              ) : null}
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500">状态</span>
                <select
                  value={statusFilter}
                  onChange={(event) =>
                    setStatusFilter(event.target.value as StatusFilter)
                  }
                  disabled={view === 'kanban'}
                  title={view === 'kanban' ? '分工看板按状态分列展示' : '按审片状态筛选'}
                  className="studio-input !w-auto !py-1.5 text-[11px]"
                >
                  <option value="all">全部状态</option>
                  {SHOT_STATUSES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-500">负责人</span>
                <select
                  value={assigneeFilter}
                  onChange={(event) => setAssigneeFilter(event.target.value)}
                  className="studio-input !w-auto max-w-[150px] !py-1.5 text-[11px]"
                >
                  <option value="all">全部成员</option>
                  <option value="unassigned">未认领</option>
                  {assigneeOptions.map((item) => (
                    <option key={item.key} value={item.key}>
                      {formatMemberTag(item.role, item.name)}
                    </option>
                  ))}
                </select>
              </label>
              {filtersActive ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="btn btn-ghost btn-xs"
                >
                  清除筛选
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {episode ? (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.035] px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-200">
              <Sparkles className="h-3.5 w-3.5" />
              批量生产
            </span>
            {([
              { target: 'start_frame' as BatchShotTarget, label: '补齐首帧', icon: ImageIcon },
              { target: 'video' as BatchShotTarget, label: '补齐视频', icon: Video },
              { target: 'audio' as BatchShotTarget, label: '补齐配音', icon: Mic },
            ]).map((item) => {
              const Icon = item.icon;
              const busy = batchBusy === item.target;
              return (
                <button
                  key={item.target}
                  type="button"
                  onClick={() => void handleBatchGenerate(item.target)}
                  disabled={batchBusy !== null || episodeShots.length === 0}
                  className="btn btn-secondary btn-xs"
                  title={`仅为缺失${item.label.replace('补齐', '')}的镜头批量生成`}
                >
                  {busy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Icon className="h-3 w-3" />
                  )}
                  {busy ? '预算预览中…' : `一键${item.label}`}
                </button>
              );
            })}
            <span className="hidden text-[10px] text-slate-500 xl:inline">
              仅处理缺失镜头，可在下方查看后台任务进度
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('timeline')}
              className="btn btn-primary btn-xs ml-auto"
            >
              下一步：去时间轴合成成片 (Step 4)
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        {activeBatchJobs.length > 0 ? (
          <div className="space-y-2 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.04] px-3 py-2">
            {activeBatchJobs.map((job) => (
              <div key={job.id}>
                <div className="flex items-center justify-between gap-2 text-[10px] text-cyan-100/90">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    <span className="truncate">
                      {job.type === 'batch_frames'
                        ? '批量首帧生成'
                        : job.type === 'batch_videos'
                          ? '批量视频生成'
                          : '批量配音生成'}
                      ：{job.stage || '排队中…'}
                    </span>
                  </span>
                  <span className="timecode shrink-0">{Math.round(job.progress)}%</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/45">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-cyan-300 transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {failedBatchJobs.length > 0 ? (
          <div className="space-y-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.05] px-3 py-2">
            {failedBatchJobs.map((job) => {
              const failedCount = job.failedItemIds?.length ?? 0;
              const jobLabel =
                job.type === 'batch_frames'
                  ? '批量首帧生成'
                  : job.type === 'batch_videos'
                    ? '批量视频生成'
                    : '批量配音生成';
              const retrying = retryingJobId === job.id;
              return (
                <div key={job.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-rose-100/90">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <AlertTriangle className="h-3 w-3 shrink-0 text-rose-300" />
                      <span className="truncate">
                        {jobLabel}：{job.stage || job.error || '部分条目失败'}
                        {` · 失败 ${failedCount} 项`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRetryFailedJob(job.id)}
                      disabled={retryingJobId !== null}
                      className="btn btn-secondary btn-xs shrink-0 !border-rose-400/40 !text-rose-100 hover:!bg-rose-500/15"
                      title="断点续跑：仅重试本批次失败的条目"
                    >
                      {retrying ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      {retrying ? '提交重试中…' : `仅重试失败项 (${failedCount})`}
                    </button>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/45">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400 transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Content */}
      <div
        className={cn(
          'min-h-0 flex-1',
          showCanvas
            ? 'overflow-hidden'
            : 'overflow-y-auto px-4 py-4 lg:px-6',
        )}
      >
        {!episode ? (
          <div className="flex h-full min-h-[360px] items-center justify-center">
            <div className="panel max-w-md p-8 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                <Clapperboard className="h-6 w-6" />
              </div>
              <h2 className="text-base font-bold text-white">当前项目还没有剧集</h2>
              <p className="mt-1.5 text-xs leading-5 text-slate-400">
                先到「剧本工坊」创建剧集或使用 AI 一键拆解剧本，即可开始分镜制作。
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('script')}
                className="btn btn-primary btn-sm mt-4"
              >
                前往剧本工坊
              </button>
            </div>
          </div>
        ) : episodeShots.length === 0 ? (
          <div className="flex h-full min-h-[360px] items-center justify-center">
            <div className="panel max-w-lg p-8 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                <Sparkles className="h-6 w-6" />
              </div>
              <h2 className="text-base font-bold text-white">
                《{episode.title}》还没有分镜镜头
              </h2>
              <p className="mt-1.5 text-xs leading-5 text-slate-400">
                手动新增第一个镜头，或前往剧本工坊用 AI 一键拆解剧本，自动生成角色资产与分镜表。
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="btn btn-primary btn-sm"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增第一个镜头
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('script')}
                  className="btn btn-secondary btn-sm"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                  去剧本工坊 AI 拆解
                </button>
              </div>
            </div>
          </div>
        ) : filteredShots.length === 0 ? (
          <div className="flex h-full min-h-[300px] items-center justify-center">
            <div className="panel max-w-sm p-7 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-studio-border bg-black/30 text-slate-500">
                <ImageIcon className="h-5 w-5" />
              </div>
              <h2 className="text-sm font-bold text-white">没有符合筛选条件的镜头</h2>
              <p className="mt-1 text-xs text-slate-500">
                试试切换状态或负责人筛选，查看全部 {episodeShots.length} 个镜头。
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="btn btn-secondary btn-sm mt-4"
              >
                清除筛选条件
              </button>
            </div>
          </div>
        ) : view === 'canvas' ? (
          <InfiniteCanvasView
            key={episode.id}
            episodeTitle={episode.title}
            scenes={episodeScenes}
            shots={filteredShots}
            assets={bundle.assets}
            locks={locks}
            selfClientId={identity.clientId}
            selectedShotId={selectedShotId}
            shotNumberMap={shotNumberMap}
            unresolvedPinsByShot={unresolvedPinsByShot}
            onSelectShot={(shotId) => selectShot(shotId)}
            onUpdateShotPosition={(shotId, x, y) =>
              updateShot(shotId, { canvasX: x, canvasY: y }, { silent: true })
            }
            onGenerateFrame={(shotId) => generateShotFrame(shotId, 'start')}
            onGenerateVideo={(shotId) => generateShotVideo(shotId)}
            onCreateShot={() => setCreateOpen(true)}
            onArrangeComplete={(count) =>
              pushToast({
                tone: 'success',
                message:
                  count > 0
                    ? `已自动整理 ${count} 个分镜节点并同步全剧组`
                    : '拓扑已是最新，无需调整',
              })
            }
          />
        ) : view === 'grid' ? (
          renderGrid()
        ) : view === 'table' ? (
          renderTable()
        ) : (
          renderKanban()
        )}
      </div>

      {createOpen && episode ? (
        <CreateShotModal
          episode={episode}
          bundle={bundle}
          sortedAssets={sortedAssets}
          onClose={() => setCreateOpen(false)}
          onCreated={(shot) => {
            setCreateOpen(false);
            selectShot(shot.id);
          }}
        />
      ) : null}

      {dryRun ? (
        <BatchDryRunModal
          preview={dryRun.preview}
          busy={batchBusy !== null}
          onCancel={() => {
            if (batchBusy === null) setDryRun(null);
          }}
          onConfirm={() => void handleConfirmBatch()}
        />
      ) : null}

      {selectedShot ? (
        <ShotInspector shotId={selectedShot.id} onClose={() => selectShot(null)} />
      ) : null}
    </div>
  );
}

interface CreateShotModalProps {
  episode: Episode;
  bundle: ProjectBundle;
  sortedAssets: Asset[];
  onClose: () => void;
  onCreated: (shot: Shot) => void;
}

function CreateShotModal({
  episode,
  bundle,
  sortedAssets,
  onClose,
  onCreated,
}: CreateShotModalProps) {
  const createShot = useStudioStore((state) => state.createShot);

  const [title, setTitle] = useState('');
  const [sceneId, setSceneId] = useState('');
  const [shotSize, setShotSize] = useState<ShotSize>('MS');
  const [cameraMove, setCameraMove] = useState<CameraMove>('static');
  const [durationInput, setDurationInput] = useState('4');
  const [transition, setTransition] = useState('cut');
  const [status, setStatus] = useState<ShotStatus>('draft');
  const [visualPrompt, setVisualPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [dialogue, setDialogue] = useState('');
  const [speakerAssetId, setSpeakerAssetId] = useState('');
  const [emotion, setEmotion] = useState('');
  const [boundAssetIds, setBoundAssetIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const scenes = useMemo(
    () =>
      bundle.scenes
        .filter((scene) => scene.episodeId === episode.id)
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [bundle.scenes, episode.id],
  );

  const characters = useMemo(
    () => sortedAssets.filter((asset) => asset.type === 'character'),
    [sortedAssets],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, submitting]);

  const toggleAsset = (assetId: string) => {
    setBoundAssetIds((current) =>
      current.includes(assetId)
        ? current.filter((id) => id !== assetId)
        : [...current, assetId],
    );
  };

  const handleSceneChange = (value: string) => {
    setSceneId(value);
    if (!visualPrompt.trim()) {
      const scene = scenes.find((item) => item.id === value);
      if (scene) {
        const text = [scene.heading, scene.action].filter(Boolean).join(' — ');
        if (text) setVisualPrompt(text.slice(0, 240));
      }
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('请填写镜头标题');
      return;
    }
    setError('');
    setSubmitting(true);
    const input: CreateShotInput = {
      sceneId: sceneId || null,
      title: trimmedTitle,
      shotSize,
      cameraMove,
      durationSec: clampDuration(durationInput),
      transition: transition.trim() || 'cut',
      status,
      visualPrompt: visualPrompt.trim(),
      negativePrompt: negativePrompt.trim(),
      dialogue: dialogue.trim(),
      speakerAssetId: speakerAssetId || null,
      emotion: emotion.trim(),
      boundAssetIds,
    };
    const created = await createShot(episode.id, input);
    setSubmitting(false);
    if (created) {
      onCreated(created);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="modal-card flex max-h-[90vh] w-full max-w-2xl flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="新增镜头"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-studio-border/80 px-5 py-3.5">
          <div>
            <div className="eyebrow">New Shot · 第 {episode.episodeNumber} 集</div>
            <h2 className="text-base font-bold text-white">新增分镜镜头</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white"
            aria-label="关闭新增镜头弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="studio-label">镜头标题</span>
              <input
                type="text"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (error) setError('');
                }}
                autoFocus
                placeholder="例：雨夜霓虹巷口，林夏猛然回头"
                className="studio-input text-sm"
              />
            </label>
            <label className="block">
              <span className="studio-label">关联场次（可选）</span>
              <select
                value={sceneId}
                onChange={(event) => handleSceneChange(event.target.value)}
                className="studio-input text-xs"
              >
                <option value="">不关联场次</option>
                {scenes.map((scene, index) => (
                  <option key={scene.id} value={scene.id}>
                    场 {index + 1} · {scene.heading || scene.location || '未命名场景'}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="studio-label">初始状态</span>
              <select
                value={status}
                onChange={(event) => setStatus(event.target.value as ShotStatus)}
                className="studio-input text-xs"
              >
                {SHOT_STATUSES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label} · {item.labelEn}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="studio-label">景别</span>
              <select
                value={shotSize}
                onChange={(event) => setShotSize(event.target.value as ShotSize)}
                className="studio-input text-xs"
              >
                {SHOT_SIZES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="studio-label">运镜</span>
              <select
                value={cameraMove}
                onChange={(event) =>
                  setCameraMove(event.target.value as CameraMove)
                }
                className="studio-input text-xs"
              >
                {CAMERA_MOVES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="studio-label">时长（秒）</span>
              <input
                type="number"
                min={0.5}
                max={120}
                step={0.5}
                value={durationInput}
                onChange={(event) => setDurationInput(event.target.value)}
                className="studio-input timecode text-xs"
              />
            </label>
            <label className="block">
              <span className="studio-label">转场</span>
              <select
                value={transition}
                onChange={(event) => setTransition(event.target.value)}
                className="studio-input text-xs"
              >
                {TRANSITIONS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="studio-label">画面提示词</span>
              <textarea
                value={visualPrompt}
                onChange={(event) => setVisualPrompt(event.target.value)}
                rows={3}
                placeholder="描述构图、光线、人物动作与氛围，绑定 @资产 后会自动织入一致性设定…"
                className="studio-input resize-y text-xs leading-5"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="studio-label">负面提示词（可选）</span>
              <input
                type="text"
                value={negativePrompt}
                onChange={(event) => setNegativePrompt(event.target.value)}
                placeholder="需要避免的画面元素"
                className="studio-input text-xs"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="studio-label">对白台词（可选）</span>
              <textarea
                value={dialogue}
                onChange={(event) => setDialogue(event.target.value)}
                rows={2}
                placeholder="角色台词或旁白"
                className="studio-input resize-y text-xs leading-5"
              />
            </label>
            <div className="space-y-3">
              <label className="block">
                <span className="studio-label">说话角色</span>
                <select
                  value={speakerAssetId}
                  onChange={(event) => setSpeakerAssetId(event.target.value)}
                  className="studio-input text-xs"
                >
                  <option value="">旁白 / 不指定</option>
                  {characters.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      角色 · {asset.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="studio-label">情绪（可选）</span>
                <input
                  type="text"
                  value={emotion}
                  onChange={(event) => setEmotion(event.target.value)}
                  placeholder="例：压低声音、警惕"
                  className="studio-input text-xs"
                />
              </label>
            </div>
          </div>

          <div>
            <div className="studio-label flex items-center justify-between">
              <span>绑定 @资产（可选）</span>
              <span className="text-[10px] font-normal text-slate-500">
                已选 {boundAssetIds.length} 个
              </span>
            </div>
            {sortedAssets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-studio-border px-3 py-3 text-center text-[11px] text-slate-500">
                还没有定妆资产，稍后可在「资产定妆库」创建并回到镜头详情绑定。
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {sortedAssets.map((asset) => {
                  const selected = boundAssetIds.includes(asset.id);
                  const accent = ASSET_ACCENT[asset.type];
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => toggleAsset(asset.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                        selected ? 'text-white' : 'text-slate-400 hover:text-slate-100',
                      )}
                      style={
                        selected
                          ? {
                              borderColor: `${accent}aa`,
                              backgroundColor: `${accent}22`,
                            }
                          : {
                              borderColor: '#242D42',
                              backgroundColor: 'rgba(0,0,0,0.2)',
                            }
                      }
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: accent }}
                      />
                      @{asset.name}
                      <span className="text-[9px] text-slate-500">
                        {assetTypeLabel(asset.type)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error ? (
            <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              {error}
            </div>
          ) : null}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-studio-border/80 bg-black/25 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="btn btn-secondary btn-sm"
          >
            取消
          </button>
          <button type="submit" disabled={submitting} className="btn btn-primary btn-sm">
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            {submitting ? '创建中…' : '创建并打开镜头'}
          </button>
        </footer>
      </form>
    </div>
  );
}

