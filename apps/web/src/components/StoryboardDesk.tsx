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
  PanelRightOpen,
  Plus,
  ShieldCheck,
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
  type BreakdownPacing,
  type CameraMove,
  type CreateShotInput,
  type EntityLock,
  type Episode,
  type PeerPresence,
  type ProjectBundle,
  type ScriptScene,
  type Shot,
  type ShotSize,
  type ShotStatus,
  type StudioRole,
} from '@drama-mesh/shared';
import { api, mediaUrl } from '../lib/api';
import { preprodApi } from '../lib/api-preprod';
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
import { StageCopilotPanel } from './StageCopilotPanel';
import { StageHeader } from './StageHeader';

type ViewMode = 'grid' | 'canvas' | 'table' | 'kanban';
type StatusFilter = 'all' | ShotStatus;
export type StoryboardStageMode = 'design' | 'keyframes' | 'video';

export interface StoryboardDeskProps {
  /** Workflow stage this desk serves; defaults to the high-cost video/audio stage. */
  stageMode?: StoryboardStageMode;
}

const STAGE_COPY: Record<
  StoryboardStageMode,
  { step: number; title: string; subtitle: string }
> = {
  design: {
    step: 4,
    title: '分镜设计',
    subtitle: '零算力核对景别 / 运镜 / 静态提示词 / 对白与 2D 调度',
  },
  keyframes: {
    step: 5,
    title: '首尾帧',
    subtitle: '低成本生成首尾帧参考图，先确认构图、角色与场景一致性',
  },
  video: {
    step: 6,
    title: '视频配音',
    subtitle: '高成本生成镜头视频与配音，逐镜审片通过后再进入合成',
  },
};

const STORYBOARD_COPILOT_STORAGE_KEY = 'dramamesh.storyboard_copilot_open';

const VIEWS: Array<{ value: ViewMode; label: string; icon: typeof LayoutGrid }> = [
  { value: 'grid', label: '九宫格', icon: LayoutGrid },
  { value: 'canvas', label: '无限画布', icon: Network },
  { value: 'table', label: '导演表', icon: Table2 },
  { value: 'kanban', label: '分工看板', icon: Columns3 },
];

const ASSET_ACCENT: Record<AssetType, string> = {
  character: '#D99B38',
  scene: '#6E9BC5',
  prop: '#8E8A9E',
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

const BREAKDOWN_PACING_OPTIONS: Array<{
  value: BreakdownPacing;
  label: string;
  hint: string;
  defaultDurationSec: number;
}> = [
  { value: 'fast', label: '紧凑 2–4s', hint: '爽点密集 · 近景特写快切', defaultDurationSec: 3 },
  { value: 'standard', label: '标准 4–6s', hint: '叙事均衡 · 动作台词推进', defaultDurationSec: 5 },
  { value: 'slow', label: '舒缓 6–10s', hint: '情绪铺陈 · 电影感呼吸', defaultDurationSec: 7.5 },
];

function buildSceneScriptText(scenes: ScriptScene[]): string {
  return scenes
    .map((scene) => {
      const lines: string[] = [scene.heading?.trim() || `第 ${scene.orderIndex + 1} 场`];
      if (scene.action?.trim()) lines.push(scene.action.trim());
      for (const line of scene.dialogueLines ?? []) {
        const speaker = line.speaker?.trim() || '旁白';
        const emotion = line.emotion?.trim();
        lines.push(`${speaker}${emotion ? `（${emotion}）` : ''}：${line.text}`);
      }
      return lines.join('\n');
    })
    .join('\n\n')
    .trim();
}

export default function StoryboardDesk({ stageMode = 'video' }: StoryboardDeskProps) {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const selectedShotId = useStudioStore((state) => state.selectedShotId);
  const peers = useStudioStore((state) => state.peers);
  const locks = useStudioStore((state) => state.locks);
  const identity = useStudioStore((state) => state.identity);

  const selectShot = useStudioStore((state) => state.selectShot);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);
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
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const [batchBusy, setBatchBusy] = useState<BatchShotTarget | null>(null);
  const [dryRun, setDryRun] = useState<{
    target: BatchShotTarget;
    preview: BatchDryRunPreview;
  } | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  const [view, setView] = useState<ViewMode>(
    stageMode === 'design' ? 'table' : 'grid',
  );
  const [copilotOpen, setCopilotOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(STORYBOARD_COPILOT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [pacing, setPacing] = useState<BreakdownPacing>('standard');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(5);
  const [scriptDraft, setScriptDraft] = useState<string | null>(null);
  const [scriptEditorOpen, setScriptEditorOpen] = useState(false);
  const [breakdownBusy, setBreakdownBusy] = useState(false);
  const [outlineEpisodeBusy, setOutlineEpisodeBusy] = useState<number | null>(null);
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

  // Each workflow stage opens on its natural default view (once per stage change).
  useEffect(() => {
    setView(stageMode === 'design' ? 'table' : 'grid');
  }, [stageMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORYBOARD_COPILOT_STORAGE_KEY,
        copilotOpen ? 'true' : 'false',
      );
    } catch {
      // Ignore storage failures (private mode / quota).
    }
  }, [copilotOpen]);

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

  const outlineEpisodes = useMemo(
    () =>
      [...(bundle?.project.outline?.episodes ?? [])].sort(
        (a, b) => a.episodeNumber - b.episodeNumber,
      ),
    [bundle?.project.outline?.episodes],
  );

  const currentOutlineEpisode = useMemo(
    () =>
      episode
        ? (outlineEpisodes.find((item) => item.episodeNumber === episode.episodeNumber) ?? null)
        : null,
    [outlineEpisodes, episode],
  );

  const sceneScriptText = useMemo(
    () => buildSceneScriptText(episodeScenes),
    [episodeScenes],
  );
  const effectiveScriptText = scriptDraft ?? sceneScriptText;

  useEffect(() => {
    setScriptDraft(null);
    setScriptEditorOpen(false);
  }, [episode?.id]);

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
    const endFrames = episodeShots.filter((shot) => Boolean(shot.endFrameUrl)).length;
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
      endFrames,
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

  const handleGenerateOutlineEpisode = async (episodeNumber: number) => {
    if (!bundle || outlineEpisodeBusy !== null) return;
    setOutlineEpisodeBusy(episodeNumber);
    try {
      const result = await preprodApi.generateEpisodeScript(bundle.project.id, {
        episodeNumber,
        autoBreakdown: true,
      });
      await refreshBundle();
      const refreshed = useStudioStore.getState().bundle;
      const targetNumber = result.episodeNumber ?? episodeNumber;
      const matchedEpisode =
        refreshed?.episodes.find((item) => item.episodeNumber === targetNumber) ??
        refreshed?.episodes.find((item) => item.episodeNumber === episodeNumber);
      if (matchedEpisode) setActiveEpisodeId(matchedEpisode.id);
      const fallbackReason = result.fallbackReason?.trim();
      if (fallbackReason) {
        pushToast({
          tone: 'warning',
          title: `第 ${targetNumber} 集剧本与分镜已生成（降级输出）`,
          message: fallbackReason,
        });
      } else {
        pushToast({
          tone: 'success',
          title: `第 ${targetNumber} 集剧本与分镜已生成`,
          message: `${result.title || '未命名分集'} · ${result.scriptText?.length ?? 0} 字${result.engine ? ` · ${result.engine}` : ''} · 已自动拆解分镜`,
        });
      }
    } catch (error) {
      pushToast({
        tone: 'error',
        title: '生成分集剧本并拆解失败',
        message: messageOf(error, '请稍后重试'),
      });
    } finally {
      setOutlineEpisodeBusy(null);
    }
  };

  const handleInlineBreakdown = async () => {
    if (!bundle || !episode || breakdownBusy) return;
    const scriptText = effectiveScriptText.trim();
    if (!scriptText) {
      pushToast({ tone: 'warning', message: '请先粘贴或编辑待拆解的剧本文本' });
      return;
    }
    setBreakdownBusy(true);
    try {
      const result = await api.aiBreakdown(
        bundle.project.id,
        {
          scriptText,
          episodeTitle: episode.title,
          episodeNumber: episode.episodeNumber,
          autoCreateAssets: true,
          autoCreateShots: true,
          pacing,
          targetDurationSec,
        },
        episode.id,
      );
      await refreshBundle();
      setScriptDraft(null);
      pushToast({
        tone: 'success',
        title: '分镜拆解完成',
        message: `已生成 ${result.createdShots.length} 个镜头与 ${result.createdAssets.length} 个资产${result.engine === 'llm' ? ' · LLM 引擎' : ' · 本地引擎'}`,
      });
    } catch (error) {
      pushToast({
        tone: 'error',
        title: '拆解分镜失败',
        message: messageOf(error, '请稍后重试'),
      });
    } finally {
      setBreakdownBusy(false);
    }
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

  const handleConfirmBatch = async (selectedIds?: string[]) => {
    if (!episode || !dryRun || batchBusy) return;
    setBatchBusy(dryRun.target);
    try {
      const job = await startBatchGenerateShots(episode.id, {
        target: dryRun.target,
        onlyMissing: true,
        ...(selectedIds && selectedIds.length > 0 ? { shotIds: selectedIds } : {}),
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

  const handleRetryAllFailedJobs = async () => {
    if (retryingJobId) return;
    for (const job of failedBatchJobs) {
      if ((job.failedItemIds?.length ?? 0) <= 0) continue;
      setRetryingJobId(job.id);
      await retryFailedRenderJob(job.id);
    }
    setRetryingJobId(null);
  };

  const openQualityGate = () => {
    window.dispatchEvent(
      new CustomEvent('drama:open-quality-gate', {
        detail: { stage: 'storyboard' },
      }),
    );
  };

  const openBenchmark = () => {
    window.dispatchEvent(new CustomEvent('drama:open-benchmark'));
  };

  const failedItemCount = failedBatchJobs.reduce(
    (sum, job) => sum + (job.failedItemIds?.length ?? 0),
    0,
  );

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
              className="inline-flex shrink-0 items-center gap-0.5 rounded border border-white/15 bg-black/30 px-1 py-0.5 text-[9px] font-bold text-[#EAEAE6] hover:bg-black/50"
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
            'flex items-center gap-1.5 border-b border-[#6E9BC5]/15 bg-[#6E9BC5]/[0.05] px-2.5 text-[#6E9BC5]/85',
            compact ? 'py-1 text-[9px]' : 'py-1.5 text-[10px]',
          )}
        >
          <span className="live-dot shrink-0 bg-[#6E9BC5]" />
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
        <span className="inline-flex items-center gap-1 text-[10px] text-[#6E6E76]">
          <span className="flex h-4 w-4 items-center justify-center rounded-full border border-dashed border-studio-border text-[8px] text-[#6E6E76]">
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
            'inline-flex shrink-0 items-center gap-1 font-semibold text-[#4EA87E]',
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
          'inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D99B38]/40 bg-[#D99B38]/10 font-semibold text-[#D99B38] transition hover:bg-[#D99B38]/20 disabled:cursor-not-allowed disabled:opacity-40',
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
              lock ? '' : 'border-studio-border/85 hover:border-[#D99B38]/45',
              isDragging ? 'scale-[0.98] opacity-35' : '',
              isDragOver ? 'ring-2 ring-[#D99B38]/75 ring-offset-2 ring-offset-studio-bg' : '',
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
                <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#0B0B0D] text-[#6E6E76]">
                  <Clapperboard className="h-7 w-7 opacity-55" />
                  <span className="text-[9px] tracking-[0.2em] text-[#6E6E76] uppercase">
                    No Frame
                  </span>
                </div>
              )}

              <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/80 via-black/25 to-transparent" />

              <div className="absolute top-2 left-2 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-black/65 px-1.5 py-0.5 backdrop-blur-sm">
                  <GripVertical className="h-3 w-3 text-[#6E6E76]" />
                  <span className="timecode text-[10px] font-bold text-[#D99B38]">
                    #{String(shotNumber).padStart(2, '0')}
                  </span>
                </span>
                {shot.groupId ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-[#8E8A9E]/50 bg-[#8E8A9E]/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#EAEAE6] backdrop-blur-sm"
                    title={`多镜合生分组 ${shot.groupId}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#A1A1AA]" />
                    {shot.groupId}
                  </span>
                ) : null}
                {shot.videoUrl ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-[#6E9BC5]/35 bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold text-[#6E9BC5] backdrop-blur-sm"
                    title="已生成镜头视频"
                  >
                    <Video className="h-2.5 w-2.5" />
                    视频
                  </span>
                ) : null}
                {shot.audioUrl ? (
                  <span
                    className="inline-flex items-center justify-center rounded-md border border-[#4EA87E]/30 bg-black/65 p-1 text-[#4EA87E] backdrop-blur-sm"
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
                    className="inline-flex items-center gap-1 rounded-full border border-[#D16B7A]/45 bg-[#D16B7A]/20 px-1.5 py-0.5 text-[9px] font-bold text-[#DE95A0] backdrop-blur-sm"
                    title={`${unresolved} 条未解决审片批注`}
                  >
                    <MessageSquare className="h-2.5 w-2.5" />
                    {unresolved}
                  </span>
                ) : null}
              </div>

              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/95 via-black/55 to-transparent px-2 pt-8 pb-2">
                <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[9px] font-medium text-[#EAEAE6] backdrop-blur-sm">
                  {shotSizeLabel(shot.shotSize)}
                </span>
                <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[9px] font-medium text-[#EAEAE6] backdrop-blur-sm">
                  {cameraMoveLabel(shot.cameraMove)}
                </span>
                <span className="timecode ml-auto rounded bg-[#D99B38]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#D99B38] backdrop-blur-sm">
                  {formatShortDuration(shot.durationSec)}
                </span>
              </div>
            </div>

            {renderLockStrip(shot)}

            <div className="flex flex-1 flex-col gap-1.5 p-2.5">
              <h3 className="line-clamp-1 text-xs font-bold text-[#EAEAE6]">
                {shot.title}
              </h3>
              <p className="line-clamp-1 text-[10px] leading-4 text-[#6E6E76]">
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
            <tr className="border-b border-studio-border bg-black/30 text-[10px] tracking-wider text-[#6E6E76] uppercase">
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
                    isDragOver ? 'bg-[#D99B38]/[0.06] outline outline-1 outline-[#D99B38]/60' : '',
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
                    <div className="timecode flex items-center gap-1 text-xs font-bold text-[#D99B38]">
                      <GripVertical className="h-3 w-3 cursor-grab text-[#6E6E76]" />
                      #{String(shotNumber).padStart(2, '0')}
                    </div>
                    {shot.groupId ? (
                      <div className="mt-1">
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-[#8E8A9E]/45 bg-[#8E8A9E]/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#EAEAE6]"
                          title={`多镜合生分组 ${shot.groupId}`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-[#A1A1AA]" />
                          {shot.groupId}
                        </span>
                      </div>
                    ) : null}
                    {unresolved > 0 ? (
                      <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-[#D16B7A]/35 bg-[#D16B7A]/10 px-1.5 py-0.5 text-[9px] font-semibold text-[#DE95A0]">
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
                        <div className="flex h-full w-full items-center justify-center text-[#6E6E76]">
                          <Clapperboard className="h-4 w-4" />
                        </div>
                      )}
                      {shot.videoUrl ? (
                        <span className="absolute right-1 bottom-1 inline-flex items-center gap-0.5 rounded bg-black/75 px-1 py-0.5 text-[8px] font-semibold text-[#6E9BC5]">
                          <Video className="h-2 w-2" />
                          VIDEO
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <div className="font-semibold text-[#EAEAE6]">
                      {shotSizeLabel(shot.shotSize)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#6E6E76]">
                      {cameraMoveLabel(shot.cameraMove)}
                    </div>
                  </td>
                  <td className="timecode px-3 py-3 whitespace-nowrap text-[#A1A1AA]">
                    {shot.durationSec.toFixed(1)}s
                  </td>
                  <td className="max-w-[280px] px-3 py-3">
                    <div className="line-clamp-1 font-semibold text-[#EAEAE6]">
                      {shot.title}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-[#A1A1AA]">
                      {shot.visualPrompt || '—'}
                    </div>
                  </td>
                  <td className="max-w-[200px] px-3 py-3">
                    {shot.dialogue ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="rounded border border-[#D99B38]/25 bg-[#D99B38]/10 px-1.5 py-px text-[9px] font-semibold text-[#D99B38]">
                            {speaker ? speaker.name : '旁白'}
                          </span>
                          {shot.emotion ? (
                            <span className="text-[9px] text-[#6E6E76]">
                              {shot.emotion}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-[#A1A1AA]">
                          “{shot.dialogue}”
                        </div>
                      </>
                    ) : (
                      <span className="text-[10px] text-[#6E6E76]">—</span>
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
                          <span className="rounded-full border border-studio-border px-1.5 py-0.5 text-[9px] text-[#6E6E76]">
                            +{shot.boundAssetIds.length - 3}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-[10px] text-[#6E6E76]">—</span>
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
                        <span className="inline-flex items-center gap-1 text-[9px] text-[#6E9BC5]">
                          <span className="live-dot bg-[#6E9BC5]" />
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
                ? 'border-[#D99B38]/65 bg-[#D99B38]/[0.045] shadow-[inset_0_0_0_1px_rgba(217,155,56,0.25)]'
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
                <span className="timecode rounded-full border border-studio-border bg-black/30 px-1.5 py-0.5 text-[9px] text-[#A1A1AA]">
                  {columnShots.length}
                </span>
              </div>
              <span className="timecode text-[9px] text-[#6E6E76]">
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
                      lock ? '' : 'border-studio-border/85 hover:border-[#D99B38]/40',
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
                          <div className="flex h-full w-full items-center justify-center text-[#6E6E76]">
                            <Clapperboard className="h-4 w-4" />
                          </div>
                        )}
                        {shot.videoUrl ? (
                          <span className="absolute right-0.5 bottom-0.5 rounded bg-black/75 p-0.5 text-[#6E9BC5]">
                            <Video className="h-2.5 w-2.5" />
                          </span>
                        ) : null}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="timecode inline-flex items-center gap-0.5 text-[10px] font-bold text-[#D99B38]">
                            <GripVertical className="h-2.5 w-2.5 text-[#6E6E76]" />
                            #{String(shotNumber).padStart(2, '0')}
                          </span>
                          <span className="flex min-w-0 items-center gap-1">
                            {shot.groupId ? (
                              <span
                                className="truncate rounded border border-[#8E8A9E]/40 bg-[#8E8A9E]/15 px-1 py-px font-mono text-[8px] font-bold text-[#EAEAE6]"
                                title={`多镜合生分组 ${shot.groupId}`}
                              >
                                {shot.groupId}
                              </span>
                            ) : null}
                            {unresolved > 0 ? (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[#D16B7A]/40 bg-[#D16B7A]/10 px-1 py-px text-[8px] font-bold text-[#DE95A0]">
                                <MessageSquare className="h-2 w-2" />
                                {unresolved}
                              </span>
                            ) : null}
                          </span>
                        </div>
                        <h4 className="mt-0.5 line-clamp-2 text-[11px] leading-4 font-bold text-[#EAEAE6]">
                          {shot.title}
                        </h4>
                        <div className="mt-1 flex flex-wrap items-center gap-x-1 text-[9px] text-[#6E6E76]">
                          <span>{shotSizeLabel(shot.shotSize)}</span>
                          <span>·</span>
                          <span>{cameraMoveLabel(shot.cameraMove)}</span>
                          <span>·</span>
                          <span className="timecode text-[#D99B38]">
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
                <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-studio-border/70 px-2 py-8 text-center text-[10px] leading-4 text-[#6E6E76]">
                  {draggingId ? '松开鼠标流转到此状态' : '暂无镜头 · 可拖拽卡片到此列'}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );

  const stageCopy = STAGE_COPY[stageMode];

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#101012]">
      <StageHeader
        step={stageCopy.step}
        title={stageCopy.title}
        subtitle={stageCopy.subtitle}
        badge={
          stageMode === 'design' ? (
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#2A2A2F] bg-[#1C1C1F] px-2 py-0.5 text-[10px] font-medium text-[#A1A1AA]">
              零算力
            </span>
          ) : stageMode === 'keyframes' ? (
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#D99B38]/25 bg-[#D99B38]/10 px-2 py-0.5 text-[10px] font-medium text-[#D99B38]">
              <ImageIcon className="h-3 w-3" />
              首帧 {stats.frames}/{stats.total}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-[5px] border border-[#4EA87E]/30 bg-[#4EA87E]/10 px-2 py-0.5 text-[10px] font-medium text-[#4EA87E]">
              <CheckCircle2 className="h-3 w-3" />
              已通过 {stats.approved}/{stats.total}
            </span>
          )
        }
        primaryAction={
          stageMode === 'design' ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              disabled={!episode}
              className="btn btn-primary btn-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              新增镜头
            </button>
          ) : stageMode === 'keyframes' ? (
            <button
              type="button"
              onClick={() => void handleBatchGenerate('start_frame')}
              disabled={batchBusy !== null || !episode || episodeShots.length === 0}
              className="btn btn-primary btn-sm"
              title="Dry-run 预览预算后，仅批量补齐缺失首帧的镜头"
            >
              {batchBusy === 'start_frame' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5" />
              )}
              批量补齐首帧
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleBatchGenerate('video')}
              disabled={batchBusy !== null || !episode || episodeShots.length === 0}
              className="btn btn-primary btn-sm"
              title="Dry-run 预览预算后，仅批量补齐缺失视频的镜头"
            >
              {batchBusy === 'video' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Video className="h-3.5 w-3.5" />
              )}
              批量补齐视频
            </button>
          )
        }
        secondaryActions={
          stageMode === 'design' ? (
            <>
              <button
                type="button"
                onClick={openBenchmark}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6]"
                title="打开拉片对标库，参考优秀片段的节奏与景别"
              >
                <Sparkles className="h-3 w-3" />
                拉片对标
              </button>
              <button
                type="button"
                onClick={openQualityGate}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6]"
                title="打开全局质量门，检查分镜提示词与连续性"
              >
                <ShieldCheck className="h-3 w-3" />
                分镜质检
              </button>
              <button
                type="button"
                onClick={() => setActiveStage('keyframes')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D99B38]/35 bg-[#D99B38]/10 px-2.5 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15"
              >
                下一步：首尾帧
                <ArrowRight className="h-3 w-3" />
              </button>
            </>
          ) : stageMode === 'keyframes' ? (
            <>
              <button
                type="button"
                onClick={() => void handleBatchGenerate('end_frame')}
                disabled={batchBusy !== null || !episode || episodeShots.length === 0}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6] disabled:cursor-not-allowed disabled:opacity-45"
                title="Dry-run 预览预算后，仅批量补齐缺失尾帧的镜头"
              >
                {batchBusy === 'end_frame' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ImageIcon className="h-3 w-3" />
                )}
                批量补齐尾帧
              </button>
              <span className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] text-[#6E6E76]">
                <ImageIcon className="h-3 w-3 text-[#D99B38]" />
                首帧
                <span className="timecode font-semibold text-[#D99B38]">
                  {stats.frames}/{stats.total}
                </span>
              </span>
              <button
                type="button"
                onClick={openQualityGate}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6]"
                title="打开全局质量门，检查首尾帧一致性"
              >
                <ShieldCheck className="h-3 w-3" />
                质检
              </button>
              <button
                type="button"
                onClick={() => setActiveStage('video')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D99B38]/35 bg-[#D99B38]/10 px-2.5 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15"
              >
                下一步：视频配音
                <ArrowRight className="h-3 w-3" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleBatchGenerate('audio')}
                disabled={batchBusy !== null || !episode || episodeShots.length === 0}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6] disabled:cursor-not-allowed disabled:opacity-45"
                title="Dry-run 预览预算后，仅批量补齐缺失配音的镜头"
              >
                {batchBusy === 'audio' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Mic className="h-3 w-3" />
                )}
                批量配音
              </button>
              {failedBatchJobs.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleRetryAllFailedJobs()}
                  disabled={retryingJobId !== null}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#D16B7A]/45 bg-[#D16B7A]/10 px-2.5 text-[11px] font-medium text-[#DE95A0] transition hover:bg-[#D16B7A]/15 disabled:cursor-not-allowed disabled:opacity-45"
                  title="断点续跑：仅重试所有失败批次的失败条目"
                >
                  {retryingJobId ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <AlertTriangle className="h-3 w-3" />
                  )}
                  断点续跑失败项 ({failedItemCount})
                </button>
              ) : null}
              <span className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2.5 text-[11px] text-[#6E6E76]">
                <CheckCircle2 className="h-3 w-3 text-[#4EA87E]" />
                已通过
                <span className="timecode font-semibold text-[#4EA87E]">
                  {stats.approved}/{stats.total}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setActiveStage('timeline')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D99B38]/35 bg-[#D99B38]/10 px-2.5 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15"
              >
                下一步：合成导出
                <ArrowRight className="h-3 w-3" />
              </button>
            </>
          )
        }
      />

      {/* Toolbar */}
      <div className="shrink-0 space-y-2.5 border-b border-[#2A2A2F] bg-[#161618] px-4 py-2.5 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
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
            <span className="hidden rounded-md border border-[#2A2A2F] bg-[#1C1C1F] px-2 py-1 text-[10px] text-[#A1A1AA] sm:inline-flex">
              {aspectShortLabel(project.aspectRatio)}
            </span>
            {episode ? (
              <span className="hidden text-[11px] text-[#6E6E76] lg:inline">
                第 {episode.episodeNumber} 集 · {stats.total} 镜 ·{' '}
                <span className="timecode text-[#D99B38]">
                  {formatTimecode(stats.totalDuration)}
                </span>
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-[#2A2A2F] bg-[#101012] p-0.5"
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
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition',
                      active
                        ? 'bg-[#D99B38]/15 text-[#D99B38] ring-1 ring-[#D99B38]/30 ring-inset'
                        : 'text-[#A1A1AA] hover:text-[#EAEAE6]',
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
              onClick={() => setCopilotOpen((value) => !value)}
              aria-pressed={copilotOpen}
              title="展开或收起分镜 AI 助手，按当前分集优化镜头节奏与提示词"
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition',
                copilotOpen
                  ? 'border-[#D99B38] bg-[#D99B38]/15 text-[#D99B38]'
                  : 'border-[#2A2A2F] bg-[#1C1C1F] text-[#A1A1AA] hover:border-[#3A3A42] hover:text-[#EAEAE6]',
              )}
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              AI 助手
            </button>
          </div>
        </div>

        {episode ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="panel-inset flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-3 py-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#6E6E76]">总镜头</span>
                <span className="timecode text-sm font-semibold text-[#EAEAE6]">
                  {stats.total}
                </span>
              </div>
              <div className="h-4 w-px bg-[#2A2A2F]" />
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#6E6E76]">总时长</span>
                <span className="timecode text-sm font-semibold text-[#D99B38]">
                  {formatTimecode(stats.totalDuration)}
                </span>
              </div>
              <div className="h-4 w-px bg-[#2A2A2F]" />
              <div className="flex items-center gap-1.5" title="已生成首帧的镜头数">
                <ImageIcon className="h-3 w-3 text-[#D99B38]" />
                <span className="text-[10px] text-[#6E6E76]">首帧</span>
                <span className="timecode text-xs font-semibold text-[#D99B38]">
                  {stats.frames}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5" title="已生成尾帧的镜头数">
                <ImageIcon className="h-3 w-3 text-[#A1A1AA]" />
                <span className="text-[10px] text-[#6E6E76]">尾帧</span>
                <span className="timecode text-xs font-semibold text-[#A1A1AA]">
                  {stats.endFrames}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5" title="已生成视频的镜头数">
                <Video className="h-3 w-3 text-[#A1A1AA]" />
                <span className="text-[10px] text-[#6E6E76]">视频</span>
                <span className="timecode text-xs font-semibold text-[#EAEAE6]">
                  {stats.videos}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5" title="已配音或无需配音的镜头数">
                <Mic className="h-3 w-3 text-[#4EA87E]" />
                <span className="text-[10px] text-[#6E6E76]">配音</span>
                <span className="timecode text-xs font-semibold text-[#4EA87E]">
                  {stats.audios}/{stats.total}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3 w-3 text-[#4EA87E]" />
                <span className="text-[10px] text-[#6E6E76]">已通过</span>
                <span className="timecode text-xs font-semibold text-[#4EA87E]">
                  {stats.approved}/{stats.total}
                </span>
              </div>
              <div className="flex min-w-[110px] flex-1 items-center gap-2">
                <div className="h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full bg-[#1C1C1F]">
                  <div
                    className="h-full rounded-full bg-[#4EA87E] transition-all duration-500"
                    style={{ width: `${stats.approvalRate}%` }}
                  />
                </div>
                <span className="timecode text-[10px] font-semibold text-[#4EA87E]">
                  {stats.approvalRate}%
                </span>
              </div>
              {stats.unresolvedPins > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#D16B7A]/35 bg-[#D16B7A]/10 px-2 py-0.5 text-[10px] font-medium text-[#DE95A0]">
                  <MessageSquare className="h-3 w-3" />
                  {stats.unresolvedPins} 条批注待解决
                </span>
              ) : null}
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              {filtersActive ? (
                <span className="text-[10px] text-[#D99B38]">
                  筛选显示 {filteredShots.length} / {episodeShots.length}
                </span>
              ) : null}
              <label className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#6E6E76]">状态</span>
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
                <span className="text-[10px] text-[#6E6E76]">负责人</span>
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

        {episode && stageMode !== 'video' ? (
          <details className="rounded-lg border border-[#2A2A2F] bg-[#1C1C1F]/60 px-3 py-1.5">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[10px] font-medium text-[#6E6E76] transition hover:text-[#A1A1AA] [&::-webkit-details-marker]:hidden">
              <Video className="h-3 w-3" />
              提前出片（视频 / 配音批量生成，会消耗算力）
              <span className="ml-auto text-[10px] text-[#6E6E76]">展开</span>
            </summary>
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#2A2A2F] pt-2">
              {([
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
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-[#2A2A2F] bg-[#161618] px-2 text-[10px] font-medium text-[#A1A1AA] transition hover:border-[#3A3A42] hover:text-[#EAEAE6] disabled:cursor-not-allowed disabled:opacity-45"
                    title={`仅为缺失${item.label.replace('补齐', '')}的镜头批量生成`}
                  >
                    {busy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Icon className="h-3 w-3" />
                    )}
                    {busy ? '预算预览中…' : `批量${item.label}`}
                  </button>
                );
              })}
              <span className="text-[10px] text-[#6E6E76]">
                仅处理缺失镜头，会先弹出 Dry-run 预算预览再确认
              </span>
            </div>
          </details>
        ) : null}

        {activeBatchJobs.length > 0 ? (
          <div className="space-y-2 rounded-lg border border-[#2A2A2F] bg-[#1C1C1F] px-3 py-2">
            {activeBatchJobs.map((job) => (
              <div key={job.id}>
                <div className="flex items-center justify-between gap-2 text-[10px] text-[#A1A1AA]">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#D99B38]" />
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
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#101012]">
                  <div
                    className="h-full rounded-full bg-[#D99B38] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {failedBatchJobs.length > 0 ? (
          <div className="space-y-2 rounded-lg border border-[#D16B7A]/30 bg-[#D16B7A]/[0.06] px-3 py-2">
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
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#DE95A0]">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <AlertTriangle className="h-3 w-3 shrink-0 text-[#D16B7A]" />
                      <span className="truncate">
                        {jobLabel}：{job.stage || job.error || '部分条目失败'}
                        {` · 失败 ${failedCount} 项`}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRetryFailedJob(job.id)}
                      disabled={retryingJobId !== null}
                      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-[#D16B7A]/40 bg-[#1C1C1F] px-2 text-[10px] font-medium text-[#DE95A0] transition hover:bg-[#D16B7A]/15 disabled:cursor-not-allowed disabled:opacity-45"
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
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#101012]">
                    <div
                      className="h-full rounded-full bg-[#D16B7A] transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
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
          outlineEpisodes.length > 0 ? (
            <div className="flex h-full min-h-[360px] items-center justify-center py-4">
              <div className="panel w-full max-w-2xl p-6 sm:p-8">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                      <Clapperboard className="h-6 w-6" />
                    </div>
                    <div>
                      <div className="eyebrow text-[#D99B38]">Outline · 大纲分集待拆解</div>
                      <h2 className="mt-1 text-base font-bold text-[#EAEAE6]">
                        大纲已规划 {outlineEpisodes.length} 集，选一集一键生成剧本并拆解分镜
                      </h2>
                      <p className="mt-1 text-xs leading-5 text-[#A1A1AA]">
                        无需先跳转剧本工坊，直接按大纲分集生成结构化剧本、角色资产与分镜表。
                      </p>
                    </div>
                  </div>
                </div>
                <div className="mt-5 space-y-2.5">
                  {outlineEpisodes.map((outlineEpisode) => {
                    const busy = outlineEpisodeBusy === outlineEpisode.episodeNumber;
                    return (
                      <div
                        key={outlineEpisode.episodeNumber}
                        className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#D99B38]/20 bg-black/20 p-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
                              EP {String(outlineEpisode.episodeNumber).padStart(2, '0')}
                            </span>
                            <h3 className="truncate text-[13px] font-semibold text-[#EAEAE6]">
                              {outlineEpisode.title || `第 ${outlineEpisode.episodeNumber} 集`}
                            </h3>
                          </div>
                          {outlineEpisode.summary ? (
                            <p className="line-clamp-2 text-xs leading-5 text-[#A1A1AA]">
                              {outlineEpisode.summary}
                            </p>
                          ) : null}
                          {outlineEpisode.cliffhanger ? (
                            <p className="text-[11px] leading-5 text-[#6E6E76]">
                              <span className="mr-1.5 inline-flex items-center rounded bg-[#D99B38]/10 px-1 py-0.5 text-[10px] font-medium text-[#D99B38]">
                                结尾卡点
                              </span>
                              {outlineEpisode.cliffhanger}
                            </p>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleGenerateOutlineEpisode(outlineEpisode.episodeNumber)
                          }
                          disabled={outlineEpisodeBusy !== null}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#D99B38] px-2.5 text-[11px] font-medium text-[#141416] transition hover:bg-[#E3AA4B] disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          {busy ? '生成拆解中…' : '生成剧本并拆解分镜'}
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#2A2A2F] pt-4">
                  <span className="text-[11px] text-[#6E6E76]">
                    生成后将自动定位到对应剧集的分镜台。
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('script')}
                    className="btn btn-secondary btn-sm"
                  >
                    前往剧本工坊
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-[360px] items-center justify-center">
              <div className="panel max-w-md p-8 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                  <Clapperboard className="h-6 w-6" />
                </div>
                <h2 className="text-base font-bold text-[#EAEAE6]">当前项目还没有剧集</h2>
                <p className="mt-1.5 text-xs leading-5 text-[#A1A1AA]">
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
          )
        ) : episodeShots.length === 0 ? (
          <div className="flex h-full min-h-[360px] items-center justify-center py-4">
            <div className="panel w-full max-w-2xl border border-[#D99B38]/25 bg-[#141416] p-6 text-left sm:p-8">
              <div className="flex items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="eyebrow text-[#D99B38]">Breakdown · 原地拆解</div>
                  <h2 className="mt-1 text-base font-bold text-[#EAEAE6]">
                    《{episode.title}》还没有分镜镜头
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-[#A1A1AA]">
                    选定节奏密度后直接拆解本集剧本，原地生成角色/场景资产与分镜表，无需先跳转剧本工坊。
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[#EAEAE6]">
                    <span className="mr-1.5 font-mono text-[#D99B38]">01</span>
                    节奏密度
                  </div>
                  <span className="text-[10px] text-[#6E6E76]">决定每镜默认时长与剪辑快慢</span>
                </div>
                <div role="group" aria-label="节奏密度" className="mt-2 grid gap-2 sm:grid-cols-3">
                  {BREAKDOWN_PACING_OPTIONS.map((option) => {
                    const active = pacing === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setPacing(option.value);
                          setTargetDurationSec(option.defaultDurationSec);
                        }}
                        className={cn(
                          'rounded-xl border px-3 py-2.5 text-left transition',
                          active
                            ? 'border-[#D99B38]/70 bg-[#D99B38]/[0.12] text-[#EAEAE6] shadow-[0_0_0_1px_rgba(217,155,56,0.25)]'
                            : 'border-[#2A2A2F] bg-black/20 text-[#A1A1AA] hover:border-[#D99B38]/35 hover:bg-[#D99B38]/[0.04]',
                        )}
                      >
                        <span className="flex items-center justify-between gap-2 text-xs font-semibold">
                          {option.label}
                          {active ? <CheckCircle2 className="h-3.5 w-3.5 text-[#D99B38]" /> : null}
                        </span>
                        <span className="mt-0.5 block text-[10px] leading-4 text-[#6E6E76]">
                          {option.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[#2A2A2F] bg-black/20 px-3 py-2.5">
                  <label
                    htmlFor="breakdown-target-duration"
                    className="text-[11px] font-medium text-[#A1A1AA]"
                  >
                    平均单镜时长
                  </label>
                  <input
                    id="breakdown-target-duration"
                    type="range"
                    min={2}
                    max={12}
                    step={0.5}
                    value={targetDurationSec}
                    onChange={(event) => setTargetDurationSec(Number(event.target.value))}
                    className="min-w-[140px] flex-1 accent-[#D99B38]"
                  />
                  <span className="w-12 text-right font-mono text-xs font-semibold tabular-nums text-[#D99B38]">
                    {targetDurationSec.toFixed(1).replace(/\.0$/, '')}s
                  </span>
                </div>
              </div>

              <div className="mt-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-[#EAEAE6]">
                    <span className="mr-1.5 font-mono text-[#D99B38]">02</span>
                    剧本来源
                  </div>
                  {episodeScenes.length > 0 ? (
                    <span className="rounded bg-[#4EA87E]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#4EA87E]">
                      已自动读取本集场次
                    </span>
                  ) : currentOutlineEpisode ? (
                    <span className="rounded bg-[#D99B38]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#D99B38]">
                      匹配到本集大纲
                    </span>
                  ) : null}
                </div>

                {episodeScenes.length > 0 ? (
                  <div className="mt-2 rounded-xl border border-[#4EA87E]/25 bg-[#4EA87E]/[0.05] px-3 py-2.5 text-xs leading-5 text-[#A1A1AA]">
                    <span className="font-semibold text-[#EAEAE6]">
                      已读取本集 {episodeScenes.length} 场剧本，可直接拆解
                    </span>
                    <span className="ml-1 text-[#6E6E76]">
                      （{sceneScriptText.length} 字 · 场次标题 / 动作 / 台词已自动拼装）
                    </span>
                  </div>
                ) : currentOutlineEpisode ? (
                  <div className="mt-2 rounded-xl border border-[#D99B38]/25 bg-[#D99B38]/[0.05] px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
                        EP {String(currentOutlineEpisode.episodeNumber).padStart(2, '0')}
                      </span>
                      <span className="text-xs font-semibold text-[#EAEAE6]">
                        {currentOutlineEpisode.title ||
                          `第 ${currentOutlineEpisode.episodeNumber} 集`}
                      </span>
                    </div>
                    {currentOutlineEpisode.summary ? (
                      <p className="mt-1.5 text-xs leading-5 text-[#A1A1AA]">
                        {currentOutlineEpisode.summary}
                      </p>
                    ) : null}
                    {currentOutlineEpisode.cliffhanger ? (
                      <p className="mt-1 text-[11px] leading-5 text-[#6E6E76]">
                        结尾卡点：{currentOutlineEpisode.cliffhanger}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-2 rounded-xl border border-[#2A2A2F] bg-black/20 px-3 py-2.5 text-xs leading-5 text-[#6E6E76]">
                    本集暂无场次与大纲梗概，可直接粘贴下方剧本文本进行拆解，或前往剧本工坊补全剧本。
                  </div>
                )}

                <div className="mt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setScriptEditorOpen((open) => !open)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#D99B38] transition hover:text-[#E3AA4B]"
                    >
                      <Sparkles className="h-3 w-3" />
                      {scriptEditorOpen ? '收起待拆解剧本文本' : '粘贴或编辑待拆解剧本文本'}
                      <span className="font-normal text-[#6E6E76]">
                        {effectiveScriptText.trim().length > 0
                          ? `· ${effectiveScriptText.trim().length} 字`
                          : '· 可选'}
                      </span>
                    </button>
                    {scriptDraft !== null && sceneScriptText ? (
                      <button
                        type="button"
                        onClick={() => setScriptDraft(null)}
                        className="text-[10px] text-[#A1A1AA] underline underline-offset-2 hover:text-[#D99B38]"
                      >
                        恢复自动读取本集剧本
                      </button>
                    ) : null}
                  </div>
                  {scriptEditorOpen ? (
                    <textarea
                      value={effectiveScriptText}
                      onChange={(event) => setScriptDraft(event.target.value)}
                      rows={9}
                      placeholder={
                        '在此粘贴或编辑待拆解剧本…\n\n例如：\n第1场 内景 客厅 夜\n林夏站在窗边等待。\n林夏（冷静）：你终于来了。'
                      }
                      className="studio-input mt-2 min-h-[170px] w-full resize-y font-serif text-[13px] leading-7"
                    />
                  ) : null}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#2A2A2F] pt-4">
                {currentOutlineEpisode && episodeScenes.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleGenerateOutlineEpisode(episode.episodeNumber)}
                    disabled={outlineEpisodeBusy !== null || breakdownBusy}
                    className="btn btn-primary btn-sm"
                  >
                    {outlineEpisodeBusy === episode.episodeNumber ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {outlineEpisodeBusy === episode.episodeNumber
                      ? '生成剧本并拆解中…'
                      : '按本集大纲生成剧本并拆解分镜'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleInlineBreakdown()}
                  disabled={
                    breakdownBusy || outlineEpisodeBusy !== null || !effectiveScriptText.trim()
                  }
                  className={cn(
                    'btn btn-sm',
                    currentOutlineEpisode && episodeScenes.length === 0
                      ? 'btn-secondary'
                      : 'btn-primary',
                  )}
                  title={
                    effectiveScriptText.trim()
                      ? `使用 ${pacing} 节奏，目标单镜 ${targetDurationSec}s 原地拆解`
                      : '请先展开并粘贴或编辑待拆解剧本文本'
                  }
                >
                  {breakdownBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Clapperboard className="h-3.5 w-3.5" />
                  )}
                  {breakdownBusy ? '拆解生成中…' : '立即拆解生成分镜'}
                </button>
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="btn btn-secondary btn-sm"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增第一个镜头
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('script')}
                  className="ml-auto text-[11px] text-[#A1A1AA] underline underline-offset-2 transition hover:text-[#D99B38]"
                >
                  去剧本工坊
                </button>
              </div>
            </div>
          </div>
        ) : filteredShots.length === 0 ? (
          <div className="flex h-full min-h-[300px] items-center justify-center">
            <div className="panel max-w-sm p-7 text-center">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-studio-border bg-black/30 text-[#6E6E76]">
                <ImageIcon className="h-5 w-5" />
              </div>
              <h2 className="text-sm font-bold text-[#EAEAE6]">没有符合筛选条件的镜头</h2>
              <p className="mt-1 text-xs text-[#6E6E76]">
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

        {copilotOpen ? (
          <StageCopilotPanel
            projectId={bundle.project.id}
            stage="storyboard"
            episodeId={episode?.id ?? null}
            title="分镜 AI 助手"
            subtitle={
              episode
                ? `当前：EP ${String(episode.episodeNumber).padStart(2, '0')} · ${episode.title}`
                : '请先选择分集'
            }
            emptyHint="说说想优化哪一镜的景别、运镜、时长或提示词。未提及的镜头会自动保留。"
            placeholder="说说想怎么调整分镜… 例如「把前 3 镜压缩到 3 秒内，强化开场节奏」"
            quickStarters={[
              '优化前 3 镜的开场抓人节奏',
              '统一本集光影和视觉提示词风格',
              '检查缺失动作提示词或时长过长的镜头',
            ]}
            onClose={() => setCopilotOpen(false)}
          />
        ) : null}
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
          onConfirm={(ids) => void handleConfirmBatch(ids)}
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
            <h2 className="text-base font-bold text-[#EAEAE6]">新增分镜镜头</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-[#A1A1AA] hover:text-[#EAEAE6]"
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
              <span className="text-[10px] font-normal text-[#6E6E76]">
                已选 {boundAssetIds.length} 个
              </span>
            </div>
            {sortedAssets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-studio-border px-3 py-3 text-center text-[11px] text-[#6E6E76]">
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
                        selected ? 'text-[#EAEAE6]' : 'text-[#A1A1AA] hover:text-[#EAEAE6]',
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
                      <span className="text-[9px] text-[#6E6E76]">
                        {assetTypeLabel(asset.type)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {error ? (
            <div className="rounded-lg border border-[#D16B7A]/35 bg-[#D16B7A]/10 px-3 py-2 text-[11px] text-[#DE95A0]">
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

