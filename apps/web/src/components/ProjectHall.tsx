import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clapperboard,
  Clock3,
  Copy,
  FileText,
  Film,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  ASPECT_RATIOS,
  DEFAULT_VISUAL_STYLE,
  VISUAL_STYLES,
  type AspectRatio,
  type CreateProjectInput,
  type ProjectSummary,
  type VisualStylePreset,
} from '@drama-mesh/shared';
import { mediaUrl } from '../lib/api';
import { useStudioStore } from '../store/useStudioStore';
import ProjectEditModal from './ProjectEditModal';
import { BrainstormProjectModal } from './BrainstormProjectModal';
import {
  aspectLabel,
  cn,
  copyToClipboard,
  formatRelativeTime,
  initialsOf,
  roleLabel,
  styleLabel,
} from '../lib/ui';

const GENRE_SUGGESTIONS = ['都市异能', '悬疑罪案', '古装权谋', '甜宠逆袭', '科幻末日', '玄幻修仙'];

const ASPECT_NOTES: Record<AspectRatio, string> = {
  '9:16': '竖屏短剧 · 抖音 / 快手',
  '16:9': '横屏影院 · B站 / YouTube',
  '3:4': '漫剧画幅 · 小红书',
};

type EntryMode = 'outline' | 'script_import';

interface EntryModeMeta {
  value: EntryMode;
  title: string;
  description: string;
  modalHint: string;
  submitLabel: string;
  icon: typeof Lightbulb;
}

const ENTRY_MODES: readonly EntryModeMeta[] = [
  {
    value: 'outline',
    title: '灵感 / 故事改编',
    description: '输入一句话脑洞或粘贴小说原文，生成大纲五件套与分集目录',
    modalHint: '创建后先进入「1 故事大纲」，输入一句话灵感或粘贴小说 / 故事原文，生成大纲五件套、人物小传与分集目录。',
    submitLabel: '创建并进入大纲',
    icon: Lightbulb,
  },
  {
    value: 'script_import',
    title: '导入已有剧本',
    description: '跳过大纲，直接进入第 1 集粘贴并拆解场次',
    modalHint: '创建后直达「3 剧本场次」，跳过提纲，直接粘贴已有剧本并拆解场次。',
    submitLabel: '创建并进入剧本',
    icon: FileText,
  },
];

function entryModeStage(mode: EntryMode): 'script' | 'outline' {
  return mode === 'script_import' ? 'script' : 'outline';
}

function ModeCard({
  mode,
  onSelect,
}: {
  mode: EntryModeMeta;
  onSelect: (mode: EntryMode) => void;
}) {
  const Icon = mode.icon;
  return (
    <button
      type="button"
      onClick={() => onSelect(mode.value)}
      className="group flex items-center gap-3 rounded-[8px] border border-studio-border bg-studio-panel px-4 py-3.5 text-left transition-colors hover:border-studio-border-strong hover:bg-studio-raised"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-studio-border bg-studio-raised text-studio-text-secondary transition-colors group-hover:border-studio-accent/45 group-hover:text-studio-accent">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-studio-text">{mode.title}</span>
        <span
          className="mt-0.5 block truncate text-[11px] leading-4 text-studio-text-secondary"
          title={mode.description}
        >
          {mode.description}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-studio-text-muted transition-colors group-hover:text-studio-accent" />
    </button>
  );
}

export default function ProjectHall() {
  const projects = useStudioStore((state) => state.projects);
  const projectsLoading = useStudioStore((state) => state.projectsLoading);
  const loadProjects = useStudioStore((state) => state.loadProjects);
  const openProject = useStudioStore((state) => state.openProject);
  const deleteProject = useStudioStore((state) => state.deleteProject);
  const identity = useStudioStore((state) => state.identity);
  const networkInfo = useStudioStore((state) => state.networkInfo);
  const health = useStudioStore((state) => state.health);
  const providers = useStudioStore((state) => state.providers);
  const setSettingsModalOpen = useStudioStore((state) => state.setSettingsModalOpen);

  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<EntryMode>('outline');
  const [brainstormOpen, setBrainstormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [editTarget, setEditTarget] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();

  const sampleProject = useMemo(() => {
    return projects.find((project) => project.title.includes('霓虹回响')) ?? projects[0] ?? null;
  }, [projects]);

  const filteredProjects = useMemo(() => {
    if (!normalizedQuery) return projects;
    return projects.filter((project) => {
      const haystack = [
        project.title,
        project.genre,
        project.logline,
        project.aspectRatio,
        styleLabel(project.visualStyle),
      ];
      return haystack.some((value) => (value ?? '').toLowerCase().includes(normalizedQuery));
    });
  }, [projects, normalizedQuery]);

  const openCreate = (mode: EntryMode) => {
    setBrainstormOpen(false);
    setCreateMode(mode);
    setCreateOpen(true);
  };

  const openBrainstorm = () => {
    setCreateOpen(false);
    setBrainstormOpen(true);
  };

  const handleOpen = async (projectId: string, tab: 'script' | 'storyboard' = 'script') => {
    setOpeningId(projectId);
    await openProject(projectId, tab);
    setOpeningId(null);
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadProjects();
    } finally {
      setRefreshing(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const ok = await deleteProject(deleteTarget.id);
    setDeleting(false);
    if (ok) setDeleteTarget(null);
  };

  const enabledEngineCount = providers
    ? [providers.llm, providers.image, providers.video, providers.tts].filter((item) => item.enabled)
        .length
    : 0;
  const hybridReady = Boolean(providers && providers.mode === 'hybrid' && enabledEngineCount > 0);

  const handleCopyLan = async () => {
    const url = networkInfo?.preferredUrl;
    if (!url) return;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  const entryCards = (
    <>
      <button
        type="button"
        onClick={openBrainstorm}
        className="group flex items-center gap-3 rounded-[8px] border border-studio-border bg-studio-panel px-4 py-3.5 text-left transition-colors hover:border-studio-border-strong hover:bg-studio-raised"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-studio-border bg-studio-raised text-studio-text-secondary transition-colors group-hover:border-studio-accent/45 group-hover:text-studio-accent">
          <MessageSquareText className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[13px] font-semibold text-studio-text">
            边聊边构思
            <span className="rounded-full border border-[#D99B38]/40 bg-[rgba(217,155,56,0.08)] px-1.5 py-0.5 text-[9px] font-medium leading-none text-studio-accent">
              AI 共创
            </span>
          </span>
          <span
            className="mt-0.5 block truncate text-[11px] leading-4 text-studio-text-secondary"
            title="只有模糊想法？先和 AI 聊出剧名、风格与设定，再确认建项"
          >
            只有模糊想法？先和 AI 聊出剧名、风格与设定，再确认建项
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-studio-text-muted transition-colors group-hover:text-studio-accent" />
      </button>
      {ENTRY_MODES.map((mode) => (
        <ModeCard key={mode.value} mode={mode} onSelect={openCreate} />
      ))}
    </>
  );

  return (
    <div className="h-full overflow-y-auto bg-studio-bg">
      <main className="mx-auto flex min-h-full max-w-[1360px] flex-col gap-5 px-4 py-5 sm:px-6 lg:px-8">
        {/* Compact workspace header */}
        <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="eyebrow">Projects</div>
            <div className="mt-1 flex items-center gap-2.5">
              <h1 className="text-[22px] font-semibold tracking-tight text-studio-text">
                项目 <span className="font-normal text-studio-text-muted">/ Projects</span>
              </h1>
              <span className="timecode rounded-[6px] border border-studio-border bg-studio-raised px-1.5 py-0.5 text-[11px] text-studio-text-secondary">
                {projects.length}
              </span>
            </div>
            <p className="mt-1 text-xs text-studio-text-secondary">
              从灵感大纲、角色定妆到成片导出的短剧制作空间
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-[190px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-studio-text-muted" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索剧名、题材或风格"
                aria-label="搜索项目"
                className="studio-input !py-1.5 !pl-8 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="btn btn-secondary btn-sm !px-2.5"
              aria-label="刷新项目列表"
              title="刷新项目列表"
            >
              {refreshing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
            </button>
            {sampleProject ? (
              <button
                type="button"
                onClick={() => void handleOpen(sampleProject.id, 'script')}
                disabled={openingId === sampleProject.id}
                className="btn btn-secondary btn-sm"
                title="进入示例剧集"
              >
                {openingId === sampleProject.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Clapperboard className="h-3.5 w-3.5 text-studio-text-secondary" />
                )}
                <span className="hidden lg:inline">示例剧集</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => openCreate('outline')}
              className="btn btn-primary btn-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              新建项目
            </button>
          </div>
        </header>

        {projects.length === 0 && !projectsLoading ? (
          /* Restrained empty state with the three creative entry points */
          <section className="panel px-5 py-6" aria-label="创作入口">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-studio-border bg-studio-raised text-studio-text-secondary">
                  <Clapperboard className="h-4 w-4" />
                </span>
                <p className="text-xs leading-5 text-studio-text-secondary">
                  片场还没开灯，选一种方式开始第一部短剧。
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="btn btn-secondary btn-sm self-start sm:self-auto"
              >
                {refreshing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                刷新项目列表
              </button>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-3">{entryCards}</div>
          </section>
        ) : (
          <>
            {/* Creation entry points */}
            <section aria-label="创作入口">
              <div className="mb-2.5 flex items-center justify-between gap-3">
                <h2 className="section-heading flex items-center gap-2 text-[13px]">
                  <Clapperboard className="h-3.5 w-3.5 text-studio-text-muted" />
                  开始创作
                </h2>
                <span className="eyebrow !text-[10px]">Start a new production</span>
              </div>
              <div className="grid gap-3 md:grid-cols-3">{entryCards}</div>
            </section>

            {/* Project gallery */}
            <section aria-label="项目列表" className="flex-1">
              <div className="mb-2.5 flex items-center justify-between gap-3">
                <h2 className="section-heading text-[13px]">全部项目</h2>
                <span className="text-[11px] text-studio-text-muted">
                  {normalizedQuery
                    ? `筛选出 ${filteredProjects.length} / ${projects.length} 部`
                    : `共 ${projects.length} 部`}
                </span>
              </div>

              {projectsLoading && projects.length === 0 ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {[0, 1, 2].map((index) => (
                    <div key={index} className="studio-skeleton h-[286px] rounded-[10px]" />
                  ))}
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="panel flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                  <Search className="h-5 w-5 text-studio-text-muted" />
                  <p className="text-xs text-studio-text-secondary">
                    没有找到与「{query.trim()}」匹配的项目
                  </p>
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="btn btn-secondary btn-sm"
                  >
                    清除搜索
                  </button>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {filteredProjects.map((project) => {
                    const progress =
                      project.shotCount > 0
                        ? Math.round((project.approvedShotCount / project.shotCount) * 100)
                        : 0;
                    const isOpening = openingId === project.id;
                    const isComplete = project.shotCount > 0 && progress >= 100;
                    return (
                      <article
                        key={project.id}
                        className="panel group flex flex-col overflow-hidden transition-colors hover:border-studio-border-strong"
                      >
                        {/* Film-slate cover */}
                        <button
                          type="button"
                          onClick={() => void handleOpen(project.id, 'script')}
                          className="relative block h-40 w-full overflow-hidden border-b border-studio-border-soft bg-[#131315] text-left"
                          aria-label={`进入项目 ${project.title}`}
                        >
                          {project.coverImageUrl ? (
                            <img
                              src={mediaUrl(project.coverImageUrl)}
                              alt={project.title}
                              className="h-full w-full object-cover object-center transition duration-500 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="relative flex h-full w-full items-center justify-center bg-[#131315]">
                              <div className="film-strip pointer-events-none absolute inset-x-0 top-0 h-2.5 opacity-40" />
                              <div className="film-strip pointer-events-none absolute inset-x-0 bottom-0 h-2.5 opacity-40" />
                              <div
                                className={cn(
                                  'flex flex-col items-center justify-center gap-1 rounded-[6px] border border-studio-border-strong bg-studio-panel',
                                  project.aspectRatio === '9:16'
                                    ? 'h-28 w-16'
                                    : project.aspectRatio === '16:9'
                                      ? 'h-[72px] w-32'
                                      : 'h-24 w-[72px]',
                                )}
                              >
                                <Film className="h-4 w-4 text-studio-text-muted" />
                                <span className="timecode text-[10px] font-semibold text-studio-text-secondary">
                                  {project.aspectRatio}
                                </span>
                              </div>
                            </div>
                          )}

                          <div className="pointer-events-none absolute top-2.5 left-2.5">
                            <span className="timecode inline-flex items-center rounded-[6px] border border-studio-border bg-[#101012]/85 px-1.5 py-0.5 text-[10px] font-semibold text-studio-text-secondary">
                              {aspectLabel(project.aspectRatio)}
                            </span>
                          </div>
                          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex items-center justify-between gap-2">
                            <span className="truncate rounded-[6px] border border-studio-border bg-[#101012]/85 px-1.5 py-0.5 text-[10px] text-studio-text-secondary">
                              {styleLabel(project.visualStyle)}
                            </span>
                          </div>

                          {isOpening ? (
                            <div className="absolute inset-0 flex items-center justify-center bg-[#101012]/65">
                              <Loader2 className="h-5 w-5 animate-spin text-studio-accent" />
                            </div>
                          ) : null}
                        </button>

                        {/* Body */}
                        <div className="flex flex-1 flex-col p-3.5">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void handleOpen(project.id, 'script')}
                              className="min-w-0 flex-1 text-left"
                            >
                              <h3 className="truncate text-[14px] font-semibold text-studio-text transition-colors group-hover:text-studio-accent-bright">
                                {project.title}
                              </h3>
                            </button>
                            <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={() => setEditTarget(project)}
                                className="btn btn-ghost btn-xs !px-1.5 !py-1"
                                aria-label={`编辑项目 ${project.title}`}
                                title="编辑项目"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(project)}
                                className="btn btn-ghost btn-xs !px-1.5 !py-1 hover:!text-studio-danger"
                                aria-label={`删除项目 ${project.title}`}
                                title="删除项目"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <p className="mt-1 truncate text-[11px] text-studio-text-muted">
                            {project.aspectRatio} · {project.genre || '短剧'} ·{' '}
                            {styleLabel(project.visualStyle)}
                          </p>

                          {/* 2px approval progress bar */}
                          <div className="mt-3">
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="text-studio-text-muted">
                                审片通过{' '}
                                <span className="timecode text-studio-text-secondary">
                                  {project.approvedShotCount}/{project.shotCount}
                                </span>
                              </span>
                              <span
                                className={cn(
                                  'timecode font-semibold',
                                  isComplete
                                    ? 'text-studio-live'
                                    : progress > 0
                                      ? 'text-studio-accent'
                                      : 'text-studio-text-muted',
                                )}
                              >
                                {progress}%
                              </span>
                            </div>
                            <div className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-studio-border">
                              <div
                                className={cn(
                                  'h-full rounded-full transition-all duration-500',
                                  isComplete ? 'bg-studio-live' : 'bg-studio-accent',
                                )}
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                          </div>

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-studio-border-soft pt-2.5 text-[10px] text-studio-text-muted">
                            <span className="timecode truncate">
                              {project.episodeCount} 集 · {project.shotCount} 镜 · {project.assetCount}{' '}
                              资产
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              <Clock3 className="h-3 w-3" />
                              更新于 {formatRelativeTime(project.updatedAt)}
                            </span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {/* Minimal environment status bar */}
        <footer className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-studio-border-soft pt-3.5 pb-1 text-[11px] text-studio-text-muted">
          <div className="flex items-center gap-2">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-full border text-[9px] font-bold"
              style={{
                backgroundColor: `${identity.color}1f`,
                borderColor: `${identity.color}80`,
                color: identity.color,
              }}
            >
              {initialsOf(identity.name)}
            </span>
            <span className="text-studio-text-secondary">{identity.name}</span>
            <span className="chip !py-0 !text-[10px]">{roleLabel(identity.role)}</span>
          </div>

          <span className="hidden h-3 w-px bg-studio-border sm:block" />

          {networkInfo?.preferredUrl ? (
            <button
              type="button"
              onClick={() => void handleCopyLan()}
              className="group inline-flex items-center gap-1.5 text-studio-text-secondary transition-colors hover:text-studio-text"
              title="复制局域网联机地址"
            >
              <Wifi className="h-3.5 w-3.5 text-studio-live" />
              <span className="timecode text-[11px]">{networkInfo.preferredUrl}</span>
              {copiedUrl ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-studio-live" />
                  <span className="text-studio-live">已复制</span>
                </>
              ) : (
                <Copy className="h-3.5 w-3.5 text-studio-text-muted transition-colors group-hover:text-studio-text-secondary" />
              )}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <Wifi className="h-3.5 w-3.5" />
              等待局域网地址…
            </span>
          )}

          <span className="hidden h-3 w-px bg-studio-border sm:block" />

          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            className="inline-flex items-center gap-1.5 text-studio-text-secondary transition-colors hover:text-studio-text"
            title="打开 AI 引擎设置"
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                hybridReady ? 'bg-studio-live' : 'bg-studio-text-muted',
              )}
            />
            <span>
              AI 引擎 ·{' '}
              {hybridReady ? `混合模式 ${enabledEngineCount}/4` : '离线预演'}
            </span>
            <Settings2 className="h-3.5 w-3.5 text-studio-text-muted" />
          </button>

          <div className="ml-auto flex items-center gap-3">
            <span className="hidden items-center gap-1 sm:inline-flex">
              <Film className="h-3 w-3" />
              FFmpeg {health?.ffmpegAvailable ? '就绪' : '本地合成'}
            </span>
            <span>
              {networkInfo ? `在线 ${networkInfo.connectedClients} 台` : '正在连接本地服务…'}
            </span>
          </div>
        </footer>
      </main>

      {createOpen ? (
        <CreateProjectDialog
          initialMode={createMode}
          onClose={() => setCreateOpen(false)}
          onSwitchToBrainstorm={openBrainstorm}
        />
      ) : null}
      {brainstormOpen ? (
        <BrainstormProjectModal open onClose={() => setBrainstormOpen(false)} />
      ) : null}
      <ProjectEditModal project={editTarget} onClose={() => setEditTarget(null)} />

      {/* Delete confirmation modal */}
      {deleteTarget ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deleting) setDeleteTarget(null);
          }}
        >
          <div
            className="modal-card max-w-md"
            role="alertdialog"
            aria-modal="true"
            aria-label="删除短剧项目"
          >
            <div className="flex items-start gap-3 p-5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-studio-danger/35 bg-studio-danger/10 text-studio-danger">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-studio-text">删除短剧项目？</h3>
                <p className="mt-1.5 text-xs leading-5 text-studio-text-secondary">
                  即将永久删除
                  <span className="mx-1 font-semibold text-studio-danger">
                    《{deleteTarget.title}》
                  </span>
                  及其全部 {deleteTarget.episodeCount} 集剧本、{deleteTarget.assetCount} 个资产与{' '}
                  {deleteTarget.shotCount} 个分镜镜头。该操作无法撤销。
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-studio-border-soft px-5 py-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="btn btn-secondary btn-sm"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="btn btn-danger btn-sm"
              >
                {deleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {deleting ? '删除中…' : '确认永久删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Create Project Dialog                                                       */
/* -------------------------------------------------------------------------- */

function CreateProjectDialog({
  initialMode,
  onClose,
  onSwitchToBrainstorm,
}: {
  initialMode: EntryMode;
  onClose: () => void;
  onSwitchToBrainstorm: () => void;
}) {
  const createProject = useStudioStore((state) => state.createProject);
  const [mode, setMode] = useState<EntryMode>(initialMode);
  const [title, setTitle] = useState('');
  const [logline, setLogline] = useState('');
  const [genre, setGenre] = useState('都市异能');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [visualStyle, setVisualStyle] = useState<string>(
    VISUAL_STYLES.find((item) => item.value === DEFAULT_VISUAL_STYLE)?.value ??
      VISUAL_STYLES[0].value,
  );
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const currentMode = ENTRY_MODES.find((item) => item.value === mode) ?? ENTRY_MODES[0];
  const selectedStyle: VisualStylePreset =
    VISUAL_STYLES.find((item) => item.value === visualStyle) ?? VISUAL_STYLES[0];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, submitting]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('请先填写短剧剧名');
      return;
    }
    setFormError('');
    setSubmitting(true);
    try {
      window.sessionStorage.setItem('dramamesh.entry_stage', entryModeStage(mode));
    } catch {
      /* sessionStorage unavailable — the shell falls back to the default stage */
    }
    const input: CreateProjectInput = {
      title: trimmedTitle,
      logline: logline.trim(),
      genre: genre.trim() || '短剧',
      aspectRatio,
      visualStyle,
    };
    const project = await createProject(input);
    setSubmitting(false);
    if (!project) return;
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="modal-card max-w-3xl"
        role="dialog"
        aria-modal="true"
        aria-label="新建短剧项目"
      >
        <div className="flex items-center justify-between gap-3 border-b border-studio-border-soft px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-studio-border bg-studio-raised text-studio-accent">
              <Clapperboard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-studio-text">新建短剧项目</h2>
              <p className="text-[11px] text-studio-text-secondary">
                选择启动方式，确定题材、画幅与视觉风格。
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onSwitchToBrainstorm}
              disabled={submitting}
              className="btn btn-secondary btn-sm"
              title="没想好？去边聊边构思，先和 AI 聊出提案再建项"
            >
              <MessageSquareText className="h-3.5 w-3.5 text-studio-accent" />
              <span className="hidden md:inline">没想好？去边聊边构思</span>
              <span className="md:hidden">边聊构思</span>
              <ChevronRight className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="btn btn-ghost !p-1.5"
              aria-label="关闭新建项目弹窗"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          className="space-y-4 overflow-y-auto px-5 py-4"
          style={{ maxHeight: 'calc(88vh - 132px)' }}
        >
          {/* Startup mode */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="studio-label !mb-0">启动方式</span>
              <span className="text-[10px] font-medium text-studio-accent">
                当前：{currentMode.title}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="启动方式">
              {ENTRY_MODES.map((item) => {
                const Icon = item.icon;
                const selected = mode === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setMode(item.value)}
                    className={cn(
                      'flex items-center gap-2 rounded-[6px] border px-2.5 py-2 text-left transition-colors',
                      selected
                        ? 'border-[#D99B38] bg-[rgba(217,155,56,0.08)]'
                        : 'border-studio-border bg-studio-bg hover:border-studio-border-strong',
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-3.5 w-3.5 shrink-0',
                        selected ? 'text-studio-accent' : 'text-studio-text-muted',
                      )}
                    />
                    <span
                      className={cn(
                        'truncate text-[11px] font-semibold',
                        selected ? 'text-studio-text' : 'text-studio-text-secondary',
                      )}
                    >
                      {item.title}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 rounded-[6px] border border-studio-border-soft bg-studio-bg px-3 py-2 text-[11px] leading-4 text-studio-text-secondary">
              {currentMode.modalHint}
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="studio-label">
                短剧剧名 <span className="text-studio-danger">*</span>
              </span>
              <input
                type="text"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (formError) setFormError('');
                }}
                placeholder="例如：《霓虹回响》《逆光而行》"
                maxLength={60}
                autoFocus
                className={cn('studio-input text-sm', formError && '!border-studio-danger/60')}
              />
              {formError ? <p className="mt-1 text-[11px] text-studio-danger">{formError}</p> : null}
            </label>

            <label className="block sm:col-span-2">
              <span className="studio-label">一句话梗概 Logline</span>
              <textarea
                value={logline}
                onChange={(event) => setLogline(event.target.value)}
                rows={2}
                maxLength={220}
                placeholder="用一句话说清主角、冲突与钩子：例如「失忆女侦探在雨夜霓虹城追查连环失踪案，却发现凶手竟是自己的另一重人格。」"
                className="studio-input resize-none text-xs leading-5"
              />
              <div className="mt-1 flex justify-end text-[10px] text-studio-text-muted">
                {logline.length}/220
              </div>
            </label>

            <div className="sm:col-span-2">
              <span className="studio-label">题材标签</span>
              <div className="flex flex-wrap gap-1.5">
                {GENRE_SUGGESTIONS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setGenre(item)}
                    className={cn(
                      'rounded-[6px] border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      genre === item
                        ? 'border-[#D99B38] bg-[rgba(217,155,56,0.10)] text-studio-accent-bright'
                        : 'border-studio-border bg-studio-raised text-studio-text-secondary hover:border-studio-border-strong hover:text-studio-text',
                    )}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={genre}
                onChange={(event) => setGenre(event.target.value)}
                placeholder="或自定义题材标签"
                maxLength={20}
                className="studio-input mt-2 !py-1.5 text-xs"
              />
            </div>

            <div className="sm:col-span-2">
              <span className="studio-label">成片画幅</span>
              <div className="grid gap-2 sm:grid-cols-3">
                {ASPECT_RATIOS.map((item) => {
                  const selected = aspectRatio === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setAspectRatio(item.value)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-[6px] border p-2.5 text-left transition-colors',
                        selected
                          ? 'border-[#D99B38] bg-[rgba(217,155,56,0.07)]'
                          : 'border-studio-border bg-studio-bg hover:border-studio-border-strong hover:bg-studio-raised',
                      )}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-studio-border-soft bg-studio-raised">
                        <span
                          className={cn(
                            'rounded-[2px] border',
                            selected
                              ? 'border-studio-accent bg-[rgba(217,155,56,0.18)]'
                              : 'border-studio-text-muted',
                            item.value === '9:16'
                              ? 'h-6 w-[13px]'
                              : item.value === '16:9'
                                ? 'h-[13px] w-6'
                                : 'h-5 w-[15px]',
                          )}
                        />
                      </span>
                      <span className="min-w-0">
                        <span
                          className={cn(
                            'block truncate text-xs font-semibold',
                            selected ? 'text-studio-text' : 'text-studio-text-secondary',
                          )}
                        >
                          {item.label}
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-studio-text-muted">
                          {ASPECT_NOTES[item.value]}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="studio-label !mb-0">视觉风格预设</span>
              <span className="text-[10px] text-studio-text-muted">
                已选：{selectedStyle.label} · {selectedStyle.labelEn}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {VISUAL_STYLES.map((style) => {
                const selected = visualStyle === style.value;
                return (
                  <button
                    key={style.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setVisualStyle(style.value)}
                    className={cn(
                      'rounded-[6px] border p-2.5 text-left transition-colors',
                      selected
                        ? 'border-[#D99B38] bg-[rgba(217,155,56,0.06)]'
                        : 'border-studio-border bg-studio-bg hover:border-studio-border-strong hover:bg-studio-raised',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'truncate text-xs font-semibold',
                          selected ? 'text-studio-text' : 'text-studio-text-secondary',
                        )}
                      >
                        {style.label}
                      </span>
                      {selected ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-studio-accent" />
                      ) : null}
                    </div>
                    <div className="mt-0.5 truncate text-[9px] tracking-[0.12em] text-studio-text-muted uppercase">
                      {style.labelEn}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[10px] leading-4 text-studio-text-secondary">
                      {style.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-studio-border-soft bg-studio-bg px-5 py-3">
          <span className="hidden truncate text-[10px] text-studio-text-muted sm:block">
            {aspectRatio} · {genre || '短剧'} · {selectedStyle.label}
          </span>
          <div className="flex items-center gap-2">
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
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {submitting ? '创建中…' : currentMode.submitLabel}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
