import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpenText,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Clock3,
  FileText,
  Flame,
  Loader2,
  Lock,
  LockOpen,
  MapPin,
  MessageSquareText,
  PanelRightOpen,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Trash2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AiBreakdownInput,
  DialogueLineInput,
  Episode,
  PeerPresence,
  ScriptScene,
  UpdateSceneInput,
} from '@drama-mesh/shared';
import { generateEpisodeScript } from '../lib/api-preprod';
import { useStudioStore } from '../store/useStudioStore';
import { ConfirmDialog } from './ConfirmDialog';
import { StageCopilotPanel } from './StageCopilotPanel';
import { StageHeader } from './StageHeader';
import StagingCanvasModal from './StagingCanvasModal';
import {
  cn,
  formatMemberTag,
  formatShortDuration,
  formatRelativeTime,
  initialsOf,
  makeId,
  splitHookTags,
} from '../lib/ui';

const SCRIPT_COPILOT_OPEN_KEY = 'dramamesh.script_copilot_open';

type PendingConfirm = {
  title: string;
  description: string;
  onConfirm: () => void;
};

function ConfirmDialogFromState({
  pendingConfirm,
  onClose,
}: {
  pendingConfirm: PendingConfirm | null;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={pendingConfirm !== null}
      title={pendingConfirm?.title ?? ''}
      description={pendingConfirm?.description ?? ''}
      onCancel={onClose}
      onConfirm={() => {
        const action = pendingConfirm?.onConfirm;
        onClose();
        action?.();
      }}
    />
  );
}

const SAMPLE_SCRIPT = `第1集 雨夜回响

【第1场 外景 霓虹后巷 夜】
暴雨冲刷着老城区的霓虹灯牌，积水映出青色与玫红的倒影。林夏撑着黑伞站在巷口，手机突然震动，屏幕亮起一条匿名短信：「别回头，凶手就在你身后。」
林夏（压低声音，警惕）：谁？出来！
巷子深处传来金属拖地的声响，一道人影缓缓从雨幕里走出。

【第2场 内景 旧书店 夜】
暖黄台灯下，旧书店里堆满泛黄的侦探档案。林夏推门而入，抖落伞上的雨水。
陆沉（冷静克制）：你还是来了。三年前的案子，有人不想让它翻篇。
林夏（目光锐利）：所以你一直在等我？
陆沉把一张烧焦一半的胶片推到桌边，胶片上的人脸，竟和林夏一模一样。

【第3场 外景 天台 雨夜】
城市霓虹在脚下铺成银河。林夏攥紧胶片，背对身后逼近的脚步声。
林夏（内心独白，坚定）：如果真相要我亲手撕开自己，那我也认了。
她猛然回头，黑影里亮起一点猩红的光。`;

const HOOK_PRESETS = ['黄金3秒钩子', '身份反转', '悬念卡点', '情绪爆点', '打脸爽点', '信息差'];

const POLISH_INSTRUCTIONS = [
  '强化爽点、钩子与反转节奏',
  '台词更口语、更短促有力',
  '增强悬念感与结尾卡点',
];

interface DialogueDraft {
  key: string;
  id?: string;
  speaker: string;
  emotion: string;
  text: string;
}

let dialogueKeySeq = 0;
function nextDialogueKey(): string {
  dialogueKeySeq += 1;
  return `dlg-${Date.now()}-${dialogueKeySeq}`;
}

function parseHookTagText(raw: string): string[] {
  return raw
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export default function ScriptStudio() {
  const bundle = useStudioStore((state) => state.bundle);
  const activeEpisodeId = useStudioStore((state) => state.activeEpisodeId);
  const setActiveEpisodeId = useStudioStore((state) => state.setActiveEpisodeId);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);
  const createEpisode = useStudioStore((state) => state.createEpisode);
  const updateEpisode = useStudioStore((state) => state.updateEpisode);
  const deleteEpisode = useStudioStore((state) => state.deleteEpisode);
  const createScene = useStudioStore((state) => state.createScene);
  const reorderScenes = useStudioStore((state) => state.reorderScenes);
  const acquireLock = useStudioStore((state) => state.acquireLock);
  const releaseLock = useStudioStore((state) => state.releaseLock);
  const setActiveEntity = useStudioStore((state) => state.setActiveEntity);
  const clearActiveEntity = useStudioStore((state) => state.clearActiveEntity);
  const activeEntity = useStudioStore((state) => state.activeEntity);
  const identity = useStudioStore((state) => state.identity);
  const locks = useStudioStore((state) => state.locks);
  const peers = useStudioStore((state) => state.peers);
  const pushToast = useStudioStore((state) => state.pushToast);
  const refreshBundle = useStudioStore((state) => state.refreshBundle);

  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [episodeDialog, setEpisodeDialog] = useState<
    { mode: 'create' } | { mode: 'edit'; episode: Episode } | null
  >(null);
  const [deleteEpisodeTarget, setDeleteEpisodeTarget] = useState<Episode | null>(null);
  const [deletingEpisode, setDeletingEpisode] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [stagingSceneId, setStagingSceneId] = useState<string | null>(null);
  const [creatingScene, setCreatingScene] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [outlineBusy, setOutlineBusy] = useState<Record<number, boolean>>({});
  const [outlineBusyMode, setOutlineBusyMode] = useState<
    Record<number, 'script' | 'breakdown' | null>
  >({});
  const [outlineCompareOpen, setOutlineCompareOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(() => {
    try {
      return window.localStorage.getItem(SCRIPT_COPILOT_OPEN_KEY) === '1';
    } catch {
      return false;
    }
  });

  const setCopilotOpenPersisted = (open: boolean) => {
    setCopilotOpen(open);
    try {
      window.localStorage.setItem(SCRIPT_COPILOT_OPEN_KEY, open ? '1' : '0');
    } catch {
      // Ignore storage failures (e.g. private mode).
    }
  };
  const editingRef = useRef<string | null>(null);
  const outlineBusyRef = useRef<Set<number>>(new Set());
  const projectOutline = bundle?.project?.outline ?? null;

  const outlineEpisodes = useMemo(() => {
    const list = projectOutline?.episodes ?? [];
    return [...list].sort((a, b) => a.episodeNumber - b.episodeNumber);
  }, [projectOutline]);

  useEffect(() => {
    editingRef.current = editingSceneId;
  }, [editingSceneId]);

  useEffect(() => {
    const handleOpenBreakdown = () => setBreakdownOpen(true);
    window.addEventListener('drama:open-breakdown', handleOpenBreakdown);
    return () => window.removeEventListener('drama:open-breakdown', handleOpenBreakdown);
  }, []);

  useEffect(() => {
    return () => {
      const id = editingRef.current;
      if (id) {
        releaseLock('scene', id);
        clearActiveEntity('scene', id);
      }
    };
  }, [releaseLock, clearActiveEntity]);

  useEffect(() => {
    const handleOpenBreakdown = (event: Event) => {
      const detail = (event as CustomEvent<{ episodeId?: string }>).detail;
      if (detail?.episodeId) setActiveEpisodeId(detail.episodeId);
      setBreakdownOpen(true);
    };
    window.addEventListener('drama:open-episode-breakdown', handleOpenBreakdown);
    return () =>
      window.removeEventListener('drama:open-episode-breakdown', handleOpenBreakdown);
  }, [setActiveEpisodeId]);

  const episodes = useMemo(() => {
    if (!bundle) return [];
    return [...bundle.episodes].sort(
      (a, b) => a.orderIndex - b.orderIndex || a.episodeNumber - b.episodeNumber,
    );
  }, [bundle]);

  const activeEpisode = useMemo(() => {
    return (
      episodes.find((episode) => episode.id === activeEpisodeId) ?? episodes[0] ?? null
    );
  }, [episodes, activeEpisodeId]);

  const matchedOutlineEpisode = useMemo(() => {
    if (!activeEpisode) return null;
    return (
      projectOutline?.episodes?.find(
        (episode) => episode.episodeNumber === activeEpisode.episodeNumber,
      ) ?? null
    );
  }, [projectOutline, activeEpisode]);

  useEffect(() => {
    setOutlineCompareOpen(false);
  }, [activeEpisode?.id]);

  const scenes = useMemo(() => {
    if (!bundle || !activeEpisode) return [];
    return bundle.scenes
      .filter((scene) => scene.episodeId === activeEpisode.id)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id));
  }, [bundle, activeEpisode]);

  const shotsByEpisode = useMemo(() => {
    const map = new Map<string, { count: number; duration: number }>();
    if (!bundle) return map;
    for (const shot of bundle.shots) {
      const entry = map.get(shot.episodeId) ?? { count: 0, duration: 0 };
      entry.count += 1;
      entry.duration += Number.isFinite(shot.durationSec) ? shot.durationSec : 0;
      map.set(shot.episodeId, entry);
    }
    return map;
  }, [bundle]);

  useEffect(() => {
    if (!activeEpisodeId && episodes.length > 0) {
      setActiveEpisodeId(episodes[0].id);
    }
  }, [activeEpisodeId, episodes, setActiveEpisodeId]);

  const otherLockForScene = (sceneId: string) => {
    return (
      locks.find(
        (lock) =>
          lock.entityType === 'scene' &&
          lock.entityId === sceneId &&
          lock.clientId !== identity.clientId,
      ) ?? null
    );
  };

  const handleSelectEpisode = (episodeId: string) => {
    if (episodeId === activeEpisode?.id) return;
    const proceed = () => {
      if (editingSceneId) {
        releaseLock('scene', editingSceneId);
        clearActiveEntity('scene', editingSceneId);
        setEditingSceneId(null);
        setEditorDirty(false);
      }
      setActiveEpisodeId(episodeId);
    };
    if (editingSceneId && editorDirty) {
      setPendingConfirm({
        title: '放弃未保存的修改？',
        description: '当前场次有未保存的修改，切换分集将放弃这些修改，确定继续吗？',
        onConfirm: proceed,
      });
      return;
    }
    proceed();
  };

  const handleStartEdit = (scene: ScriptScene) => {
    const enterEdit = () => {
      const otherLock = otherLockForScene(scene.id);
      if (otherLock) {
        pushToast({
          tone: 'warning',
          title: '场次已被锁定',
          message: `${formatMemberTag(otherLock.holderRole, otherLock.holderName)} 正在编辑此场次`,
        });
        return;
      }
      acquireLock('scene', scene.id);
      setEditingSceneId(scene.id);
      setActiveEntity('scene', scene.id);
    };

    if (editingSceneId && editingSceneId !== scene.id) {
      const proceed = () => {
        releaseLock('scene', editingSceneId);
        clearActiveEntity('scene', editingSceneId);
        setEditorDirty(false);
        enterEdit();
      };
      if (editorDirty) {
        setPendingConfirm({
          title: '放弃未保存的修改？',
          description: '当前场次有未保存的修改，切换场次将放弃这些修改，确定继续吗？',
          onConfirm: proceed,
        });
        return;
      }
      proceed();
      return;
    }
    enterEdit();
  };

  // External locate requests (e.g. Quality Gate drawer) select a scene via the
  // store's activeEntity; open that scene in the editor so it is truly focused.
  useEffect(() => {
    if (!activeEntity || activeEntity.type !== 'scene') return;
    if (editingSceneId === activeEntity.id) return;
    const target = scenes.find((scene) => scene.id === activeEntity.id);
    if (!target) return;
    if (otherLockForScene(target.id)) return;
    handleStartEdit(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntity?.id, activeEntity?.type, scenes]);

  const handleReleaseEditing = (sceneId: string) => {
    releaseLock('scene', sceneId);
    clearActiveEntity('scene', sceneId);
    setEditingSceneId((current) => (current === sceneId ? null : current));
    setEditorDirty(false);
  };

  const handleForceTakeover = (sceneId: string) => {
    if (identity.role !== 'director') {
      pushToast({
        tone: 'warning',
        message: '仅导演角色可强制接管编辑权，请切换剧组角色后再试。',
      });
      return;
    }
    const sent = acquireLock('scene', sceneId, true);
    if (!sent) {
      pushToast({ tone: 'warning', message: '实时协作未连接，无法接管编辑锁，请稍后再试。' });
      return;
    }
    setEditingSceneId(sceneId);
    setActiveEntity('scene', sceneId);
  };

  const handleAddScene = async () => {
    if (!activeEpisode) {
      pushToast({ tone: 'warning', message: '请先创建或选择一个分集。' });
      return;
    }
    setCreatingScene(true);
    const index = scenes.length + 1;
    const scene = await createScene(activeEpisode.id, {
      orderIndex: scenes.length,
      heading: `第${index}场 · 内景 · 待定地点 · 夜`,
      location: '待定地点',
      timeOfDay: '夜',
      action: '',
      dialogueLines: [],
      hookTag: null,
      notes: '',
    });
    setCreatingScene(false);
    if (scene) {
      acquireLock('scene', scene.id);
      setEditingSceneId(scene.id);
      setActiveEntity('scene', scene.id);
    }
  };

  const handleMoveScene = async (index: number, delta: number) => {
    if (!activeEpisode) return;
    const target = index + delta;
    if (target < 0 || target >= scenes.length) return;
    const blockingLock = otherLockForScene(scenes[index].id) ?? otherLockForScene(scenes[target].id);
    if (blockingLock) {
      pushToast({
        tone: 'warning',
        title: '无法调整场次顺序',
        message: `${formatMemberTag(blockingLock.holderRole, blockingLock.holderName)} 正在编辑相关场次，请等待对方释放或由导演强制接管。`,
      });
      return;
    }
    const ids = scenes.map((scene) => scene.id);
    const temp = ids[index];
    ids[index] = ids[target];
    ids[target] = temp;
    await reorderScenes(activeEpisode.id, ids);
  };

  const handleDeleteEpisode = async () => {
    if (!deleteEpisodeTarget) return;
    setDeletingEpisode(true);
    if (activeEpisode?.id === deleteEpisodeTarget.id && editingSceneId) {
      releaseLock('scene', editingSceneId);
      clearActiveEntity('scene', editingSceneId);
      setEditingSceneId(null);
    }
    const ok = await deleteEpisode(deleteEpisodeTarget.id);
    setDeletingEpisode(false);
    if (ok) setDeleteEpisodeTarget(null);
  };

  const handleGenerateFromOutline = async (episodeNumber: number, autoBreakdown: boolean) => {
    if (!bundle || outlineBusyRef.current.has(episodeNumber)) return;
    outlineBusyRef.current.add(episodeNumber);
    setOutlineBusy((prev) => ({ ...prev, [episodeNumber]: true }));
    setOutlineBusyMode((prev) => ({
      ...prev,
      [episodeNumber]: autoBreakdown ? 'breakdown' : 'script',
    }));
    try {
      const result = await generateEpisodeScript(bundle.project.id, {
        episodeNumber,
        autoBreakdown,
      });
      await refreshBundle();
      const refreshed = useStudioStore.getState().bundle;
      const targetNumber = result.episodeNumber ?? episodeNumber;
      const matchedEpisode =
        refreshed?.episodes.find((episode) => episode.episodeNumber === targetNumber) ??
        refreshed?.episodes.find((episode) => episode.episodeNumber === episodeNumber);
      if (matchedEpisode) setActiveEpisodeId(matchedEpisode.id);
      const fallbackReason = (result as { fallbackReason?: string }).fallbackReason;
      if (fallbackReason) {
        pushToast({
          tone: 'warning',
          title: `第 ${targetNumber} 集剧本已生成（降级输出）`,
          message: fallbackReason,
        });
      } else {
        pushToast({
          tone: 'success',
          title: `第 ${targetNumber} 集剧本已生成`,
          message: `${result.title || '未命名分集'} · ${result.scriptText?.length ?? 0} 字${result.engine ? ` · ${result.engine}` : ''}${autoBreakdown ? ' · 已自动拆解分镜' : ''}`,
        });
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : '生成分集剧本失败，请稍后重试';
      pushToast({
        tone: 'error',
        title: '生成分集剧本失败',
        message,
      });
    } finally {
      outlineBusyRef.current.delete(episodeNumber);
      setOutlineBusy((prev) => {
        const next = { ...prev };
        delete next[episodeNumber];
        return next;
      });
      setOutlineBusyMode((prev) => {
        const next = { ...prev };
        delete next[episodeNumber];
        return next;
      });
    }
  };

  if (!bundle) return null;

  const activeStats = activeEpisode ? shotsByEpisode.get(activeEpisode.id) : undefined;
  const totalDialogueLines = scenes.reduce((sum, scene) => sum + scene.dialogueLines.length, 0);
  const totalHookScenes = scenes.filter((scene) => splitHookTags(scene.hookTag).length > 0).length;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Episode sidebar */}
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-studio-border/70 bg-studio-panel/40 backdrop-blur-sm md:flex xl:w-[272px]">
        <div className="flex items-center justify-between border-b border-studio-border/70 px-3.5 py-3">
          <div>
            <div className="eyebrow">Episodes</div>
            <h2 className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-white">
              <BookOpenText className="h-4 w-4 text-amber-300" />
              分集列表
              <span className="timecode rounded bg-black/35 px-1.5 text-[10px] font-normal text-slate-400">
                {episodes.length}
              </span>
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setEpisodeDialog({ mode: 'create' })}
            className="btn btn-primary btn-xs !px-2"
            title="新建分集"
          >
            <Plus className="h-3.5 w-3.5" />
            新分集
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {episodes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-studio-border p-4 text-center">
              <p className="text-xs text-slate-400">还没有分集</p>
              {outlineEpisodes.length > 0 ? (
                <>
                  <p className="mt-1 text-[10px] font-medium text-[#D99B38]">
                    大纲已有 {outlineEpisodes.length} 集
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void handleGenerateFromOutline(outlineEpisodes[0].episodeNumber, false)
                    }
                    disabled={Boolean(outlineBusy[outlineEpisodes[0].episodeNumber])}
                    className="btn btn-primary btn-xs mt-2 w-full"
                    title={`按大纲生成第 ${outlineEpisodes[0].episodeNumber} 集剧本`}
                  >
                    {outlineBusy[outlineEpisodes[0].episodeNumber] ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {outlineBusy[outlineEpisodes[0].episodeNumber]
                      ? '生成中…'
                      : `按大纲生成第 ${outlineEpisodes[0].episodeNumber} 集`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEpisodeDialog({ mode: 'create' })}
                    className="btn btn-secondary btn-xs mt-1.5 w-full"
                  >
                    <Plus className="h-3 w-3" />
                    创建第 1 集
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setEpisodeDialog({ mode: 'create' })}
                  className="btn btn-secondary btn-xs mt-2"
                >
                  <Plus className="h-3 w-3" />
                  创建第 1 集
                </button>
              )}
            </div>
          ) : (
            episodes.map((episode) => {
              const isActive = episode.id === activeEpisode?.id;
              const stats = shotsByEpisode.get(episode.id);
              const sceneCount = bundle.scenes.filter((scene) => scene.episodeId === episode.id).length;
              return (
                <div
                  key={episode.id}
                  className={cn(
                    'group relative rounded-xl border transition',
                    isActive
                      ? 'border-amber-400/45 bg-amber-400/[0.08] shadow-[inset_3px_0_0_0_#F59E0B]'
                      : 'border-transparent bg-transparent hover:border-studio-border hover:bg-white/[0.035]',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectEpisode(episode.id)}
                    className="block w-full px-3 py-2.5 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'timecode rounded px-1.5 py-0.5 text-[10px] font-bold',
                          isActive
                            ? 'bg-amber-400/20 text-amber-200'
                            : 'bg-black/35 text-slate-400',
                        )}
                      >
                        第 {episode.episodeNumber} 集
                      </span>
                      <span className="timecode text-[10px] text-slate-500">
                        {stats && stats.count > 0 ? formatShortDuration(stats.duration) : '待拆镜'}
                      </span>
                    </div>
                    <div
                      className={cn(
                        'mt-1.5 truncate text-[13px] font-semibold',
                        isActive ? 'text-amber-100' : 'text-slate-200',
                      )}
                    >
                      {episode.title}
                    </div>
                    {episode.synopsis ? (
                      <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-slate-500">
                        {episode.synopsis}
                      </p>
                    ) : null}
                    <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <FileText className="h-2.5 w-2.5" />
                        {sceneCount} 场
                      </span>
                      <span className="text-slate-700">·</span>
                      <span>{stats?.count ?? 0} 镜</span>
                      <span className="text-slate-700">·</span>
                      <span>BGM {Math.round((episode.bgmVolume ?? 0.8) * 100)}%</span>
                    </div>
                  </button>
                  <div className="absolute top-1.5 right-1.5 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setEpisodeDialog({ mode: 'edit', episode });
                      }}
                      className="rounded-md border border-studio-border bg-studio-raised/90 p-1 text-slate-400 hover:text-amber-200"
                      title="编辑分集信息"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setDeleteEpisodeTarget(episode);
                      }}
                      className="rounded-md border border-studio-border bg-studio-raised/90 p-1 text-slate-400 hover:text-rose-300"
                      title="删除分集"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-2 border-t border-studio-border/70 p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2">
              <div className="text-[10px] text-slate-500">本集场次</div>
              <div className="timecode mt-0.5 text-sm font-bold text-slate-100">
                {scenes.length}
              </div>
            </div>
            <div className="rounded-lg border border-studio-border-soft bg-black/20 px-2.5 py-2">
              <div className="text-[10px] text-slate-500">对白条数</div>
              <div className="timecode mt-0.5 text-sm font-bold text-slate-100">
                {totalDialogueLines}
              </div>
            </div>
          </div>
          <p className="text-[10px] leading-4 text-slate-600">
            场次编辑会自动向全剧组申请软锁；离开编辑后自动释放，协作者实时可见。
          </p>
        </div>
      </aside>

      {/* Main script area */}
      <section className="flex min-w-0 flex-1 flex-col">
        {/* Stage header */}
        <StageHeader
          step={3}
          title={activeEpisode ? `剧本场次 · ${activeEpisode.title}` : '剧本场次'}
          subtitle="输入：分集梗概 / 小说原文 → 产出：结构化场次、对白与钩子标签"
          badge={
            <div className="flex flex-wrap items-center gap-1.5">
              {activeEpisode ? (
                <>
                  <span className="rounded bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
                    EP {String(activeEpisode.episodeNumber).padStart(2, '0')}
                  </span>
                  <span className="text-[11px] tabular-nums text-[#A1A1AA]">
                    {scenes.length} 场
                  </span>
                  <span className="text-[11px] tabular-nums text-[#A1A1AA]">
                    {activeStats?.count ?? 0} 镜 ·{' '}
                    {activeStats && activeStats.count > 0
                      ? formatShortDuration(activeStats.duration)
                      : '待分镜'}
                  </span>
                  <span className="text-[11px] tabular-nums text-[#6E6E76]">
                    {totalHookScenes} 钩子
                  </span>
                </>
              ) : (
                <span className="text-[11px] text-[#6E6E76]">尚未创建分集</span>
              )}
              {projectOutline ? (
                <button
                  type="button"
                  onClick={() => setActiveStage('outline')}
                  className="inline-flex items-center gap-1 rounded border border-[#D99B38]/25 bg-[#D99B38]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15"
                  title="打开故事大纲"
                >
                  <BookOpenText className="h-3 w-3" />
                  大纲 · {projectOutline.episodes.length} 集
                </button>
              ) : null}
            </div>
          }
          secondaryActions={
            <>
              <button
                type="button"
                onClick={() => setCopilotOpenPersisted(!copilotOpen)}
                aria-pressed={copilotOpen}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition',
                  copilotOpen
                    ? 'border-[#D99B38]/50 bg-[#D99B38]/15 text-[#D99B38] hover:bg-[#D99B38]/20'
                    : 'border-white/[0.07] bg-[#1C1C1F] text-[#A1A1AA] hover:border-white/[0.12] hover:text-[#EAEAE6]',
                )}
                title="展开或收起剧本 AI 助手，按当前分集对话润色台词与场次"
              >
                <PanelRightOpen className="h-3.5 w-3.5" />
                AI 助手
              </button>
              <button
                type="button"
                onClick={() => setActiveStage('outline')}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.07] bg-[#1C1C1F] px-2 text-[11px] text-[#A1A1AA] transition hover:border-white/[0.12] hover:text-[#EAEAE6]"
                title="打开故事大纲"
              >
                <BookOpenText className="h-3.5 w-3.5" />
                故事大纲
              </button>
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent('drama:open-quality-gate', {
                      detail: { stage: 'script' },
                    }),
                  )
                }
                disabled={!activeEpisode}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.07] bg-[#1C1C1F] px-2 text-[11px] text-[#A1A1AA] transition hover:border-white/[0.12] hover:text-[#EAEAE6] disabled:cursor-not-allowed disabled:opacity-40"
                title={activeEpisode ? '运行 15 道短剧质量门体检' : '先创建或选择一集后再体检'}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                剧本质检
              </button>
              <button
                type="button"
                onClick={() => void handleAddScene()}
                disabled={!activeEpisode || creatingScene || Boolean(editingSceneId)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.07] bg-[#1C1C1F] px-2 text-[11px] text-[#A1A1AA] transition hover:border-white/[0.12] hover:text-[#EAEAE6] disabled:cursor-not-allowed disabled:opacity-40"
                title="新增场次"
              >
                {creatingScene ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                新增场次
              </button>
              <button
                type="button"
                onClick={() => setBreakdownOpen(true)}
                disabled={!activeEpisode && episodes.length > 0}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D99B38]/30 bg-[#D99B38]/10 px-2 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15 disabled:cursor-not-allowed disabled:opacity-40"
                title="AI 一键拆解剧本为场次、资产与分镜"
              >
                <Wand2 className="h-3.5 w-3.5" />
                AI 一键拆解
              </button>
            </>
          }
          primaryAction={
            <button
              type="button"
              onClick={() => setActiveStage('storyboard_design')}
              disabled={scenes.length === 0}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#D99B38] px-2.5 text-[11px] font-medium text-[#141416] transition hover:bg-[#E3AA4B] disabled:cursor-not-allowed disabled:opacity-40"
              title={scenes.length > 0 ? '进入 4. 分镜设计' : '先完成剧本拆解或新增场次'}
            >
              进入分镜设计
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          }
        />

        {/* Scene list */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 sm:px-6">
            {!activeEpisode ? (
              outlineEpisodes.length > 0 ? (
                <div className="space-y-3">
                  <div className="panel flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                        <BookOpenText className="h-5 w-5" />
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-white">
                          大纲已规划 {outlineEpisodes.length} 集，直接生成剧本
                        </h3>
                        <p className="mt-0.5 text-xs leading-5 text-slate-400">
                          按故事大纲逐集生成结构化剧本与场次，也可以顺便自动拆解为分镜。
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEpisodeDialog({ mode: 'create' })}
                        className="btn btn-secondary btn-sm"
                      >
                        <Plus className="h-4 w-4" />
                        新建第 1 集
                      </button>
                      <button
                        type="button"
                        onClick={() => setBreakdownOpen(true)}
                        className="btn btn-secondary btn-sm"
                      >
                        <Wand2 className="h-4 w-4" />
                        AI 一键拆解剧本
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2.5">
                    {outlineEpisodes.map((outlineEpisode) => {
                      const busy = Boolean(outlineBusy[outlineEpisode.episodeNumber]);
                      const mode = outlineBusyMode[outlineEpisode.episodeNumber];
                      return (
                        <div
                          key={outlineEpisode.episodeNumber}
                          className="panel flex flex-wrap items-start justify-between gap-3 p-4"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
                                EP {String(outlineEpisode.episodeNumber).padStart(2, '0')}
                              </span>
                              <h4 className="truncate text-[13px] font-semibold text-[#EAEAE6]">
                                {outlineEpisode.title || `第 ${outlineEpisode.episodeNumber} 集`}
                              </h4>
                            </div>
                            {outlineEpisode.summary ? (
                              <p className="line-clamp-2 text-xs leading-5 text-slate-400">
                                {outlineEpisode.summary}
                              </p>
                            ) : null}
                            {outlineEpisode.cliffhanger ? (
                              <p className="text-[11px] leading-5 text-slate-500">
                                <span className="mr-1.5 inline-flex items-center rounded bg-[#D99B38]/10 px-1 py-0.5 text-[10px] font-medium text-[#D99B38]">
                                  结尾卡点
                                </span>
                                {outlineEpisode.cliffhanger}
                              </p>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleGenerateFromOutline(outlineEpisode.episodeNumber, false)
                              }
                              disabled={busy}
                              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#D99B38] px-2.5 text-[11px] font-medium text-[#141416] transition hover:bg-[#E3AA4B] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {busy && mode === 'script' ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="h-3.5 w-3.5" />
                              )}
                              {busy && mode === 'script' ? '生成中…' : '生成剧本'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleGenerateFromOutline(outlineEpisode.episodeNumber, true)
                              }
                              disabled={busy}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D99B38]/35 bg-[#D99B38]/10 px-2.5 text-[11px] font-medium text-[#D99B38] transition hover:bg-[#D99B38]/15 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {busy && mode === 'breakdown' ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Wand2 className="h-3.5 w-3.5" />
                              )}
                              {busy && mode === 'breakdown'
                                ? '生成拆解中…'
                                : '生成并拆解分镜'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="panel flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                    <BookOpenText className="h-7 w-7" />
                  </div>
                  <h3 className="text-base font-bold text-white">先创建第 1 集，再开始写剧本</h3>
                  <p className="max-w-md text-xs leading-5 text-slate-400">
                    你也可以直接使用 AI 一键拆解，把小说、大纲或剧本片段自动拆解为结构化场次、角色定妆资产与分镜镜头。
                  </p>
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEpisodeDialog({ mode: 'create' })}
                      className="btn btn-primary btn-sm"
                    >
                      <Plus className="h-4 w-4" />
                      新建第 1 集
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownOpen(true)}
                      className="btn btn-secondary btn-sm"
                    >
                      <Wand2 className="h-4 w-4" />
                      AI 一键拆解剧本
                    </button>
                  </div>
                </div>
              )
            ) : scenes.length === 0 ? (
              matchedOutlineEpisode ? (
                <div className="panel flex flex-col gap-4 px-6 py-10">
                  <div className="flex flex-col items-center gap-3 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                      <Sparkles className="h-7 w-7" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <span className="rounded bg-[#D99B38]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
                          EP {String(matchedOutlineEpisode.episodeNumber).padStart(2, '0')}
                        </span>
                        <h3 className="text-base font-bold text-white">
                          {matchedOutlineEpisode.title || activeEpisode.title}
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        本集还没有场次，可以直接按故事大纲生成本集剧本与场次。
                      </p>
                    </div>
                  </div>
                  <div className="mx-auto grid w-full max-w-2xl gap-2.5 rounded-xl border border-[#D99B38]/20 bg-[#D99B38]/[0.04] p-4 text-left sm:grid-cols-2">
                    <div>
                      <div className="text-[10px] font-semibold tracking-wide text-[#D99B38]">
                        本集梗概
                      </div>
                      <p className="mt-1 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                        {matchedOutlineEpisode.summary || '（大纲未填写梗概）'}
                      </p>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold tracking-wide text-[#D99B38]">
                        结尾卡点
                      </div>
                      <p className="mt-1 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                        {matchedOutlineEpisode.cliffhanger || '（大纲未填写结尾卡点）'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleGenerateFromOutline(activeEpisode.episodeNumber, false)
                      }
                      disabled={Boolean(outlineBusy[activeEpisode.episodeNumber])}
                      className="btn btn-primary btn-sm"
                    >
                      {outlineBusy[activeEpisode.episodeNumber] &&
                      outlineBusyMode[activeEpisode.episodeNumber] === 'script' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {outlineBusy[activeEpisode.episodeNumber] &&
                      outlineBusyMode[activeEpisode.episodeNumber] === 'script'
                        ? '生成中…'
                        : '按本集大纲生成剧本'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleGenerateFromOutline(activeEpisode.episodeNumber, true)
                      }
                      disabled={Boolean(outlineBusy[activeEpisode.episodeNumber])}
                      className="btn btn-secondary btn-sm !border-[#D99B38]/35 !text-[#D99B38]"
                    >
                      {outlineBusy[activeEpisode.episodeNumber] &&
                      outlineBusyMode[activeEpisode.episodeNumber] === 'breakdown' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Wand2 className="h-4 w-4" />
                      )}
                      {outlineBusy[activeEpisode.episodeNumber] &&
                      outlineBusyMode[activeEpisode.episodeNumber] === 'breakdown'
                        ? '生成拆解中…'
                        : '生成并拆解分镜'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAddScene()}
                      disabled={creatingScene}
                      className="btn btn-secondary btn-sm"
                    >
                      <Plus className="h-4 w-4" />
                      手动新增第一场
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownOpen(true)}
                      className="btn btn-secondary btn-sm"
                    >
                      <Wand2 className="h-4 w-4" />
                      AI 一键拆解剧本
                    </button>
                  </div>
                </div>
              ) : (
                <div className="panel flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D99B38]/30 bg-[#D99B38]/10 text-[#D99B38]">
                    <Sparkles className="h-7 w-7" />
                  </div>
                  <h3 className="text-base font-bold text-white">本集还没有场次</h3>
                  <p className="max-w-md text-xs leading-5 text-slate-400">
                    手动新增一场，或者把小说/大纲粘进「AI 一键拆解」，自动生成场次、角色资产与分镜脚本。
                  </p>
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleAddScene()}
                      disabled={creatingScene}
                      className="btn btn-primary btn-sm"
                    >
                      <Plus className="h-4 w-4" />
                      手动新增第一场
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownOpen(true)}
                      className="btn btn-secondary btn-sm"
                    >
                      <Wand2 className="h-4 w-4" />
                      AI 一键拆解剧本
                    </button>
                  </div>
                </div>
              )
            ) : (
              <>
                {matchedOutlineEpisode ? (
                  <div className="overflow-hidden rounded-xl border border-[#D99B38]/25 bg-[#D99B38]/[0.05]">
                    <button
                      type="button"
                      onClick={() => setOutlineCompareOpen((open) => !open)}
                      aria-expanded={outlineCompareOpen}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition hover:bg-[#D99B38]/[0.08]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="rounded bg-[#D99B38]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[#D99B38]">
                          EP {String(matchedOutlineEpisode.episodeNumber).padStart(2, '0')}
                        </span>
                        <span className="truncate text-xs font-semibold text-[#EAEAE6]">
                          本集大纲对照 · {matchedOutlineEpisode.title || '未命名'}
                        </span>
                        <span className="hidden text-[10px] text-[#6E6E76] sm:inline">
                          边改剧本边核对梗概与卡点
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[10px] font-medium text-[#D99B38]">
                        {outlineCompareOpen ? '收起' : '展开'}
                        {outlineCompareOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                      </span>
                    </button>
                    {outlineCompareOpen ? (
                      <div className="grid gap-2.5 border-t border-[#D99B38]/15 px-3.5 py-3 sm:grid-cols-2">
                        <div>
                          <div className="text-[10px] font-semibold tracking-wide text-[#D99B38]">
                            本集梗概
                          </div>
                          <p className="mt-1 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                            {matchedOutlineEpisode.summary || '（大纲未填写梗概）'}
                          </p>
                        </div>
                        <div>
                          <div className="text-[10px] font-semibold tracking-wide text-[#D99B38]">
                            结尾卡点
                          </div>
                          <p className="mt-1 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                            {matchedOutlineEpisode.cliffhanger || '（大纲未填写结尾卡点）'}
                          </p>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {scenes.map((scene, index) => (
                  <SceneCard
                    key={scene.id}
                    scene={scene}
                    index={index}
                    total={scenes.length}
                    isEditing={editingSceneId === scene.id}
                    onStartEdit={() => handleStartEdit(scene)}
                    onCancelEdit={() => handleReleaseEditing(scene.id)}
                    onSaved={() => handleReleaseEditing(scene.id)}
                    onForceTakeover={() => handleForceTakeover(scene.id)}
                    onMove={(delta) => void handleMoveScene(index, delta)}
                    reorderDisabled={Boolean(editingSceneId)}
                    onDirtyChange={setEditorDirty}
                    onOpenStaging={() => setStagingSceneId(scene.id)}
                  />
                ))}
              </>
            )}

            {activeEpisode && scenes.length > 0 ? (
              <div className="flex items-center justify-between gap-2 border-t border-studio-border-soft pt-4 pb-6 text-[10px] text-slate-600">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3 w-3" />
                  共 {scenes.length} 场 · {totalDialogueLines} 条对白 · 修改自动实时同步给全剧组
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAddScene()}
                    disabled={Boolean(editingSceneId) || creatingScene}
                    className="btn btn-ghost btn-xs"
                  >
                    <Plus className="h-3 w-3" />
                    继续新增场次
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveStage('storyboard_design')}
                    className="btn btn-secondary btn-xs !border-[#D99B38]/35 !text-[#D99B38]"
                  >
                    进入分镜设计 (4)
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

        {copilotOpen ? (
          <StageCopilotPanel
            projectId={bundle.project.id}
            stage="script"
            episodeId={activeEpisode?.id ?? null}
            title="剧本 AI 助手"
            subtitle={
              activeEpisode
                ? `当前：EP ${String(activeEpisode.episodeNumber).padStart(2, '0')} · ${activeEpisode.title}`
                : '全项目剧本讨论'
            }
            emptyHint="说说想改哪一场、哪句台词或开头钩子。没提到的场次会自动保留。"
            placeholder="说说想怎么改剧本… 例如「把第 1 场前 3 秒冲突再拉紧一点」"
            quickStarters={[
              '强化第 1 场前 3 秒钩子',
              '把本集台词改得更口语有张力',
              '检查本集场次和结尾卡点是否衔接大纲',
            ]}
            onClose={() => setCopilotOpenPersisted(false)}
          />
        ) : null}
      </div>

      {/* Modals */}
      {episodeDialog ? (
        <EpisodeDialog
          mode={episodeDialog.mode}
          episode={episodeDialog.mode === 'edit' ? episodeDialog.episode : undefined}
          nextNumber={episodes.reduce((max, item) => Math.max(max, item.episodeNumber), 0) + 1}
          onClose={() => setEpisodeDialog(null)}
          onCreate={async (title, synopsis) => {
            const created = await createEpisode({ title, synopsis });
            if (created) setEpisodeDialog(null);
          }}
          onUpdate={async (episodeId, title, synopsis) => {
            const updated = await updateEpisode(episodeId, { title, synopsis });
            if (updated) setEpisodeDialog(null);
          }}
        />
      ) : null}

      {deleteEpisodeTarget ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deletingEpisode) {
              setDeleteEpisodeTarget(null);
            }
          }}
        >
          <div className="modal-card max-w-md" role="alertdialog" aria-modal="true">
            <div className="flex items-start gap-3 p-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-400/35 bg-rose-500/10 text-rose-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">删除分集？</h3>
                <p className="mt-1.5 text-xs leading-5 text-slate-400">
                  即将删除第 {deleteEpisodeTarget.episodeNumber} 集
                  <span className="mx-1 font-semibold text-rose-200">
                    《{deleteEpisodeTarget.title}》
                  </span>
                  及其下的全部场次、分镜与批注，操作无法撤销。
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-5 py-3">
              <button
                type="button"
                onClick={() => setDeleteEpisodeTarget(null)}
                disabled={deletingEpisode}
                className="btn btn-secondary btn-sm"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteEpisode()}
                disabled={deletingEpisode}
                className="btn btn-danger btn-sm"
              >
                {deletingEpisode ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deletingEpisode ? '删除中…' : '确认删除本集'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {breakdownOpen ? (
        <BreakdownModal
          activeEpisode={activeEpisode}
          onClose={() => setBreakdownOpen(false)}
        />
      ) : null}

      <StagingCanvasModal
        open={Boolean(stagingSceneId)}
        scene={scenes.find((item) => item.id === stagingSceneId) ?? null}
        onClose={() => setStagingSceneId(null)}
      />

      <ConfirmDialogFromState
        pendingConfirm={pendingConfirm}
        onClose={() => setPendingConfirm(null)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Lock Banner                                                                 */
/* -------------------------------------------------------------------------- */

function LockBanner({
  lock,
  canForce,
  onForce,
  note,
}: {
  lock: { holderName: string; holderRole: ScriptScene['updatedBy'] extends string ? import('@drama-mesh/shared').StudioRole : never; holderColor: string };
  canForce: boolean;
  onForce: () => void;
  note?: string;
}) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
      style={{
        borderColor: `${lock.holderColor}66`,
        backgroundColor: `${lock.holderColor}14`,
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <div
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-[9px] font-bold"
          style={{
            backgroundColor: `${lock.holderColor}25`,
            borderColor: lock.holderColor,
            color: lock.holderColor,
          }}
        >
          {initialsOf(lock.holderName)}
        </div>
        <span className="live-dot" style={{ backgroundColor: lock.holderColor }} />
        <span className="truncate text-xs font-semibold" style={{ color: lock.holderColor }}>
          {formatMemberTag(lock.holderRole, lock.holderName)} 正在编辑
        </span>
        {note ? <span className="hidden text-[10px] text-slate-400 sm:inline">· {note}</span> : null}
      </div>
      {canForce ? (
        <button type="button" onClick={onForce} className="btn btn-secondary btn-xs">
          <LockOpen className="h-3 w-3 text-amber-300" />
          导演强制接管
        </button>
      ) : (
        <span className="flex items-center gap-1 rounded-full border border-studio-border bg-black/25 px-2 py-0.5 text-[10px] text-slate-400">
          <Lock className="h-3 w-3" />
          仅导演可强制接管
        </span>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Scene Card (view + inline editor)                                          */
/* -------------------------------------------------------------------------- */

function SceneCard({
  scene,
  index,
  total,
  isEditing,
  onStartEdit,
  onCancelEdit,
  onSaved,
  onForceTakeover,
  onMove,
  reorderDisabled,
  onDirtyChange,
  onOpenStaging,
}: {
  scene: ScriptScene;
  index: number;
  total: number;
  isEditing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaved: () => void;
  onForceTakeover: () => void;
  onMove: (delta: number) => void;
  reorderDisabled: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onOpenStaging: () => void;
}) {
  const identity = useStudioStore((state) => state.identity);
  const locks = useStudioStore((state) => state.locks);
  const peers = useStudioStore((state) => state.peers);
  const deleteScene = useStudioStore((state) => state.deleteScene);
  const pushToast = useStudioStore((state) => state.pushToast);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const otherLock =
    locks.find(
      (lock) =>
        lock.entityType === 'scene' &&
        lock.entityId === scene.id &&
        lock.clientId !== identity.clientId,
    ) ?? null;

  const viewers = useMemo(() => {
    return peers.filter(
      (peer) =>
        peer.clientId !== identity.clientId &&
        peer.activeEntityType === 'scene' &&
        peer.activeEntityId === scene.id &&
        peer.clientId !== otherLock?.clientId,
    );
  }, [peers, identity.clientId, scene.id, otherLock?.clientId]);

  const hookTags = splitHookTags(scene.hookTag);
  const isLocked = Boolean(otherLock);

  const handleDelete = async () => {
    if (otherLock) {
      pushToast({
        tone: 'warning',
        title: '场次已被锁定',
        message: `${formatMemberTag(otherLock.holderRole, otherLock.holderName)} 正在编辑此场次，无法删除。`,
      });
      setConfirmDelete(false);
      return;
    }
    setDeleting(true);
    const ok = await deleteScene(scene.id);
    setDeleting(false);
    if (ok) setConfirmDelete(false);
  };

  return (
    <article
      className={cn(
        'relative overflow-hidden rounded-2xl border bg-studio-panel/70 transition duration-200',
        isEditing
          ? 'border-amber-400/55 shadow-[0_0_0_1px_rgba(245,158,11,0.18),0_18px_45px_-30px_rgba(245,158,11,0.45)]'
          : otherLock
            ? 'bg-studio-panel/60'
            : 'border-studio-border hover:border-studio-border-strong',
      )}
      style={
        otherLock
          ? {
              borderColor: `${otherLock.holderColor}88`,
              boxShadow: `0 0 0 1px ${otherLock.holderColor}33, 0 18px 45px -32px ${otherLock.holderColor}66`,
            }
          : isEditing
            ? undefined
            : { borderColor: 'var(--color-studio-border, #242D42)' }
      }
    >
      {/* Top accent */}
      <div
        className={cn(
          'h-[2px] w-full',
          isEditing
            ? 'bg-gradient-to-r from-amber-400 via-amber-300/60 to-transparent'
            : 'bg-gradient-to-r from-studio-border via-transparent to-transparent',
        )}
        style={otherLock ? { background: `linear-gradient(90deg, ${otherLock.holderColor}, transparent)` } : undefined}
      />

      {/* Lock banner */}
      {otherLock ? (
        <div className="px-4 pt-3">
          <LockBanner
            lock={otherLock}
            canForce={identity.role === 'director'}
            onForce={onForceTakeover}
            note={isEditing ? '你正在编辑的本场已进入只读保护' : undefined}
          />
        </div>
      ) : null}

      {isEditing ? (
        <SceneEditor
          scene={scene}
          lockedByOther={isLocked}
          onCancel={onCancelEdit}
          onSaved={onSaved}
          onDirtyChange={onDirtyChange}
          onOpenStaging={onOpenStaging}
        />
      ) : (
        <div className="p-4 sm:p-5">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="timecode rounded-md border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                  SCENE {String(index + 1).padStart(2, '0')}
                </span>
                <h3 className="text-[15px] font-bold tracking-tight text-white">
                  {scene.heading}
                </h3>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {scene.location ? (
                  <span className="chip !py-0.5 !text-[10px]">
                    <Clapperboard className="h-3 w-3 text-slate-500" />
                    {scene.location}
                  </span>
                ) : null}
                {scene.timeOfDay ? (
                  <span className="chip !py-0.5 !text-[10px]">
                    <Clock3 className="h-3 w-3 text-cyan-300/80" />
                    {scene.timeOfDay}
                  </span>
                ) : null}
                {hookTags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200"
                  >
                    <Flame className="h-2.5 w-2.5" />
                    {tag}
                  </span>
                ))}
                {viewers.map((peer) => (
                  <span
                    key={peer.clientId}
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      borderColor: `${peer.color}55`,
                      backgroundColor: `${peer.color}14`,
                      color: peer.color,
                    }}
                    title={`${formatMemberTag(peer.role, peer.name)} 正在查看本场`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: peer.color }}
                    />
                    {formatMemberTag(peer.role, peer.name)} 正在查看
                  </span>
                ))}
                {isEditing ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                    <span className="live-dot !bg-amber-400" />
                    你正在编辑
                  </span>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              {!isEditing ? (
                <>
                  <button
                    type="button"
                    onClick={() => onMove(-1)}
                    disabled={index === 0 || reorderDisabled}
                    className="btn btn-ghost btn-xs !px-1.5 disabled:opacity-30"
                    title="上移场次"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMove(1)}
                    disabled={index === total - 1 || reorderDisabled}
                    className="btn btn-ghost btn-xs !px-1.5 disabled:opacity-30"
                    title="下移场次"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenStaging}
                    className="btn btn-secondary btn-xs !border-cyan-400/35 !text-cyan-200"
                    title="打开 2D 俯视舞台画布，调度本场开场站位与走位句"
                  >
                    <MapPin className="h-3 w-3" />
                    2D 开场站位
                  </button>
                  {confirmDelete ? (
                    <div className="ml-1 flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-500/10 px-1.5 py-0.5">
                      <span className="text-[10px] font-semibold text-rose-200">删除本场？</span>
                      <button
                        type="button"
                        onClick={() => void handleDelete()}
                        disabled={deleting}
                        className="rounded bg-rose-500/80 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-rose-500"
                      >
                        {deleting ? '…' : '确认'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        disabled={deleting}
                        className="rounded bg-black/30 px-1.5 py-0.5 text-[10px] text-slate-300 hover:text-white"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={onStartEdit}
                        disabled={Boolean(otherLock)}
                        className={cn(
                          'btn btn-secondary btn-xs',
                          otherLock && 'cursor-not-allowed opacity-45',
                        )}
                        title={otherLock ? '该场次正被他人编辑，需导演接管' : '编辑场次'}
                      >
                        <Pencil className="h-3 w-3" />
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="btn btn-ghost btn-xs !px-1.5 text-slate-500 hover:!text-rose-300"
                        title="删除场次"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </>
              ) : null}
            </div>
          </div>

          {/* Action */}
          {scene.action ? (
            <p className="mt-3.5 text-[13px] leading-6 text-slate-300 whitespace-pre-wrap">
              {scene.action}
            </p>
          ) : (
            <p className="mt-3.5 text-xs text-slate-600 italic">（尚未填写画面动作描述）</p>
          )}

          {/* Dialogue */}
          {scene.dialogueLines.length > 0 ? (
            <div className="mt-3.5 space-y-1.5 rounded-xl border border-studio-border-soft bg-black/20 p-3">
              {scene.dialogueLines.map((line) => (
                <div key={line.id} className="flex flex-wrap items-baseline gap-x-1.5 text-[13px] leading-6">
                  <span className="font-bold text-amber-200">{line.speaker}</span>
                  {line.emotion ? (
                    <span className="text-[11px] text-slate-500">（{line.emotion}）</span>
                  ) : null}
                  <span className="text-slate-500">：</span>
                  <span className="text-slate-100">{line.text}</span>
                </div>
              ))}
            </div>
          ) : null}

          {/* Opening staging blocking */}
          {scene.staging?.blockingText ? (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.05] px-3 py-2">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold tracking-wide text-emerald-300/90">
                  <span>开场站位调度</span>
                  {scene.staging.placements?.length ? (
                    <span className="rounded-full border border-emerald-400/25 bg-black/20 px-1.5 py-0 text-[9px] font-normal text-emerald-200/80">
                      {scene.staging.placements.length} 个节点
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                  {scene.staging.blockingText}
                </p>
              </div>
            </div>
          ) : null}

          {/* Notes */}
          {scene.notes ? (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-cyan-400/20 bg-cyan-400/[0.05] px-3 py-2">
              <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
              <div>
                <div className="text-[10px] font-semibold tracking-wide text-cyan-300/90">
                  导演备注
                </div>
                <p className="mt-0.5 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
                  {scene.notes}
                </p>
              </div>
            </div>
          ) : null}

          <div className="mt-3.5 flex items-center justify-between border-t border-studio-border-soft pt-2.5 text-[10px] text-slate-600">
            <span>
              最后更新：{scene.updatedBy || '未知'}
              <span className="mx-1">·</span>
              {formatRelativeTime(scene.updatedAt)}
            </span>
            <span className="timecode">#{String(index + 1).padStart(2, '0')}</span>
          </div>
        </div>
      )}
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* Scene Editor                                                               */
/* -------------------------------------------------------------------------- */

function SceneEditor({
  scene,
  lockedByOther,
  onCancel,
  onSaved,
  onDirtyChange,
  onOpenStaging,
}: {
  scene: ScriptScene;
  lockedByOther: boolean;
  onCancel: () => void;
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onOpenStaging: () => void;
}) {
  const updateScene = useStudioStore((state) => state.updateScene);
  const pushToast = useStudioStore((state) => state.pushToast);

  const [heading, setHeading] = useState(scene.heading);
  const [location, setLocation] = useState(scene.location);
  const [timeOfDay, setTimeOfDay] = useState(scene.timeOfDay || '夜');
  const [hookTag, setHookTag] = useState(scene.hookTag ?? '');
  const [action, setAction] = useState(scene.action);
  const [notes, setNotes] = useState(scene.notes);
  const [lines, setLines] = useState<DialogueDraft[]>(() =>
    scene.dialogueLines.map((line) => ({
      key: line.id || nextDialogueKey(),
      id: line.id,
      speaker: line.speaker,
      emotion: line.emotion || '平静',
      text: line.text,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  const buildSignature = (
    values: {
      heading: string;
      location: string;
      timeOfDay: string;
      hookTag: string;
      action: string;
      notes: string;
    },
    dialogue: DialogueDraft[],
  ) =>
    JSON.stringify({
      ...values,
      lines: dialogue.map((line) => ({
        id: line.id ?? null,
        speaker: line.speaker,
        emotion: line.emotion,
        text: line.text,
      })),
    });

  const draftSignature = buildSignature(
    { heading, location, timeOfDay, hookTag, action, notes },
    lines,
  );
  const baselineRef = useRef<string | null>(null);
  if (baselineRef.current === null) baselineRef.current = draftSignature;
  const dirty = draftSignature !== baselineRef.current;
  const lastSceneVersionRef = useRef('');

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    return () => onDirtyChange(false);
  }, [onDirtyChange]);

  // Sync remote WS edits when the local form has no unsaved changes.
  useEffect(() => {
    const version = JSON.stringify([
      scene.updatedAt,
      scene.heading,
      scene.location,
      scene.timeOfDay,
      scene.hookTag,
      scene.action,
      scene.notes,
      scene.dialogueLines,
    ]);
    if (lastSceneVersionRef.current === '') {
      lastSceneVersionRef.current = version;
      return;
    }
    if (version === lastSceneVersionRef.current) return;
    lastSceneVersionRef.current = version;
    if (dirty) return;
    const remoteLines: DialogueDraft[] = scene.dialogueLines.map((line) => ({
      key: line.id || nextDialogueKey(),
      id: line.id,
      speaker: line.speaker,
      emotion: line.emotion || '平静',
      text: line.text,
    }));
    const nextValues = {
      heading: scene.heading,
      location: scene.location,
      timeOfDay: scene.timeOfDay || '夜',
      hookTag: scene.hookTag ?? '',
      action: scene.action,
      notes: scene.notes,
    };
    setHeading(nextValues.heading);
    setLocation(nextValues.location);
    setTimeOfDay(nextValues.timeOfDay);
    setHookTag(nextValues.hookTag);
    setAction(nextValues.action);
    setNotes(nextValues.notes);
    setLines(remoteLines);
    baselineRef.current = buildSignature(nextValues, remoteLines);
    setFormError('');
    pushToast({
      tone: 'info',
      title: '已同步协作更新',
      message: '其他成员刚刚更新了本场次，内容已自动同步。',
    });
  }, [scene, dirty, pushToast]);

  const handleCancel = () => {
    if (dirty) {
      setPendingConfirm({
        title: '放弃并退出编辑？',
        description: '当前场次有未保存的修改，确定放弃并退出编辑吗？',
        onConfirm: onCancel,
      });
      return;
    }
    onCancel();
  };

  const addLine = () => {
    setLines((current) => [
      ...current,
      { key: nextDialogueKey(), speaker: '', emotion: '平静', text: '' },
    ]);
  };

  const updateLine = (key: string, patch: Partial<DialogueDraft>) => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  };

  const removeLine = (key: string) => {
    setLines((current) => current.filter((line) => line.key !== key));
  };

  const toggleHookTag = (tag: string) => {
    const current = parseHookTagText(hookTag);
    const next = current.includes(tag)
      ? current.filter((item) => item !== tag)
      : [...current, tag];
    setHookTag(next.join('，'));
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (lockedByOther) {
      setFormError('本场次正被其他成员锁定，请先由导演强制接管或等待对方释放。');
      return;
    }
    const trimmedHeading = heading.trim();
    if (!trimmedHeading) {
      setFormError('请填写场次标题（如：第1场 · 内景 · 旧书店 · 夜）');
      return;
    }
    const prepared: DialogueLineInput[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const speaker = line.speaker.trim();
      const text = line.text.trim();
      if (!speaker && !text) continue;
      if (!speaker) {
        setFormError(`第 ${i + 1} 条对白缺少说话角色`);
        return;
      }
      if (!text) {
        setFormError(`第 ${i + 1} 条对白缺少台词内容`);
        return;
      }
      prepared.push({
        ...(line.id ? { id: line.id } : {}),
        speaker,
        emotion: line.emotion.trim() || '平静',
        text,
      });
    }
    setFormError('');
    setSaving(true);
    const patch: UpdateSceneInput = {
      heading: trimmedHeading,
      location: location.trim(),
      timeOfDay: timeOfDay.trim() || '夜',
      action: action.trim(),
      dialogueLines: prepared,
      hookTag: hookTag.trim() ? hookTag.trim() : null,
      notes: notes.trim(),
    };
    const updated = await updateScene(scene.id, patch);
    setSaving(false);
    if (updated) onSaved();
  };

  const currentTags = parseHookTagText(hookTag);

  return (
    <form onSubmit={handleSave} className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="timecode rounded-md border border-amber-400/50 bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
            正在编辑场次
          </span>
          <span className="flex items-center gap-1 text-[10px] text-amber-200/80">
            <span className="live-dot !bg-amber-400" />
            已向全剧组广播编辑锁
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenStaging}
            disabled={saving || lockedByOther}
            className="btn btn-secondary btn-xs !border-cyan-400/35 !text-cyan-200"
            title="打开 2D 俯视舞台画布，调度本场开场站位与走位句"
          >
            <MapPin className="h-3 w-3" />
            2D 开场站位
          </button>
          <button
            type="button"
            onClick={handleCancel}
            disabled={saving}
            className="btn btn-secondary btn-xs"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving || lockedByOther}
            className="btn btn-primary btn-xs"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
            {saving ? '保存中…' : '保存场次'}
          </button>
        </div>
      </div>

      {scene.staging?.blockingText ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.05] px-3 py-2">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
          <div className="min-w-0">
            <div className="text-[10px] font-semibold tracking-wide text-emerald-300/90">
              已保存的开场走位句（保存场次后同步进分镜提示词）
            </div>
            <p className="mt-0.5 text-xs leading-5 text-slate-300 whitespace-pre-wrap">
              {scene.staging.blockingText}
            </p>
          </div>
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        <label className="block">
          <span className="studio-label !text-[10px]">场景头 Heading</span>
          <input
            type="text"
            value={heading}
            onChange={(event) => setHeading(event.target.value)}
            disabled={lockedByOther}
            placeholder="例：第1场 · 外景 · 霓虹后巷 · 夜"
            className="studio-input text-sm"
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="studio-label !text-[10px]">地点 Location</span>
            <input
              type="text"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              disabled={lockedByOther}
              placeholder="例：霓虹后巷 / 旧书店"
              className="studio-input text-xs"
            />
          </label>
          <label className="block">
            <span className="studio-label !text-[10px]">昼夜 / 时间 Time of Day</span>
            <select
              value={timeOfDay}
              onChange={(event) => setTimeOfDay(event.target.value)}
              disabled={lockedByOther}
              className="studio-input text-xs"
            >
              {['日', '夜', '清晨', '黄昏', '雨夜', '深夜', '黄昏后'].map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
              {!['日', '夜', '清晨', '黄昏', '雨夜', '深夜', '黄昏后'].includes(timeOfDay) ? (
                <option value={timeOfDay}>{timeOfDay}</option>
              ) : null}
            </select>
          </label>
        </div>

        <div>
          <span className="studio-label !text-[10px]">爽点 / 钩子标签</span>
          <input
            type="text"
            value={hookTag}
            onChange={(event) => setHookTag(event.target.value)}
            disabled={lockedByOther}
            placeholder="多个标签用中文逗号分隔，例如：黄金3秒钩子，身份反转"
            className="studio-input text-xs"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {HOOK_PRESETS.map((tag) => {
              const active = currentTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  disabled={lockedByOther}
                  onClick={() => toggleHookTag(tag)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition disabled:opacity-50',
                    active
                      ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                      : 'border-studio-border bg-black/20 text-slate-400 hover:border-amber-400/40 hover:text-amber-200',
                  )}
                >
                  <Flame className="h-2.5 w-2.5" />
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        <label className="block">
          <span className="studio-label !text-[10px]">画面动作 / 场景描述 Action</span>
          <textarea
            value={action}
            onChange={(event) => setAction(event.target.value)}
            disabled={lockedByOther}
            rows={4}
            placeholder="描述镜头里的画面动作、环境氛围与人物调度…"
            className="studio-input resize-y text-xs leading-6"
          />
        </label>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="studio-label !mb-0 flex items-center gap-1.5 !text-[10px]">
              <MessageSquareText className="h-3.5 w-3.5 text-amber-300" />
              角色对白（{lines.length}）
            </span>
            <button
              type="button"
              onClick={addLine}
              disabled={lockedByOther}
              className="btn btn-secondary btn-xs"
            >
              <Plus className="h-3 w-3" />
              添加对白
            </button>
          </div>
          {lines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-studio-border px-3 py-4 text-center text-[11px] text-slate-500">
              本场暂无对白，点击「添加对白」记录角色台词与情绪。
            </div>
          ) : (
            <div className="space-y-2">
              {lines.map((line, lineIndex) => (
                <div
                  key={line.key}
                  className="rounded-xl border border-studio-border-soft bg-black/20 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="timecode w-6 shrink-0 text-[10px] text-slate-500">
                      {String(lineIndex + 1).padStart(2, '0')}
                    </span>
                    <input
                      type="text"
                      value={line.speaker}
                      onChange={(event) =>
                        updateLine(line.key, { speaker: event.target.value })
                      }
                      disabled={lockedByOther}
                      placeholder="说话角色（如：林夏）"
                      className="studio-input !w-32 !py-1 text-xs sm:!w-40"
                    />
                    <input
                      type="text"
                      value={line.emotion}
                      onChange={(event) =>
                        updateLine(line.key, { emotion: event.target.value })
                      }
                      disabled={lockedByOther}
                      placeholder="情绪（如：压低声音）"
                      className="studio-input !w-32 !py-1 text-xs sm:!w-44"
                    />
                    <button
                      type="button"
                      onClick={() => removeLine(line.key)}
                      disabled={lockedByOther}
                      className="ml-auto rounded-lg border border-studio-border p-1.5 text-slate-500 transition hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-40"
                      title="删除这条对白"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <textarea
                    value={line.text}
                    onChange={(event) => updateLine(line.key, { text: event.target.value })}
                    disabled={lockedByOther}
                    rows={2}
                    placeholder="台词内容…"
                    className="studio-input mt-2 resize-y text-xs leading-5"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        <label className="block">
          <span className="studio-label !text-[10px]">导演备注 / 镜头调度 Notes</span>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            disabled={lockedByOther}
            rows={2}
            placeholder="例如：此处用快速推镜强调反转，配乐骤停。"
            className="studio-input resize-y text-xs leading-5"
          />
        </label>

        {formError ? (
          <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {formError}
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-studio-border-soft pt-3">
        <span className="text-[10px] text-slate-600">
          保存后将自动释放场次编辑锁，并实时同步给所有在线成员。
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCancel}
            disabled={saving}
            className="btn btn-secondary btn-xs"
          >
            取消编辑
          </button>
          <button
            type="submit"
            disabled={saving || lockedByOther}
            className="btn btn-primary btn-xs"
          >
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
            {saving ? '保存中…' : '保存并释放锁'}
          </button>
        </div>
      </div>
      <ConfirmDialogFromState
        pendingConfirm={pendingConfirm}
        onClose={() => setPendingConfirm(null)}
      />
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Episode Dialog                                                             */
/* -------------------------------------------------------------------------- */

function EpisodeDialog({
  mode,
  episode,
  nextNumber,
  onClose,
  onCreate,
  onUpdate,
}: {
  mode: 'create' | 'edit';
  episode?: Episode;
  nextNumber: number;
  onClose: () => void;
  onCreate: (title: string, synopsis: string) => Promise<void>;
  onUpdate: (episodeId: string, title: string, synopsis: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(episode?.title ?? '');
  const [synopsis, setSynopsis] = useState(episode?.synopsis ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('请填写分集标题');
      return;
    }
    setError('');
    setBusy(true);
    if (mode === 'create') {
      await onCreate(trimmed, synopsis.trim());
    } else if (episode) {
      await onUpdate(episode.id, trimmed, synopsis.trim());
    }
    setBusy(false);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="modal-card max-w-md"
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? '新建分集' : '编辑分集'}
      >
        <div className="flex items-center justify-between border-b border-studio-border/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <BookOpenText className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {mode === 'create' ? '新建分集' : `编辑第 ${episode?.episodeNumber ?? ''} 集`}
              </h3>
              <p className="text-[10px] text-slate-500">
                {mode === 'create'
                  ? `将创建为第 ${nextNumber} 集`
                  : '修改分集标题与剧情梗概'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-1.5 text-slate-400 hover:text-white"
            aria-label="关闭分集弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 px-5 py-4">
          <label className="block">
            <span className="studio-label">分集标题</span>
            <input
              type="text"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                if (error) setError('');
              }}
              autoFocus
              maxLength={80}
              placeholder="例如：雨夜回响"
              className={cn('studio-input text-sm', error && '!border-rose-500/60')}
            />
            {error ? <p className="mt-1 text-[11px] text-rose-300">{error}</p> : null}
          </label>
          <label className="block">
            <span className="studio-label">分集梗概 Synopsis</span>
            <textarea
              value={synopsis}
              onChange={(event) => setSynopsis(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder="这一集的核心冲突与结尾钩子…"
              className="studio-input resize-none text-xs leading-5"
            />
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-5 py-3">
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-secondary btn-sm">
            取消
          </button>
          <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : mode === 'create' ? (
              <Plus className="h-3.5 w-3.5" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {busy ? '保存中…' : mode === 'create' ? '创建分集' : '保存修改'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* AI Breakdown + Polish Modal                                                */
/* -------------------------------------------------------------------------- */

function BreakdownModal({
  activeEpisode,
  onClose,
}: {
  activeEpisode: Episode | null;
  onClose: () => void;
}) {
  const bundle = useStudioStore((state) => state.bundle);
  const runBreakdown = useStudioStore((state) => state.runBreakdown);
  const polishScript = useStudioStore((state) => state.polishScript);
  const setActiveStage = useStudioStore((state) => state.setActiveStage);

  const nextNumber = useMemo(() => {
    const max = bundle?.episodes.reduce((acc, episode) => Math.max(acc, episode.episodeNumber), 0) ?? 0;
    return max + 1;
  }, [bundle]);

  const [scriptText, setScriptText] = useState('');
  const [episodeTitle, setEpisodeTitle] = useState(activeEpisode?.title ?? '');
  const [episodeNumber, setEpisodeNumber] = useState<number>(
    activeEpisode?.episodeNumber ?? nextNumber,
  );
  const [autoCreateAssets, setAutoCreateAssets] = useState(true);
  const [autoCreateShots, setAutoCreateShots] = useState(true);
  const [instruction, setInstruction] = useState(POLISH_INSTRUCTIONS[0]);
  const [polishing, setPolishing] = useState(false);
  const [polishResult, setPolishResult] = useState<{
    engine: string;
    highlights: string[];
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting && !polishing) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, submitting, polishing]);

  const handlePolish = async () => {
    const text = scriptText.trim();
    if (!text) {
      setError('请先粘贴剧本、小说或大纲内容，再使用 AI 润色。');
      return;
    }
    setError('');
    setPolishing(true);
    const result = await polishScript(text, instruction);
    setPolishing(false);
    if (!result) return;
    setScriptText(result.polishedText);
    setPolishResult({ engine: result.engine, highlights: result.highlights });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const text = scriptText.trim();
    if (!text) {
      setError('请先粘贴需要拆解的剧本、小说或大纲内容。');
      return;
    }
    if (text.length < 8) {
      setError('剧本内容太短了，至少输入几句完整剧情再拆解。');
      return;
    }
    setError('');
    setSubmitting(true);
    const input: AiBreakdownInput = {
      scriptText: text,
      episodeTitle: episodeTitle.trim() || undefined,
      episodeNumber: Number.isFinite(episodeNumber) && episodeNumber >= 1 ? episodeNumber : undefined,
      autoCreateAssets,
      autoCreateShots,
    };
    const ok = await runBreakdown(input, activeEpisode?.id ?? null);
    setSubmitting(false);
    if (ok) setCompleted(true);
  };

  if (completed) {
    const totalScenes = bundle?.scenes.length ?? 0;
    const totalAssets = bundle?.assets.length ?? 0;
    const totalShots = bundle?.shots.length ?? 0;
    return (
      <div
        className="modal-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="modal-card max-w-lg" role="dialog" aria-modal="true" aria-label="AI 拆解完成">
          <div className="flex flex-col items-center px-6 py-7 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-400/40 bg-emerald-400/10 text-emerald-300">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <h2 className="mt-3 text-base font-bold text-white">剧本拆解完成</h2>
            <p className="mt-1.5 max-w-sm text-xs leading-5 text-slate-400">
              已拆解出结构化场次、角色/场景资产与分镜镜头，并实时同步给全剧组。下一步进入 4. 分镜设计，先零算力核对提示词与景别。
            </p>
            <div className="mt-4 grid w-full grid-cols-3 gap-2">
              <div className="rounded-xl border border-studio-border-soft bg-black/20 px-2 py-2.5">
                <div className="timecode text-lg font-bold text-white">{totalScenes}</div>
                <div className="text-[10px] text-slate-500">场次</div>
              </div>
              <div className="rounded-xl border border-studio-border-soft bg-black/20 px-2 py-2.5">
                <div className="timecode text-lg font-bold text-white">{totalAssets}</div>
                <div className="text-[10px] text-slate-500">定妆资产</div>
              </div>
              <div className="rounded-xl border border-studio-border-soft bg-black/20 px-2 py-2.5">
                <div className="timecode text-lg font-bold text-white">{totalShots}</div>
                <div className="text-[10px] text-slate-500">分镜镜头</div>
              </div>
            </div>
          </div>
          <div className="flex flex-col-reverse justify-end gap-2 border-t border-studio-border/80 bg-black/20 px-5 py-3 sm:flex-row">
            <button type="button" onClick={onClose} className="btn btn-secondary btn-sm">
              留在剧本页微调
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveStage('storyboard_design');
                onClose();
              }}
              className="btn btn-primary btn-sm"
            >
              下一步：进入分镜设计 (4)
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting && !polishing) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="modal-card max-w-4xl"
        role="dialog"
        aria-modal="true"
        aria-label="AI 一键拆解剧本"
      >
        <div className="flex items-center justify-between gap-3 border-b border-studio-border/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 text-amber-300">
              <Wand2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">AI 一键拆解剧本 → 资产 + 分镜</h2>
              <p className="text-[11px] text-slate-400">
                粘贴小说、大纲或剧本片段，自动拆出结构化场次、角色定妆资产与分镜镜头；支持先做爽点台词润色。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || polishing}
            className="rounded-lg border border-studio-border bg-studio-panel/70 p-2 text-slate-400 hover:text-white"
            aria-label="关闭 AI 拆解弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-6 py-5" style={{ maxHeight: 'calc(88vh - 142px)' }}>
          <div className="flex items-center gap-2 rounded-lg border border-studio-border-soft bg-black/20 px-3 py-2 text-[11px] text-slate-400">
            <Clapperboard className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            {activeEpisode ? (
              <span>
                拆解结果将写入当前分集：
                <span className="font-semibold text-amber-200">
                  第 {activeEpisode.episodeNumber} 集《{activeEpisode.title}》
                </span>
                （场次将追加/重建，资产与分镜自动入库）
              </span>
            ) : (
              <span>
                当前项目还没有分集，拆解时将自动创建
                <span className="font-semibold text-amber-200">第 {nextNumber} 集</span>
                。
              </span>
            )}
          </div>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="studio-label !mb-0 flex items-center gap-1.5">
                <BookOpenText className="h-3.5 w-3.5 text-amber-300" />
                原始剧本 / 小说 / 大纲
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setScriptText(SAMPLE_SCRIPT);
                    setError('');
                    setPolishResult(null);
                  }}
                  className="btn btn-secondary btn-xs"
                  disabled={submitting || polishing}
                >
                  <FileText className="h-3 w-3" />
                  填入示例剧本
                </button>
                <select
                  value={instruction}
                  onChange={(event) => setInstruction(event.target.value)}
                  disabled={polishing || submitting}
                  className="studio-input !h-7 !w-auto !py-0 !text-[11px]"
                  aria-label="润色指令"
                >
                  {POLISH_INSTRUCTIONS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handlePolish()}
                  disabled={polishing || submitting}
                  className="btn btn-secondary btn-xs !border-cyan-400/35 !text-cyan-200"
                  title="调用 AI 对当前剧本文本进行爽点台词润色"
                >
                  {polishing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {polishing ? '润色中…' : 'AI 爽点台词润色'}
                </button>
              </div>
            </div>
            <textarea
              value={scriptText}
              onChange={(event) => {
                setScriptText(event.target.value);
                if (error) setError('');
                if (polishResult) setPolishResult(null);
              }}
              rows={10}
              disabled={submitting || polishing}
              placeholder={'在此粘贴剧本、小说或大纲…\n\n例如：\n【第1场 外景 霓虹后巷 夜】\n暴雨冲刷着霓虹灯牌，林夏撑伞站在巷口…\n林夏（压低声音）：谁？出来！'}
              className="studio-input min-h-[190px] resize-y font-serif text-[13px] leading-7"
            />
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-600">
              <span>支持标准剧本格式、小说段落与分场大纲，AI 会自动识别场次与角色对白。</span>
              <span className="timecode">{scriptText.length} 字</span>
            </div>
          </div>

          {polishResult ? (
            <div className="rounded-xl border border-cyan-400/30 bg-cyan-400/[0.06] p-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-200">
                <CheckCircle2 className="h-3.5 w-3.5" />
                润色结果已应用回上方文本框
                <span className="ml-auto rounded border border-cyan-400/25 bg-black/25 px-1.5 py-0.5 text-[10px] font-normal text-cyan-200/80">
                  {polishResult.engine}
                </span>
              </div>
              {polishResult.highlights.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {polishResult.highlights.map((item, index) => (
                    <li key={index} className="flex items-start gap-1.5 text-[11px] leading-5 text-slate-300">
                      <Flame className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" />
                      {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-[11px] text-slate-400">
                  已增强对白节奏、爽点钩子与结尾悬念，可继续微调后拆解。
                </p>
              )}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="studio-label">分集标题（可选）</span>
              <input
                type="text"
                value={episodeTitle}
                onChange={(event) => setEpisodeTitle(event.target.value)}
                disabled={submitting || polishing}
                placeholder="留空则沿用当前分集标题"
                className="studio-input text-xs"
              />
            </label>
            <label className="block">
              <span className="studio-label">分集序号（可选）</span>
              <input
                type="number"
                min={1}
                value={episodeNumber}
                onChange={(event) => setEpisodeNumber(Number(event.target.value) || 1)}
                disabled={submitting || polishing}
                className="studio-input timecode text-xs"
              />
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              role="switch"
              aria-checked={autoCreateAssets}
              onClick={() => setAutoCreateAssets((value) => !value)}
              className={cn(
                'flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition',
                autoCreateAssets
                  ? 'border-emerald-400/45 bg-emerald-400/[0.07]'
                  : 'border-studio-border bg-studio-panel/50',
              )}
            >
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Users className="h-3.5 w-3.5 text-emerald-300" />
                  自动创建资产（角色 / 场景 / 道具）
                </div>
                <p className="mt-1 text-[10px] leading-4 text-slate-500">
                  识别剧本中的角色与关键场景，自动生成带 Consistency Seed 的定妆资产卡。
                </p>
              </div>
              <span
                className={cn(
                  'relative h-5 w-9 shrink-0 rounded-full border transition',
                  autoCreateAssets
                    ? 'border-emerald-400/60 bg-emerald-500/30'
                    : 'border-studio-border bg-black/40',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all',
                    autoCreateAssets ? 'left-[18px] bg-emerald-300' : 'left-0.5 bg-slate-500',
                  )}
                />
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={autoCreateShots}
              onClick={() => setAutoCreateShots((value) => !value)}
              className={cn(
                'flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition',
                autoCreateShots
                  ? 'border-amber-400/45 bg-amber-400/[0.07]'
                  : 'border-studio-border bg-studio-panel/50',
              )}
            >
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Clapperboard className="h-3.5 w-3.5 text-amber-300" />
                  自动生成分镜镜头
                </div>
                <p className="mt-1 text-[10px] leading-4 text-slate-500">
                  按场次动作与对白自动拆分镜号、景别、运镜、时长并绑定定妆资产。
                </p>
              </div>
              <span
                className={cn(
                  'relative h-5 w-9 shrink-0 rounded-full border transition',
                  autoCreateShots
                    ? 'border-amber-400/60 bg-amber-400/30'
                    : 'border-studio-border bg-black/40',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all',
                    autoCreateShots ? 'left-[18px] bg-amber-300' : 'left-0.5 bg-slate-500',
                  )}
                />
              </span>
            </button>
          </div>

          {error ? (
            <div className="flex items-center gap-2 rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {error}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-studio-border/80 bg-black/20 px-6 py-3.5">
          <span className="hidden text-[10px] text-slate-600 sm:block">
            拆解完成后将自动同步给全房间，并记录协作动态。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting || polishing}
              className="btn btn-secondary btn-sm"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting || polishing || !scriptText.trim()}
              className="btn btn-primary btn-sm"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              {submitting ? 'AI 拆解中…' : '开始 AI 拆解 → 资产 + 分镜'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
