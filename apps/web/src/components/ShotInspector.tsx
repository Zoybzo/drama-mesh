import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  LockOpen,
  Mic,
  Save,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import {
  CAMERA_MOVES,
  SHOT_SIZES,
  SHOT_STATUSES,
  compileShotPrompt,
  type Asset,
  type AssetType,
  type CameraMove,
  type FrameTarget,
  type Shot,
  type ShotMediaKind,
  type ShotSize,
  type ShotStatus,
  type UpdateShotInput,
} from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { findShotRenderJob, useStudioStore } from '../store/useStudioStore';
import {
  assetTypeLabel,
  cn,
  copyToClipboard,
  formatMemberTag,
  formatRelativeTime,
  roleColor,
  shotStatusLabel,
} from '../lib/ui';
import { STATUS_UI } from '../lib/ui';
import { ConfirmDialog } from './ConfirmDialog';
import FrameAnnotator from './FrameAnnotator';

interface ShotInspectorProps {
  shotId: string;
  onClose: () => void;
}

interface ShotDraft {
  title: string;
  shotSize: ShotSize;
  cameraMove: CameraMove;
  durationInput: string;
  transition: string;
  status: ShotStatus;
  visualPrompt: string;
  motionPrompt: string;
  groupId: string;
  negativePrompt: string;
  dialogue: string;
  speakerAssetId: string;
  emotion: string;
  boundAssetIds: string[];
  wardrobeId: string;
}

const TRANSITIONS = [
  { value: 'cut', label: '硬切 Cut' },
  { value: 'fade', label: '淡入淡出 Fade' },
  { value: 'dissolve', label: '叠化 Dissolve' },
  { value: 'wipe', label: '划像 Wipe' },
  { value: 'whip_pan', label: '甩镜 Whip Pan' },
  { value: 'match_cut', label: '匹配剪辑 Match Cut' },
  { value: 'zoom', label: '变焦 Zoom' },
];

const ASSET_TYPE_ACCENT: Record<AssetType, string> = {
  character: '#F59E0B',
  scene: '#22D3EE',
  prop: '#A78BFA',
};

function makeShotDraft(shot: Shot): ShotDraft {
  return {
    title: shot.title,
    shotSize: shot.shotSize,
    cameraMove: shot.cameraMove,
    durationInput: String(shot.durationSec),
    transition: shot.transition || 'cut',
    status: shot.status,
    visualPrompt: shot.visualPrompt,
    motionPrompt: shot.motionPrompt ?? '',
    groupId: shot.groupId ?? '',
    negativePrompt: shot.negativePrompt,
    dialogue: shot.dialogue,
    speakerAssetId: shot.speakerAssetId ?? '',
    emotion: shot.emotion,
    boundAssetIds: [...shot.boundAssetIds],
    wardrobeId: shot.wardrobeId ?? '',
  };
}

function draftsEqual(a: ShotDraft, b: ShotDraft): boolean {
  return (
    a.title === b.title &&
    a.shotSize === b.shotSize &&
    a.cameraMove === b.cameraMove &&
    a.durationInput.trim() === b.durationInput.trim() &&
    a.transition === b.transition &&
    a.status === b.status &&
    a.visualPrompt === b.visualPrompt &&
    a.motionPrompt === b.motionPrompt &&
    a.groupId === b.groupId &&
    a.negativePrompt === b.negativePrompt &&
    a.dialogue === b.dialogue &&
    a.speakerAssetId === b.speakerAssetId &&
    a.emotion === b.emotion &&
    a.boundAssetIds.length === b.boundAssetIds.length &&
    a.boundAssetIds.every((id, index) => id === b.boundAssetIds[index]) &&
    a.wardrobeId === b.wardrobeId
  );
}

function clampDuration(raw: string | number): number {
  const value = typeof raw === 'number' ? raw : Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 0.5;
  const clamped = Math.min(120, Math.max(0.5, value));
  return Math.round(clamped * 10) / 10;
}

export default function ShotInspector({ shotId, onClose }: ShotInspectorProps) {
  const shot = useStudioStore(
    (state) => state.bundle?.shots.find((item) => item.id === shotId) ?? null,
  );
  if (!shot) return null;
  return <ShotInspectorBody key={shot.id} shot={shot} onClose={onClose} />;
}

function ShotInspectorBody({ shot, onClose }: { shot: Shot; onClose: () => void }) {
  const bundle = useStudioStore((state) => state.bundle);
  const identity = useStudioStore((state) => state.identity);
  const locks = useStudioStore((state) => state.locks);
  const peers = useStudioStore((state) => state.peers);
  const wsStatus = useStudioStore((state) => state.wsStatus);
  const renderJobs = useStudioStore((state) => state.renderJobs);

  const acquireLock = useStudioStore((state) => state.acquireLock);
  const releaseLock = useStudioStore((state) => state.releaseLock);
  const setActiveEntity = useStudioStore((state) => state.setActiveEntity);
  const clearActiveEntity = useStudioStore((state) => state.clearActiveEntity);
  const updateShot = useStudioStore((state) => state.updateShot);
  const deleteShot = useStudioStore((state) => state.deleteShot);
  const claimShot = useStudioStore((state) => state.claimShot);
  const generateShotFrame = useStudioStore((state) => state.generateShotFrame);
  const generateShotVideo = useStudioStore((state) => state.generateShotVideo);
  const generateShotAudio = useStudioStore((state) => state.generateShotAudio);
  const selectShotTake = useStudioStore((state) => state.selectShotTake);
  const extractLastFrameToShot = useStudioStore((state) => state.extractLastFrameToShot);
  const uploadFile = useStudioStore((state) => state.uploadFile);
  const refreshRenderJob = useStudioStore((state) => state.refreshRenderJob);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [draft, setDraft] = useState<ShotDraft>(() => makeShotDraft(shot));
  const baseDraft = useMemo(() => makeShotDraft(shot), [shot]);
  const lastSyncedAtRef = useRef(shot.updatedAt);
  const prevBaseRef = useRef(baseDraft);

  const [frameTarget, setFrameTarget] = useState<FrameTarget>('start');
  const [frameBusy, setFrameBusy] = useState<FrameTarget | null>(null);
  const [uploadingFrame, setUploadingFrame] = useState<FrameTarget | null>(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [selectingTakeId, setSelectingTakeId] = useState<string | null>(null);
  const [compiledOpen, setCompiledOpen] = useState(false);
  const [compiledTab, setCompiledTab] = useState<'generation' | 'motion'>('generation');
  const [extractingFrame, setExtractingFrame] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [generatingAudio, setGeneratingAudio] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isBusy = Boolean(
    saving ||
      deleting ||
      generatingVideo ||
      generatingAudio ||
      frameBusy ||
      uploadingFrame ||
      uploadingVideo ||
      uploadingAudio ||
      extractingFrame,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [formError, setFormError] = useState('');
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const prevJobIdRef = useRef<string | null>(null);
  const prevJobStatusRef = useRef<string | null>(null);
  const prevWsStatusRef = useRef(wsStatus);

  const renderJob = useMemo(
    () => findShotRenderJob(renderJobs, shot.id),
    [renderJobs, shot.id],
  );

  /* Lock lifecycle */
  useEffect(() => {
    acquireLock('shot', shot.id);
    setActiveEntity('shot', shot.id);
    return () => {
      releaseLock('shot', shot.id);
      clearActiveEntity('shot', shot.id);
    };
  }, [shot.id, acquireLock, releaseLock, setActiveEntity, clearActiveEntity]);

  /* Sync clean draft when shot changes from server / generation */
  useEffect(() => {
    if (shot.updatedAt === lastSyncedAtRef.current) return;
    lastSyncedAtRef.current = shot.updatedAt;
    const previousBase = prevBaseRef.current;
    prevBaseRef.current = baseDraft;
    setDraft((current) => (draftsEqual(current, previousBase) ? baseDraft : current));
  }, [shot.updatedAt, baseDraft]);

  /* Re-acquire soft lock when WS reconnects */
  useEffect(() => {
    if (wsStatus === 'connected' && prevWsStatusRef.current !== 'connected') {
      acquireLock('shot', shot.id);
    }
    prevWsStatusRef.current = wsStatus;
  }, [wsStatus, shot.id, acquireLock]);

  /* Escape to close */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        if (dirtyRef.current) {
          setConfirmDiscard(true);
          return;
        }
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, isBusy]);

  /* Poll active shot-video render job as fallback, and refresh bundle on completion */
  useEffect(() => {
    if (!renderJob || renderJob.type !== 'shot_video' || renderJob.episodeId !== shot.episodeId) {
      return;
    }
    const previousStatus = prevJobStatusRef.current;
    const sameJob = prevJobIdRef.current === renderJob.id;
    prevJobIdRef.current = renderJob.id;
    prevJobStatusRef.current = renderJob.status;
    if (
      renderJob.status === 'completed' &&
      (!sameJob || previousStatus !== 'completed')
    ) {
      void refreshBundle();
    }
    if (renderJob.status === 'queued' || renderJob.status === 'running') {
      const timer = window.setTimeout(() => {
        void refreshRenderJob(renderJob.id);
      }, 1400);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [renderJob, shot.episodeId, refreshRenderJob, refreshBundle]);

  const otherLock =
    locks.find(
      (item) =>
        item.entityType === 'shot' &&
        item.entityId === shot.id &&
        item.clientId !== identity.clientId,
    ) ?? null;
  const lockedByOther = Boolean(otherLock);

  const viewers = peers.filter(
    (peer) =>
      peer.clientId !== identity.clientId &&
      peer.activeEntityType === 'shot' &&
      peer.activeEntityId === shot.id,
  );

  const dirty = useMemo(() => !draftsEqual(draft, baseDraft), [draft, baseDraft]);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const requestClose = () => {
    if (isBusy) return;
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const assets = bundle?.assets ?? [];
  const sortedAssets = useMemo(() => {
    const order: Record<AssetType, number> = { character: 0, scene: 1, prop: 2 };
    return [...assets].sort(
      (a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name),
    );
  }, [assets]);

  const characterAssets = useMemo(
    () => sortedAssets.filter((asset) => asset.type === 'character'),
    [sortedAssets],
  );

  const episodeShots = useMemo(() => {
    if (!bundle) return [];
    return bundle.shots
      .filter((item) => item.episodeId === shot.episodeId)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  }, [bundle, shot.episodeId]);

  const shotNumber = episodeShots.findIndex((item) => item.id === shot.id) + 1;
  const previousShot = shotNumber > 1 ? episodeShots[shotNumber - 2] ?? null : null;
  const canExtractLastFrame = Boolean(previousShot?.videoUrl);

  const pins = useMemo(() => {
    if (!bundle) return [];
    return bundle.pins.filter((pin) => pin.shotId === shot.id);
  }, [bundle, shot.id]);

  const framePins = useMemo(
    () => pins.filter((pin) => pin.frameTarget === frameTarget),
    [pins, frameTarget],
  );

  const startPinCount = pins.filter((pin) => pin.frameTarget === 'start').length;
  const endPinCount = pins.filter((pin) => pin.frameTarget === 'end').length;
  const unresolvedPins = pins.filter((pin) => !pin.resolved).length;

  const compiled = useMemo(() => {
    if (!bundle) return null;
    const previewShot: Shot = {
      ...shot,
      title: draft.title.trim() || shot.title,
      shotSize: draft.shotSize,
      cameraMove: draft.cameraMove,
      durationSec: clampDuration(draft.durationInput),
      transition: draft.transition.trim() || 'cut',
      status: draft.status,
      visualPrompt: draft.visualPrompt,
      motionPrompt: draft.motionPrompt,
      groupId: draft.groupId.trim() || undefined,
      negativePrompt: draft.negativePrompt,
      dialogue: draft.dialogue,
      speakerAssetId: draft.speakerAssetId || undefined,
      emotion: draft.emotion,
      boundAssetIds: draft.boundAssetIds,
      wardrobeId: draft.wardrobeId || undefined,
    };
    const scene = bundle.scenes.find((item) => item.id === shot.sceneId) ?? null;
    return compileShotPrompt({
      project: bundle.project,
      shot: previewShot,
      boundAssets: bundle.assets,
      frameTarget,
      strictBoundIds: true,
      scene,
    });
  }, [bundle, shot, draft, frameTarget]);

  const speakerAsset = draft.speakerAssetId
    ? assets.find((asset) => asset.id === draft.speakerAssetId) ?? null
    : null;

  const imageUrl = frameTarget === 'start' ? shot.startFrameUrl : shot.endFrameUrl;
  const frameLabel = frameTarget === 'start' ? '首帧' : '尾帧';

  const patchDraft = (patch: Partial<ShotDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (formError) setFormError('');
  };

  const handleTakeover = () => {
    if (identity.role !== 'director') {
      pushToast({ tone: 'warning', message: '仅导演角色可强制接管镜头编辑权。' });
      return;
    }
    const sent = acquireLock('shot', shot.id, true);
    if (!sent) {
      pushToast({ tone: 'warning', message: '实时协作未连接，无法接管编辑锁。' });
    }
  };

  const persistDraft = async (): Promise<Shot | null> => {
    if (lockedByOther) {
      setFormError('镜头正被其他成员锁定，请等待释放或由导演强制接管。');
      return null;
    }
    const title = draft.title.trim();
    if (!title) {
      setFormError('请填写镜头标题');
      return null;
    }
    const patch: UpdateShotInput = {
      title,
      shotSize: draft.shotSize,
      cameraMove: draft.cameraMove,
      durationSec: clampDuration(draft.durationInput),
      transition: draft.transition.trim() || 'cut',
      status: draft.status,
      visualPrompt: draft.visualPrompt.trim(),
      motionPrompt: draft.motionPrompt.trim(),
      groupId: draft.groupId.trim() || null,
      negativePrompt: draft.negativePrompt.trim(),
      dialogue: draft.dialogue.trim(),
      speakerAssetId: draft.speakerAssetId || null,
      emotion: draft.emotion.trim(),
      boundAssetIds: draft.boundAssetIds,
      wardrobeId: draft.wardrobeId || null,
    };
    setFormError('');
    setSaving(true);
    const updated = await updateShot(shot.id, patch, {
      successMessage: '镜头修改已保存并同步给全剧组',
    });
    setSaving(false);
    if (updated) {
      setDraft(makeShotDraft(updated));
      lastSyncedAtRef.current = updated.updatedAt;
      prevBaseRef.current = makeShotDraft(updated);
    }
    return updated ?? null;
  };

  const handleSave = async () => {
    await persistDraft();
  };

  const ensureDraftSaved = async (reason: string): Promise<boolean> => {
    if (!dirty) return true;
    const saved = await persistDraft();
    if (!saved) return false;
    pushToast({ tone: 'info', message: `已先自动保存当前草稿，正在${reason}…` });
    return true;
  };

  const handleClaim = async () => {
    if (lockedByOther) return;
    setClaiming(true);
    await claimShot(shot.id);
    setClaiming(false);
  };

  const handleGenerateFrame = async (target: FrameTarget) => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '镜头正被其他成员编辑，无法生成关键帧' });
      return;
    }
    setFrameBusy(target);
    const saved = await ensureDraftSaved(`生成${target === 'start' ? '首帧' : '尾帧'}关键帧`);
    if (!saved) {
      setFrameBusy(null);
      return;
    }
    const result = await generateShotFrame(shot.id, target);
    setFrameBusy(null);
    if (result) {
      setFrameTarget(target);
    }
  };

  const handleUploadFrame = async (file: File | undefined) => {
    if (!file) return;
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '镜头正被其他成员编辑，无法上传关键帧' });
      return;
    }
    setUploadingFrame(frameTarget);
    const uploaded = await uploadFile(file);
    if (uploaded) {
      const patch: UpdateShotInput =
        frameTarget === 'start'
          ? { startFrameUrl: uploaded.url }
          : { endFrameUrl: uploaded.url };
      const updated = await updateShot(shot.id, patch, {
        successMessage: `${frameTarget === 'start' ? '首帧' : '尾帧'}关键帧已上传`,
      });
      if (updated) {
        setDraft((current) => {
          const base = makeShotDraft(updated);
          return draftsEqual(current, baseDraft) ? base : current;
        });
      }
    }
    setUploadingFrame(null);
  };

  const handleExtractLastFrame = async () => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '镜头正被其他成员编辑，无法抽取尾帧' });
      return;
    }
    if (!previousShot) {
      pushToast({ tone: 'warning', message: '当前已是本集第一镜，没有上一镜视频可抽取。' });
      return;
    }
    if (!previousShot.videoUrl) {
      pushToast({ tone: 'warning', message: '上一镜尚未生成视频，无法抽取尾帧。' });
      return;
    }
    setExtractingFrame(true);
    const updated = await extractLastFrameToShot(previousShot.id, shot.id);
    setExtractingFrame(false);
    if (updated) {
      setFrameTarget('start');
    }
  };

  const handleGenerateVideo = async () => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '镜头正被其他成员编辑，无法生成视频' });
      return;
    }
    setGeneratingVideo(true);
    const saved = await ensureDraftSaved('生成镜头视频');
    if (!saved) {
      setGeneratingVideo(false);
      return;
    }
    await generateShotVideo(shot.id);
    setGeneratingVideo(false);
  };

  const handleGenerateAudio = async () => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '镜头正被其他成员编辑，无法生成配音' });
      return;
    }
    if (!draft.dialogue.trim()) {
      pushToast({ tone: 'warning', message: '请先填写对白内容，再生成角色配音。' });
      return;
    }
    setGeneratingAudio(true);
    const saved = await ensureDraftSaved('生成角色配音');
    if (!saved) {
      setGeneratingAudio(false);
      return;
    }
    await generateShotAudio(shot.id);
    setGeneratingAudio(false);
  };

  const handleUploadMedia = async (media: 'video' | 'audio', file: File | undefined) => {
    if (!file) return;
    if (lockedByOther) {
      pushToast({
        tone: 'warning',
        message: `镜头正被其他成员编辑，无法上传本地${media === 'video' ? '视频' : '配音'}`,
      });
      return;
    }
    if (media === 'video') setUploadingVideo(true);
    else setUploadingAudio(true);
    const uploaded = await uploadFile(file);
    if (uploaded) {
      await updateShot(
        shot.id,
        media === 'video' ? { videoUrl: uploaded.url } : { audioUrl: uploaded.url },
        {
          successMessage:
            media === 'video'
              ? '本地镜头视频已上传并同步全剧组'
              : '本地角色配音已上传并同步全剧组',
        },
      );
    }
    if (media === 'video') setUploadingVideo(false);
    else setUploadingAudio(false);
  };

  const handleSelectTake = async (kind: ShotMediaKind, takeId: string) => {
    if (lockedByOther) {
      pushToast({ tone: 'warning', message: '镜头正被其他成员编辑，无法切换素材版本' });
      return;
    }
    setSelectingTakeId(takeId);
    await selectShotTake(shot.id, { kind, takeId });
    setSelectingTakeId(null);
  };

  const handleDelete = async () => {
    if (lockedByOther) {
      const holder = otherLock
        ? formatMemberTag(otherLock.holderRole, otherLock.holderName)
        : '其他成员';
      pushToast({
        tone: 'warning',
        title: '镜头已被锁定',
        message: `${holder} 正在编辑此镜头，无法删除。`,
      });
      setConfirmDelete(false);
      return;
    }
    setDeleting(true);
    const ok = await deleteShot(shot.id);
    setDeleting(false);
    if (ok) onClose();
  };

  const handleCopyPrompt = async () => {
    if (!compiled) return;
    const ok = await copyToClipboard(compiled.fullPrompt);
    pushToast(
      ok
        ? { tone: 'success', message: '编译后的完整一致性提示词已复制到剪贴板' }
        : { tone: 'error', message: '复制失败，请手动选择文本复制' },
    );
  };

  const handleToggleAsset = (assetId: string) => {
    if (lockedByOther) return;
    setDraft((current) => ({
      ...current,
      boundAssetIds: current.boundAssetIds.includes(assetId)
        ? current.boundAssetIds.filter((id) => id !== assetId)
        : [...current.boundAssetIds, assetId],
    }));
    if (formError) setFormError('');
  };

  const handleUploadChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    void handleUploadFrame(file);
  };

  if (!bundle) return null;

  const activeJob =
    renderJob &&
    renderJob.type === 'shot_video' &&
    renderJob.episodeId === shot.episodeId &&
    (renderJob.status === 'queued' || renderJob.status === 'running')
      ? renderJob
      : null;
  const failedJob =
    renderJob &&
    renderJob.type === 'shot_video' &&
    renderJob.episodeId === shot.episodeId &&
    renderJob.status === 'failed'
      ? renderJob
      : null;

  const isMyClaim =
    shot.assigneeName === identity.name && shot.assigneeRole === identity.role;
  const transitionOptions = TRANSITIONS.some((item) => item.value === draft.transition)
    ? TRANSITIONS
    : [{ value: draft.transition, label: draft.transition }, ...TRANSITIONS];
  const boundCount = draft.boundAssetIds.length;
  const selectedWardrobeOptions = sortedAssets
    .filter(
      (asset) =>
        asset.type === 'character' &&
        draft.boundAssetIds.includes(asset.id) &&
        asset.wardrobes.length > 0,
    )
    .flatMap((asset) =>
      asset.wardrobes.map((item) => ({
        value: item.id,
        label: `${asset.name} · ${item.name}`,
      })),
    );

  const renderTakeHistory = (
    kind: ShotMediaKind,
    currentUrl: string | undefined,
    variant: 'image' | 'media',
  ) => {
    const takes = (shot.mediaHistory ?? []).filter((take) => take.kind === kind);
    if (takes.length <= 1) return null;
    return (
      <div className="rounded-xl border border-studio-border-soft bg-black/20 p-2">
        <div className="mb-1.5 px-0.5 text-[10px] font-semibold tracking-wide text-slate-400">
          Take 多版本历史（{takes.length}）
        </div>
        <div className="flex flex-wrap gap-1.5">
          {takes.map((take, index) => {
            const active = take.url === currentUrl;
            const selecting = selectingTakeId === take.id;
            return (
              <button
                key={take.id}
                type="button"
                disabled={lockedByOther || selecting || active}
                onClick={() => void handleSelectTake(kind, take.id)}
                title={`${take.engine ? `引擎：${take.engine} · ` : ''}${formatRelativeTime(take.createdAt)}${active ? ' · 当前使用' : ''}`}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px] font-semibold transition disabled:cursor-default',
                  active
                    ? 'border-amber-400/70 bg-amber-400/15 text-amber-200'
                    : 'border-studio-border bg-studio-panel/60 text-slate-300 hover:border-amber-400/45 hover:text-amber-200 disabled:opacity-50',
                )}
              >
                {selecting ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : variant === 'image' ? (
                  <img
                    src={mediaUrl(take.url)}
                    alt={`V${index + 1}`}
                    loading="lazy"
                    className="h-7 w-10 rounded object-cover"
                  />
                ) : null}
                <span className="timecode">V{index + 1}</span>
                {active ? <span className="text-[9px]">当前</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          requestClose();
        }
      }}
    >
      <aside
        className="drawer-panel flex h-full w-[min(840px,100vw)] flex-col"
        role="dialog"
        aria-modal="true"
        aria-label={`镜头详情 ${shot.title}`}
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-studio-border/80 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10">
              <span className="timecode text-[8px] leading-none text-amber-300/75">SHOT</span>
              <span className="timecode text-sm leading-tight font-bold text-amber-200">
                {String(shotNumber).padStart(2, '0')}
              </span>
            </div>
            <div className="min-w-0">
              <div className="eyebrow flex items-center gap-2">
                <span>Shot Inspector · 镜头详情</span>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-bold',
                    STATUS_UI[draft.status].badge,
                  )}
                >
                  <span
                    className={cn('h-1.5 w-1.5 rounded-full', STATUS_UI[draft.status].dot)}
                  />
                  {shotStatusLabel(draft.status)}
                </span>
                {draft.groupId.trim() ? (
                  <span
                    className="inline-flex max-w-[120px] items-center gap-1 truncate rounded-full border border-violet-400/40 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold text-violet-100"
                    title={`多镜合生分组 ${draft.groupId.trim()}`}
                  >
                    <span className="h-1 w-1 shrink-0 rounded-full bg-violet-300" />
                    {draft.groupId.trim()}
                  </span>
                ) : null}
                {dirty ? (
                  <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                    未保存
                  </span>
                ) : null}
              </div>
              <h2 className="truncate text-base font-bold text-white">
                {draft.title.trim() || '未命名镜头'}
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {unresolvedPins > 0 ? (
              <span className="hidden items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-200 sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                {unresolvedPins} 条未解决批注
              </span>
            ) : null}
            <button
              type="button"
              onClick={requestClose}
              className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white"
              aria-label="关闭镜头详情"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Lock / collab banner */}
          {otherLock ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
              style={{
                borderColor: `${otherLock.holderColor}66`,
                backgroundColor: `${otherLock.holderColor}14`,
              }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="live-dot" style={{ backgroundColor: otherLock.holderColor }} />
                <span
                  className="truncate text-xs font-semibold"
                  style={{ color: otherLock.holderColor }}
                >
                  {formatMemberTag(otherLock.holderRole, otherLock.holderName)} 正在编辑此镜头
                </span>
                <span className="hidden text-[10px] text-slate-400 sm:inline">
                  · 参数已锁定为只读
                </span>
              </div>
              {identity.role === 'director' ? (
                <button type="button" onClick={handleTakeover} className="btn btn-secondary btn-xs">
                  <LockOpen className="h-3 w-3 text-amber-300" />
                  导演强制接管
                </button>
              ) : (
                <span className="rounded-full border border-studio-border bg-black/25 px-2 py-0.5 text-[10px] text-slate-400">
                  仅导演可强制接管
                </span>
              )}
            </div>
          ) : wsStatus !== 'connected' ? (
            <div className="flex items-center gap-2 rounded-xl border border-studio-border-soft bg-black/20 px-3 py-2 text-[11px] text-slate-400">
              <Lock className="h-3.5 w-3.5 text-slate-500" />
              离线编辑模式：修改会直接保存到本机服务，但不会占用协作软锁。
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.05] px-3 py-2 text-[11px] text-emerald-200/90">
              <span className="flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" />
                已申请镜头软锁，你的编辑会实时同步给剧组
              </span>
              {viewers.length > 0 ? (
                <span className="flex items-center gap-1 text-slate-400">
                  {viewers.map((peer) => (
                    <span
                      key={peer.clientId}
                      className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px]"
                      style={{
                        borderColor: `${peer.color}55`,
                        color: peer.color,
                        backgroundColor: `${peer.color}14`,
                      }}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: peer.color }}
                      />
                      {formatMemberTag(peer.role, peer.name)} 在看
                    </span>
                  ))}
                </span>
              ) : null}
            </div>
          )}

          {/* Claim row */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-studio-border-soft bg-studio-panel/50 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-[11px] text-slate-500">镜头负责人</span>
              {shot.assigneeName ? (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    color: shot.assigneeRole
                      ? roleColor(shot.assigneeRole)
                      : identity.color,
                    borderColor: `${shot.assigneeRole ? roleColor(shot.assigneeRole) : identity.color}66`,
                    backgroundColor: `${shot.assigneeRole ? roleColor(shot.assigneeRole) : identity.color}18`,
                  }}
                >
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-black/35 text-[8px] font-bold">
                    {shot.assigneeName.slice(0, 1)}
                  </span>
                  {formatMemberTag(shot.assigneeRole, shot.assigneeName)}
                </span>
              ) : (
                <span className="rounded-full border border-dashed border-studio-border px-2 py-0.5 text-[11px] text-slate-500">
                  尚未认领
                </span>
              )}
              <span className="hidden text-[10px] text-slate-600 sm:inline">
                更新于 {formatRelativeTime(shot.updatedAt)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleClaim()}
              disabled={claiming || lockedByOther || isMyClaim}
              className={cn('btn btn-sm', isMyClaim ? 'btn-secondary' : 'btn-live')}
              title={isMyClaim ? '你已认领此镜头' : '认领此镜头到自己名下'}
            >
              {claiming ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isMyClaim ? (
                <UserCheck className="h-3.5 w-3.5" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              {claiming ? '认领中…' : isMyClaim ? '已由我认领' : '我来认领'}
            </button>
          </div>

          {/* Basic params */}
          <section className="panel-inset space-y-3 p-3.5">
            <h3 className="section-heading">
              <Clapperboard className="h-3.5 w-3.5 text-amber-300" />
              基础参数
            </h3>
            <label className="block">
              <span className="studio-label !text-[10px]">镜头标题</span>
              <input
                type="text"
                value={draft.title}
                onChange={(event) => patchDraft({ title: event.target.value })}
                disabled={lockedByOther}
                placeholder="例：林夏雨夜巷口回头"
                className="studio-input text-sm"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="studio-label !text-[10px]">景别 Shot Size</span>
                <select
                  value={draft.shotSize}
                  onChange={(event) =>
                    patchDraft({ shotSize: event.target.value as ShotSize })
                  }
                  disabled={lockedByOther}
                  className="studio-input text-xs"
                >
                  {SHOT_SIZES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label} · {item.labelEn}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="studio-label !text-[10px]">运镜 Camera Move</span>
                <select
                  value={draft.cameraMove}
                  onChange={(event) =>
                    patchDraft({ cameraMove: event.target.value as CameraMove })
                  }
                  disabled={lockedByOther}
                  className="studio-input text-xs"
                >
                  {CAMERA_MOVES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label} · {item.labelEn}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="studio-label !text-[10px]">时长（秒）</span>
                <input
                  type="number"
                  min={0.5}
                  max={120}
                  step={0.5}
                  value={draft.durationInput}
                  onChange={(event) => patchDraft({ durationInput: event.target.value })}
                  disabled={lockedByOther}
                  className="studio-input timecode text-xs"
                />
              </label>
            </div>
            <label className="block sm:max-w-[50%]">
              <span className="studio-label !text-[10px]">转场 Transition</span>
              <select
                value={draft.transition}
                onChange={(event) => patchDraft({ transition: event.target.value })}
                disabled={lockedByOther}
                className="studio-input text-xs"
              >
                {transitionOptions.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </section>

          {/* Prompts */}
          <section className="panel-inset space-y-3 p-3.5">
            <h3 className="section-heading">
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-amber-400/40 bg-amber-400/10 text-[10px] font-bold text-amber-200">
                1
              </span>
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              画面与运镜提示词 Prompt
              <span className="rounded bg-black/35 px-1.5 font-mono text-[9px] font-normal text-slate-500">
                动静分离
              </span>
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="studio-label !text-[10px] flex items-center gap-1.5">
                  <ImageIcon className="h-3 w-3 text-amber-300" />
                  首帧静态画面提示词 visualPrompt
                </span>
                <textarea
                  value={draft.visualPrompt}
                  onChange={(event) => patchDraft({ visualPrompt: event.target.value })}
                  disabled={lockedByOther}
                  rows={4}
                  placeholder="描述首帧静态构图、光线、角色站位与情绪氛围…"
                  className="studio-input resize-y text-xs leading-5"
                />
              </label>
              <label className="block">
                <span className="studio-label !text-[10px] flex items-center gap-1.5">
                  <Video className="h-3 w-3 text-cyan-300" />
                  视频动态运镜提示词 motionPrompt
                </span>
                <textarea
                  value={draft.motionPrompt}
                  onChange={(event) => patchDraft({ motionPrompt: event.target.value })}
                  disabled={lockedByOther}
                  rows={4}
                  placeholder="描述镜头运动、主体动作、微表情与节奏变化…（留空则使用默认运镜描述）"
                  className="studio-input resize-y text-xs leading-5"
                />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="studio-label !text-[10px]">
                  负面提示词 negativePrompt
                </span>
                <textarea
                  value={draft.negativePrompt}
                  onChange={(event) => patchDraft({ negativePrompt: event.target.value })}
                  disabled={lockedByOther}
                  rows={2}
                  placeholder="需要避免的画面元素（留空则使用默认负面词库）…"
                  className="studio-input resize-y text-xs leading-5"
                />
              </label>
              <label className="block">
                <span className="studio-label !text-[10px]">
                  多镜合生分组 groupId
                </span>
                <input
                  type="text"
                  value={draft.groupId}
                  onChange={(event) => patchDraft({ groupId: event.target.value })}
                  disabled={lockedByOther}
                  maxLength={32}
                  placeholder="例：GROUP-01"
                  className="studio-input font-mono text-xs"
                />
                <span className="mt-1 block text-[10px] leading-4 text-slate-500">
                  同组镜头可在分镜台以 GROUP-* 徽标识别并用于多镜合生，保持角色与场景连续。
                </span>
              </label>
            </div>
          </section>

          {/* Asset binding */}
          <section className="panel-inset space-y-2.5 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="section-heading !mb-0">
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-amber-400/40 bg-amber-400/10 text-[10px] font-bold text-amber-200">
                  1
                </span>
                <ImageIcon className="h-3.5 w-3.5 text-cyan-300" />
                @资产绑定与角色服装
                <span className="timecode rounded bg-black/35 px-1.5 text-[10px] font-normal text-slate-400">
                  已绑 {boundCount} / {sortedAssets.length}
                </span>
              </h3>
              <span className="hidden text-[10px] text-slate-600 sm:inline">
                绑定后自动织入外观、Seed 与参考图锚点
              </span>
            </div>
            {sortedAssets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-studio-border px-3 py-3 text-center text-[11px] text-slate-500">
                还没有定妆资产，请先到「资产定妆库」创建角色 / 场景 / 道具。
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {sortedAssets.map((asset) => {
                  const selected = draft.boundAssetIds.includes(asset.id);
                  const accent = ASSET_TYPE_ACCENT[asset.type];
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => handleToggleAsset(asset.id)}
                      disabled={lockedByOther}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                        selected ? 'text-white' : 'text-slate-400 hover:text-slate-100',
                      )}
                      style={
                        selected
                          ? {
                              borderColor: `${accent}aa`,
                              backgroundColor: `${accent}22`,
                              boxShadow: `inset 0 0 0 1px ${accent}33`,
                            }
                          : { borderColor: '#242D42', backgroundColor: 'rgba(0,0,0,0.2)' }
                      }
                      title={`${assetTypeLabel(asset.type)} · ${asset.name}`}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: accent }}
                      />
                      @{asset.name}
                      <span className="text-[9px] text-slate-500">
                        {assetTypeLabel(asset.type)}
                      </span>
                      {selected ? (
                        <CheckCircle2 className="h-3 w-3" style={{ color: accent }} />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            {selectedWardrobeOptions.length > 0 ? (
              <label className="block border-t border-studio-border-soft pt-2.5">
                <span className="studio-label !text-[10px]">角色服装 Wardrobe</span>
                <select
                  value={draft.wardrobeId}
                  onChange={(event) => patchDraft({ wardrobeId: event.target.value })}
                  disabled={lockedByOther}
                  className="studio-input text-xs"
                >
                  <option value="">不指定 / 使用角色默认服装</option>
                  {selectedWardrobeOptions.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[10px] text-slate-500">
                  绑定多个角色时，将优先按所选服装描述生成一致性提示词。
                </span>
              </label>
            ) : boundCount > 0 ? (
              <p className="border-t border-studio-border-soft pt-2 text-[10px] text-slate-600">
                已绑定角色暂无衣橱造型，可在「资产定妆库」为角色添加多套服装。
              </p>
            ) : null}
          </section>

          {/* Compiled prompt */}
          <section className="panel-inset p-3.5">
            <button
              type="button"
              onClick={() => setCompiledOpen((value) => !value)}
              className="flex w-full items-center justify-between gap-3 text-left"
              aria-expanded={compiledOpen}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-400/10 text-amber-300">
                  <Wand2 className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                    编译后一致性提示词
                    <span className="rounded border border-studio-border bg-black/25 px-1.5 py-px text-[9px] font-normal text-slate-500">
                      compileShotPrompt
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-500">
                    {compiled
                      ? `锚点 ${compiled.anchorAssets.length} 个 · 参考图 ${compiled.referenceImageUrls.length} 张 · 锁定词 ${compiled.lockPhrases.length} 条 · 连续性提示 ${compiled.continuityNotes.length} 条 · 实时随草稿更新`
                      : '等待项目数据…'}
                  </div>
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-1 text-[10px] font-semibold text-amber-200">
                {compiledOpen ? '收起' : '展开查看'}
                {compiledOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </span>
            </button>

            {compiledOpen && compiled ? (
              <div className="mt-3 space-y-3 border-t border-studio-border-soft pt-3">
                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg border border-studio-border bg-black/30 p-0.5">
                      <button
                        type="button"
                        onClick={() => setCompiledTab('generation')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold transition',
                          compiledTab === 'generation'
                            ? 'bg-amber-400/15 text-amber-200'
                            : 'text-slate-400 hover:text-slate-200',
                        )}
                        aria-pressed={compiledTab === 'generation'}
                      >
                        <ImageIcon className="h-3 w-3" />
                        生图 Prompt (generationPrompt)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompiledTab('motion')}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold transition',
                          compiledTab === 'motion'
                            ? 'bg-cyan-400/15 text-cyan-200'
                            : 'text-slate-400 hover:text-slate-200',
                        )}
                        aria-pressed={compiledTab === 'motion'}
                      >
                        <Video className="h-3 w-3" />
                        视频动态 Prompt (videoMotionPrompt)
                      </button>
                    </div>
                    <span className="shrink-0 text-[9px] text-slate-500">
                      {compiledTab === 'generation'
                        ? `参考图 ${compiled.referenceImageUrls.length} 张 · 严格按已绑定资产生成`
                        : '用于视频模型的运镜 / 动作动态提示词'}
                    </span>
                  </div>
                  {compiledTab === 'generation' ? (
                    <pre className="max-h-40 overflow-auto rounded-xl border border-amber-400/25 bg-amber-400/[0.04] p-3 font-mono text-[10px] leading-4 whitespace-pre-wrap break-words text-amber-50/90 select-text">
                      {compiled.generationPrompt}
                    </pre>
                  ) : (
                    <pre className="max-h-40 overflow-auto rounded-xl border border-cyan-400/25 bg-cyan-400/[0.04] p-3 font-mono text-[10px] leading-4 whitespace-pre-wrap break-words text-cyan-50/90 select-text">
                      {compiled.videoMotionPrompt}
                    </pre>
                  )}
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                      Full Prompt
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt()}
                      className="btn btn-secondary btn-xs"
                    >
                      <Copy className="h-3 w-3" />
                      复制完整提示词
                    </button>
                  </div>
                  <pre className="max-h-64 overflow-auto rounded-xl border border-studio-border bg-black/45 p-3 font-mono text-[10px] leading-4 whitespace-pre-wrap break-words text-slate-300 select-text">
                    {compiled.fullPrompt}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                    Negative Prompt
                  </div>
                  <p className="rounded-lg border border-studio-border-soft bg-black/25 px-2.5 py-2 font-mono text-[10px] leading-4 text-slate-400">
                    {compiled.negativePrompt}
                  </p>
                </div>
                {compiled.lockPhrases.length > 0 ? (
                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                      生效连戏锁定词 Lock Phrases
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {compiled.lockPhrases.map((phrase, index) => (
                        <span
                          key={`${phrase}-${index}`}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-100"
                        >
                          <Lock className="h-3 w-3 text-emerald-300" />
                          {phrase}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-600">
                    当前未绑定带连戏锁定词的角色 / 场景资产，锁定词将不会注入提示词。
                  </p>
                )}
                {compiled.anchorAssets.length > 0 ? (
                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                      一致性锚点 Anchors
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {compiled.anchorAssets.map((anchor) => (
                        <span
                          key={anchor.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-studio-border bg-black/25 px-2 py-1 text-[10px] text-slate-300"
                        >
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: ASSET_TYPE_ACCENT[anchor.type] }}
                          />
                          <span className="font-semibold text-white">{anchor.token}</span>
                          {anchor.consistencySeed ? (
                            <span className="timecode text-[9px] text-amber-200/80">
                              {anchor.consistencySeed}
                            </span>
                          ) : (
                            <span className="text-[9px] text-slate-600">无 Seed</span>
                          )}
                          <span
                            className={cn(
                              'text-[9px]',
                              anchor.hasReferenceImage
                                ? 'text-emerald-300/90'
                                : 'text-slate-600',
                            )}
                          >
                            {anchor.hasReferenceImage ? '有参考图' : '无参考图'}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-600">
                    尚未绑定任何资产锚点，编译提示词将不包含角色/场景一致性锁定。
                  </p>
                )}
                {compiled.continuityNotes.length > 0 ? (
                  <div>
                    <div className="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                      连续性提示 Continuity Notes
                    </div>
                    <ul className="space-y-1">
                      {compiled.continuityNotes.map((note, index) => (
                        <li
                          key={index}
                          className="flex items-start gap-1.5 text-[10px] leading-4 text-slate-400"
                        >
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-400/80" />
                          {note}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          {/* Keyframes + annotation */}
          <section className="panel-inset space-y-3 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="section-heading !mb-0">
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-amber-400/40 bg-amber-400/10 text-[10px] font-bold text-amber-200">
                  2
                </span>
                <ImageIcon className="h-3.5 w-3.5 text-amber-300" />
                首/尾关键帧 & 画内审片
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-studio-border bg-black/30 p-0.5">
                  {(['start', 'end'] as FrameTarget[]).map((target) => {
                    const active = frameTarget === target;
                    const count = target === 'start' ? startPinCount : endPinCount;
                    const hasImage = Boolean(target === 'start' ? shot.startFrameUrl : shot.endFrameUrl);
                    return (
                      <button
                        key={target}
                        type="button"
                        onClick={() => setFrameTarget(target)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                          active
                            ? 'bg-amber-400/15 text-amber-200'
                            : 'text-slate-400 hover:text-slate-200',
                        )}
                      >
                        {target === 'start' ? '首帧' : '尾帧'}
                        {hasImage ? (
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              active ? 'bg-amber-300' : 'bg-emerald-400/80',
                            )}
                          />
                        ) : null}
                        {count > 0 ? (
                          <span className="timecode rounded bg-black/35 px-1 text-[9px] text-slate-400">
                            {count}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => void handleGenerateFrame(frameTarget)}
                  disabled={frameBusy !== null || uploadingFrame !== null || lockedByOther}
                  className="btn btn-primary btn-xs"
                  title={`生成${frameLabel}关键帧 PNG`}
                >
                  {frameBusy === frameTarget ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {frameBusy === frameTarget
                    ? '生成中…'
                    : frameBusy
                      ? '队列生成中…'
                      : `生成${frameLabel}关键帧 PNG`}
                </button>
                <button
                  type="button"
                  onClick={() => void handleExtractLastFrame()}
                  disabled={
                    !canExtractLastFrame ||
                    extractingFrame ||
                    frameBusy !== null ||
                    uploadingFrame !== null ||
                    lockedByOther
                  }
                  className={cn(
                    'btn btn-secondary btn-xs',
                    canExtractLastFrame &&
                      '!border-cyan-400/60 !bg-cyan-400/15 !text-cyan-100 hover:!bg-cyan-400/25',
                  )}
                  title={
                    canExtractLastFrame
                      ? `抽取上一镜 #${shotNumber - 1} 的视频尾帧，写入本镜首帧`
                      : previousShot
                        ? `上一镜 #${shotNumber - 1} 暂无视频，无法抽取尾帧`
                        : '本镜为第一镜，没有上一镜视频可抽取'
                  }
                >
                  {extractingFrame ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Clapperboard className="h-3 w-3" />
                  )}
                  {extractingFrame ? '抽帧中…' : '从上一镜视频抽尾帧'}
                </button>
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  disabled={frameBusy !== null || uploadingFrame !== null || lockedByOther}
                  className="btn btn-secondary btn-xs"
                  title={`上传${frameLabel}图片`}
                >
                  {uploadingFrame === frameTarget ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Upload className="h-3 w-3" />
                  )}
                  {uploadingFrame === frameTarget ? '上传中…' : '上传图片'}
                </button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleUploadChange}
                />
              </div>
            </div>

            {renderTakeHistory(
              frameTarget === 'start' ? 'start_frame' : 'end_frame',
              imageUrl,
              'image',
            )}

            <FrameAnnotator
              shotId={shot.id}
              frameTarget={frameTarget}
              imageUrl={imageUrl}
              pins={framePins}
              aspectRatio={bundle.project.aspectRatio}
            />
          </section>

          {/* Video */}
          <section className="panel-inset space-y-3 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="section-heading !mb-0">
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-400/10 text-[10px] font-bold text-cyan-200">
                  3
                </span>
                <Video className="h-3.5 w-3.5 text-cyan-300" />
                镜头运镜视频
                {shot.videoUrl ? (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">
                    已生成
                  </span>
                ) : null}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleGenerateVideo()}
                  disabled={generatingVideo || Boolean(activeJob) || lockedByOther}
                  className="btn btn-primary btn-xs"
                >
                  {generatingVideo || activeJob ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Film className="h-3 w-3" />
                  )}
                  {generatingVideo
                    ? '视频生成中…'
                    : activeJob
                      ? '渲染队列处理中…'
                      : shot.videoUrl
                        ? '重新生成运镜视频'
                        : '生成镜头运镜视频'}
                </button>
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  disabled={uploadingVideo || lockedByOther}
                  className="btn btn-secondary btn-xs"
                  title="上传本地视频文件（.mp4 / .mov / .webm）"
                >
                  {uploadingVideo ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Upload className="h-3 w-3" />
                  )}
                  {uploadingVideo ? '上传中…' : '上传本地视频'}
                </button>
                <input
                  ref={videoInputRef}
                  type="file"
                  accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    void handleUploadMedia('video', file);
                  }}
                />
              </div>
            </div>

            {renderTakeHistory('video', shot.videoUrl, 'media')}

            {activeJob ? (
              <div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.05] p-2.5">
                <div className="flex items-center justify-between text-[10px] text-amber-200">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {activeJob.stage || '渲染中…'}
                  </span>
                  <span className="timecode">{Math.round(activeJob.progress)}%</span>
                </div>
                <div className="studio-skeleton mt-1.5 h-1.5 w-full overflow-hidden rounded-full !bg-black/40">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, activeJob.progress))}%` }}
                  />
                </div>
              </div>
            ) : null}

            {failedJob && !activeJob ? (
              <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                视频生成失败：{failedJob.error || failedJob.stage || '请稍后重试'}
              </div>
            ) : null}

            {shot.videoUrl ? (
              <video
                key={shot.videoUrl}
                controls
                playsInline
                preload="metadata"
                src={mediaUrl(shot.videoUrl)}
                className="max-h-[300px] w-full rounded-xl border border-studio-border bg-black object-contain"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-studio-border bg-black/25 px-4 py-6 text-center">
                <Video className="h-6 w-6 text-slate-600" />
                <p className="text-[11px] text-slate-500">
                  尚未生成镜头视频。绑定资产并填写画面提示词后，一键生成运镜视频。
                </p>
              </div>
            )}
          </section>

          {/* Dialogue + audio */}
          <section className="panel-inset space-y-3 p-3.5">
            <h3 className="section-heading">
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-400/10 text-[10px] font-bold text-emerald-200">
                4
              </span>
              <AudioLines className="h-3.5 w-3.5 text-emerald-300" />
              对白与角色配音
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="studio-label !text-[10px]">说话角色 Speaker</span>
                <select
                  value={draft.speakerAssetId}
                  onChange={(event) => patchDraft({ speakerAssetId: event.target.value })}
                  disabled={lockedByOther}
                  className="studio-input text-xs"
                >
                  <option value="">不指定 / 旁白</option>
                  {characterAssets.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      角色 · {asset.name}
                    </option>
                  ))}
                  {speakerAsset && speakerAsset.type !== 'character' ? (
                    <option value={speakerAsset.id}>
                      {assetTypeLabel(speakerAsset.type)} · {speakerAsset.name}
                    </option>
                  ) : null}
                </select>
              </label>
              <label className="block">
                <span className="studio-label !text-[10px]">情绪 Emotion</span>
                <input
                  type="text"
                  value={draft.emotion}
                  onChange={(event) => patchDraft({ emotion: event.target.value })}
                  disabled={lockedByOther}
                  placeholder="例：压低声音，警惕 / 冷峻克制"
                  className="studio-input text-xs"
                />
              </label>
            </div>
            <label className="block">
              <span className="studio-label !text-[10px]">对白台词 Dialogue</span>
              <textarea
                value={draft.dialogue}
                onChange={(event) => patchDraft({ dialogue: event.target.value })}
                disabled={lockedByOther}
                rows={2}
                placeholder="例：别回头，凶手就在你身后。"
                className="studio-input resize-y text-xs leading-5"
              />
            </label>

            {speakerAsset?.voiceProfile ? (
              <div className="flex items-start gap-1.5 rounded-lg border border-cyan-400/20 bg-cyan-400/[0.05] px-2.5 py-2 text-[10px] leading-4 text-cyan-100/80">
                <Mic className="mt-0.5 h-3 w-3 shrink-0 text-cyan-300" />
                <span>
                  角色音色（{speakerAsset.name}）：{speakerAsset.voiceProfile}
                </span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] text-slate-500">
                {shot.audioUrl ? '已生成配音，可直接试听' : '尚未生成角色配音'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleGenerateAudio()}
                  disabled={generatingAudio || lockedByOther || !draft.dialogue.trim()}
                  className="btn btn-primary btn-xs"
                  title={
                    !draft.dialogue.trim()
                      ? '请先填写对白台词'
                      : '根据对白、情绪与角色音色生成配音'
                  }
                >
                  {generatingAudio ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Mic className="h-3 w-3" />
                  )}
                  {generatingAudio ? '配音生成中…' : shot.audioUrl ? '重新生成角色配音' : '生成角色配音'}
                </button>
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  disabled={uploadingAudio || lockedByOther}
                  className="btn btn-secondary btn-xs"
                  title="上传本地配音文件（.mp3 / .wav / .m4a）"
                >
                  {uploadingAudio ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Upload className="h-3 w-3" />
                  )}
                  {uploadingAudio ? '上传中…' : '上传本地配音'}
                </button>
                <input
                  ref={audioInputRef}
                  type="file"
                  accept=".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/mp4"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    void handleUploadMedia('audio', file);
                  }}
                />
              </div>
            </div>

            {renderTakeHistory('audio', shot.audioUrl, 'media')}

            {shot.audioUrl ? (
              <audio
                key={shot.audioUrl}
                controls
                preload="metadata"
                src={mediaUrl(shot.audioUrl)}
                className="h-10 w-full rounded-lg"
              />
            ) : null}
          </section>

          {/* Step 5: review status */}
          <section className="panel-inset space-y-2.5 p-3.5">
            <h3 className="section-heading">
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-400/10 text-[10px] font-bold text-emerald-200">
                5
              </span>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
              审片状态
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="studio-label !text-[10px]">审片流转状态</span>
                <select
                  value={draft.status}
                  onChange={(event) =>
                    patchDraft({ status: event.target.value as ShotStatus })
                  }
                  disabled={lockedByOther}
                  className="studio-input text-xs"
                >
                  {SHOT_STATUSES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label} · {item.labelEn}
                    </option>
                  ))}
                </select>
              </label>
              <div className="rounded-xl border border-studio-border-soft bg-black/20 px-3 py-2 text-[10px] leading-4 text-slate-400">
                画内批注 {pins.length} 条，其中{' '}
                <span className={unresolvedPins > 0 ? 'font-bold text-rose-300' : 'text-emerald-300'}>
                  {unresolvedPins} 条未解决
                </span>
                。审片通过后可在时间轴统一导出成片。
              </div>
            </div>
          </section>

          {formError ? (
            <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {formError}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-studio-border/80 bg-black/25 px-5 py-3.5">
          {confirmDelete ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/10 px-2 py-1">
              <span className="text-[11px] font-semibold text-rose-200">
                确认删除镜头 #{String(shotNumber).padStart(2, '0')}？
              </span>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="rounded bg-rose-500/85 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
              >
                {deleting ? '删除中…' : '确认删除'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
                className="rounded bg-black/30 px-2 py-0.5 text-[10px] text-slate-300 hover:text-white"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={deleting || saving}
              className="btn btn-ghost btn-xs text-slate-500 hover:!text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除镜头
            </button>
          )}

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDraft(baseDraft)}
              disabled={!dirty || saving || lockedByOther}
              className="btn btn-secondary btn-sm"
              title="放弃未保存的修改"
            >
              还原修改
            </button>
            <button type="button" onClick={requestClose} className="btn btn-secondary btn-sm">
              关闭
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || lockedByOther || !dirty}
              className="btn btn-primary btn-sm"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? '保存中…' : '保存镜头修改'}
            </button>
          </div>
        </footer>
      </aside>
    </div>
    <ConfirmDialog
      open={confirmDiscard}
      title="放弃未保存的修改？"
      description="镜头有未保存的修改，关闭后这些修改将被丢弃且无法恢复。"
      confirmLabel="确认放弃"
      cancelLabel="继续编辑"
      tone="danger"
      onConfirm={() => {
        setConfirmDiscard(false);
        onClose();
      }}
      onCancel={() => setConfirmDiscard(false)}
    />
    </>
  );
}

